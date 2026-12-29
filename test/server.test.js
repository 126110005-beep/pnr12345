const test = require('node:test');
const assert = require('node:assert/strict');

const app = require('../server');
async function withServer(callback) {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const address = server.address();
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
}

test('health endpoint responds', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'ok');
  });
});

test('PWA and privacy assets are served for the Android wrapper', async () => {
  await withServer(async baseUrl => {
    const manifestResponse = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestResponse.status, 200);
    const manifest = await manifestResponse.json();
    assert.equal(manifest.start_url, '/index.html');
    assert.equal(manifest.id, '/requisition.html', 'the id keeps already installed apps the same app');
    assert.ok(manifest.icons.some(icon => icon.src === '/app-icon-192.png'));
    assert.ok(manifest.icons.some(icon => icon.src === '/app-icon-512.png'));

    for (const asset of ['/app-icon-192.png', '/app-icon-512.png', '/privacy.html']) {
      const response = await fetch(`${baseUrl}${asset}`);
      assert.equal(response.status, 200, `${asset} should be publicly available`);
    }
  });
});

test('service worker is uncached and versioned for each deployment', async () => {
  const originalCommitSha = process.env.VERCEL_GIT_COMMIT_SHA;
  process.env.VERCEL_GIT_COMMIT_SHA = 'test-deployment-123';
  try {
    await withServer(async baseUrl => {
      const response = await fetch(`${baseUrl}/service-worker.js`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('cache-control'), /no-store/);
      const source = await response.text();
      assert.match(source, /pnr-app-static-test-deployment-123/);
      assert.doesNotMatch(source, /__APP_VERSION__/);
    });
  } finally {
    if (originalCommitSha === undefined) delete process.env.VERCEL_GIT_COMMIT_SHA;
    else process.env.VERCEL_GIT_COMMIT_SHA = originalCommitSha;
  }
});

test('PNR endpoint rejects short PNR values', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/pnr/123`);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'PNR must be exactly 10 digits.');
  });
});

test('PNR normalization ignores malformed passenger lists', () => {
  const normalized = app.normalizePnrStatus('8156780890', {
    TrainNo: '22973',
    PassengerStatus: { unexpected: true },
  });
  assert.equal(normalized.pnr, '8156780890');
  assert.deepEqual(normalized.passengers, []);
});

test('PNR normalization keeps each coach and applies a ticket-wide quota', () => {
  const [passenger] = app.normalizePnrStatus('8156780890', {
    quota: 'TQ',
    passengerList: [{ currentStatusDetails: 'CNF', currentCoachId: 'B3' }],
  }).passengers;
  assert.equal(passenger.coach, 'B3');
  assert.equal(passenger.quota, 'TQ');
});

test('the quota a ticket was booked in is kept apart from the passenger\'s', () => {
  // The shape indianrail.gov.in sends when a berth comes from another quota.
  const ticket = app.normalizePnrStatus('8156780890', {
    quota: 'TQ',
    passengerList: [{ passengerQuota: 'HO', currentStatusDetails: 'CNF/S5/27/UB', currentCoachId: 'S5' }],
  });
  assert.equal(ticket.ticketQuota, 'TQ');
  assert.equal(ticket.passengers[0].quota, 'HO');
});

test('PNR normalization exposes originating and boarding dates', () => {
  const normalized = app.normalizePnrStatus('8156780890', {
    Doj: 'Nov 28, 2026 12:15:00 AM',
    TrainStartDate: 'Nov 27, 2026 8:45:00 PM',
    BoardingDate: 'Nov 28, 2026 12:15:00 AM',
    From: 'ADI',
    BoardingPoint: 'BSL',
    To: 'NDLS',
  });
  assert.equal(normalized.journeyDate, '28-11-2026');
  assert.equal(normalized.originatingDate, '27-11-2026');
  assert.equal(normalized.boardingDate, '28-11-2026');
  assert.equal(normalized.originatingTime, '20:45');
  assert.equal(normalized.boardingTime, '00:15');
  assert.deepEqual(normalized.fromStationDetails, {
    zoneCode: 'WR',
    zoneName: 'WESTERN RAILWAY',
    divisionCode: 'ADI',
    divisionName: 'AHMEDABAD',
  });
  assert.deepEqual(normalized.boardingStationDetails, {
    zoneCode: 'CR',
    zoneName: 'CENTRAL RAILWAY',
    divisionCode: 'BSL',
    divisionName: 'BHUSAVAL',
  });
  assert.deepEqual(normalized.toStationDetails, {
    zoneCode: 'NR',
    zoneName: 'NORTHERN RAILWAY',
    divisionCode: 'DLI',
    divisionName: 'DELHI',
  });

  const withoutBoardingDate = app.normalizePnrStatus('8156780890', { Doj: '27-11-2026' });
  assert.equal(withoutBoardingDate.originatingDate, '');
  assert.equal(withoutBoardingDate.boardingDate, '');
  assert.equal(withoutBoardingDate.originatingTime, '');
  assert.equal(withoutBoardingDate.boardingTime, '');
});

test('PNR normalization extracts boarding time from the journey datetime', () => {
  const normalized = app.normalizePnrStatus('8156780890', {
    dateOfJourney: 'Dec 26, 2026 1:30:00 AM',
    sourceStation: 'ADI',
    boardingPoint: 'ADI',
  });
  assert.equal(normalized.journeyDate, '26-12-2026');
  assert.equal(normalized.boardingTime, '01:30');
});

test('station search returns an exact one-character station code', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/stations?q=R`);
    assert.equal(response.status, 200);
    const stations = await response.json();
    assert.deepEqual(stations.map(({ code, name }) => ({ code, name })), [{ code: 'R', name: 'RAIPUR JN' }]);
  });
});

test('station search includes zone and division metadata', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/stations?q=ADI`);
    assert.equal(response.status, 200);
    const stations = await response.json();
    assert.deepEqual(stations.find(station => station.code === 'ADI'), {
      code: 'ADI',
      name: 'AHMEDABAD JN',
      zoneCode: 'WR',
      zoneName: 'WESTERN RAILWAY',
      divisionCode: 'ADI',
      divisionName: 'AHMEDABAD',
    });
  });
});

test('API exposes baseline security headers', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/not-a-route`);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal((await response.json()).error, 'API endpoint not found.');
  });
});

test('requisition submission API is removed', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/requisitions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 404);
  });
});

test('nothing on the site may build code from text', () => {
  assert.doesNotMatch(JSON.stringify(require('../vercel.json')), /'unsafe-eval'/);
  assert.doesNotMatch(require('node:fs').readFileSync(require.resolve('../server.js'), 'utf8'), /'unsafe-eval'/);
});

test('the server and Vercel send the same security headers', async () => {
  const { headers } = require('../vercel.json').headers.find(entry => entry.source === '/(.*)');
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/health`);
    headers.forEach(({ key, value }) => assert.equal(response.headers.get(key), value, key));
  });
});

test('the platform map gives the station, its platforms and the way the line runs', async () => {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const get = url => fetch(`http://127.0.0.1:${server.address().port}${url}`);
  try {
    const map = await (await get('/api/station/BRC/platforms?prev=BJW,RNO&next=VS,BH')).json();
    assert.ok(map.platforms.some(entry => entry[0].split(';').includes('1')));
    assert.ok(map.prev[0] > map.at[0] && map.next[0] < map.at[0], 'Vadodara lies between them, north to south');
    assert.deepEqual(await (await get('/api/station/ZZZZZ/platforms')).json(), { at: null, platforms: [], prev: null, next: null });
    assert.equal((await get('/api/station/BRC/platforms?next=../../etc')).status, 400);
    assert.equal((await get('/api/station/B1/platforms')).status, 400);
  } finally {
    server.close();
  }
});

// For First AC the railway gives "H1 , 13" as the details and CNF in another field.
test('a confirmed First AC berth is read as confirmed', () => {
  const { coachOf, isConfirmed } = require('../public/journey-rules');
  const read = passenger => app.normalizePnrStatus('1234567890', {
    chartStatus: 'Chart Prepared', passengerList: [{ passengerSerialNumber: 1, passengerQuota: 'HO', bookingStatusDetails: 'PQWL/9', ...passenger }],
  }).passengers[0];
  const berth = read({ currentStatus: 'CNF', currentCoachId: 'E', currentBerthNo: 13, currentBerthCode: 'LB', currentStatusDetails: 'H1 , 13' });
  assert.equal(berth.currentStatus, 'CNF/H1/13/LB');
  assert.equal(isConfirmed(berth), true);
  assert.equal(coachOf(berth), 'H1'); // not the "E" in the coach field
  assert.equal(read({ currentStatus: 'RAC', currentStatusDetails: 'B2, 31' }).currentStatus, 'RAC/B2/31');
  // Everything else stays as the railway wrote it.
  assert.equal(read({ currentStatus: 'CNF', currentStatusDetails: 'CNF/B1/16/SU' }).currentStatus, 'CNF/B1/16/SU');
  assert.equal(read({ currentStatus: 'PQWL', currentStatusDetails: 'PQWL/4' }).currentStatus, 'PQWL/4');
  assert.equal(read({ currentStatus: 'CAN', currentStatusDetails: '' }).currentStatus, 'CAN');
});

test('the new PNR of a released passenger is read from the railway message', () => {
  const read = informationMessage => app.normalizePnrStatus('1234567890', { informationMessage, passengerList: [] }).newPnrs;
  assert.deepEqual(read(['Please enquire with new PNR = 2345678901']), ['2345678901']);
  assert.deepEqual(read('Please enquire with new PNR=2345678901'), ['2345678901']);
  assert.deepEqual(read(['new PNR = 1234567890', 'new PNR = 2345678901', 'New PNR: 2345678901']), ['2345678901']); // never itself, never twice
  assert.deepEqual(read(['Call 9876543210 for help']), []); // a phone number is not a PNR
  assert.deepEqual(read(undefined), []);
});
