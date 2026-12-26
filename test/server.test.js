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
    assert.equal(manifest.start_url, '/requisition.html');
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

test('Digital Asset Links are unavailable until the Android app signing details are configured', async () => {
  const originalPackageName = process.env.ANDROID_PACKAGE_NAME;
  const originalFingerprints = process.env.ANDROID_SHA256_CERT_FINGERPRINTS;
  delete process.env.ANDROID_PACKAGE_NAME;
  delete process.env.ANDROID_SHA256_CERT_FINGERPRINTS;
  try {
    await withServer(async baseUrl => {
      const response = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error, 'Android app-link verification is not configured.');
    });
  } finally {
    if (originalPackageName === undefined) delete process.env.ANDROID_PACKAGE_NAME;
    else process.env.ANDROID_PACKAGE_NAME = originalPackageName;
    if (originalFingerprints === undefined) delete process.env.ANDROID_SHA256_CERT_FINGERPRINTS;
    else process.env.ANDROID_SHA256_CERT_FINGERPRINTS = originalFingerprints;
  }
});

test('Digital Asset Links include the configured Android package and signing certificate', async () => {
  const originalPackageName = process.env.ANDROID_PACKAGE_NAME;
  const originalFingerprints = process.env.ANDROID_SHA256_CERT_FINGERPRINTS;
  const fingerprint = Array(32).fill('AB').join(':');
  process.env.ANDROID_PACKAGE_NAME = 'com.railjourney.pnr';
  process.env.ANDROID_SHA256_CERT_FINGERPRINTS = fingerprint;
  try {
    await withServer(async baseUrl => {
      const response = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), [{
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.railjourney.pnr',
          sha256_cert_fingerprints: [fingerprint],
        },
      }]);
    });
  } finally {
    if (originalPackageName === undefined) delete process.env.ANDROID_PACKAGE_NAME;
    else process.env.ANDROID_PACKAGE_NAME = originalPackageName;
    if (originalFingerprints === undefined) delete process.env.ANDROID_SHA256_CERT_FINGERPRINTS;
    else process.env.ANDROID_SHA256_CERT_FINGERPRINTS = originalFingerprints;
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
