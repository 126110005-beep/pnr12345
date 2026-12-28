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

const SITE_HEADERS = '/((?!vendor/paddle/assets/).*)';

test('only the PaddleOCR worker file may build code from text', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const rules = require('../vercel.json').headers;
  const worker = fs.readdirSync(path.join(__dirname, '..', 'public', 'vendor', 'paddle', 'assets'))[0];
  const rule = rules.find(entry => entry.source === '/vendor/paddle/assets/(.*)').headers;
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/vendor/paddle/assets/${worker}`);
    rule.forEach(({ key, value }) => assert.equal(response.headers.get(key), value, key));
    assert.match(response.headers.get('content-security-policy'), /^default-src 'none'; script-src 'self' 'unsafe-eval'/);
    for (const page of ['/index.html', '/requisition.html', '/vendor/paddle/index.mjs', '/service-worker.js']) {
      const other = await fetch(baseUrl + page);
      assert.doesNotMatch(other.headers.get('content-security-policy'), /'unsafe-eval'/, page);
    }
  });
  // Vercel serves the file itself, so the site rule must leave it out and no other rule may loosen it.
  const pattern = new RegExp('^' + SITE_HEADERS + '$');
  assert.equal(pattern.test(`/vendor/paddle/assets/${worker}`), false);
  assert.equal(pattern.test('/requisition.html'), true);
  const loose = rules.filter(entry => JSON.stringify(entry.headers).includes("'unsafe-eval'"));
  assert.deepEqual(loose.map(entry => entry.source), ['/vendor/paddle/assets/(.*)']);
});

test('the server and Vercel send the same security headers', async () => {
  const { headers } = require('../vercel.json').headers.find(entry => entry.source === SITE_HEADERS);
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/health`);
    headers.forEach(({ key, value }) => assert.equal(response.headers.get(key), value, key));
  });
});
