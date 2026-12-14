const test = require('node:test');
const assert = require('node:assert/strict');

const app = require('../server');
const requisitions = require('../requisition-store');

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
    assert.ok(manifest.icons.some(icon => icon.src === '/app-icon-192.png'));
    assert.ok(manifest.icons.some(icon => icon.src === '/app-icon-512.png'));

    for (const asset of ['/app-icon-192.png', '/app-icon-512.png', '/privacy.html']) {
      const response = await fetch(`${baseUrl}${asset}`);
      assert.equal(response.status, 200, `${asset} should be publicly available`);
    }
  });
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

test('station search returns an exact one-character station code', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/stations?q=R`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [{ code: 'R', name: 'RAIPUR JN' }]);
  });
});

test('requisition endpoint rejects missing fields', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/requisitions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pnr: '1234567890' }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /required requisition fields/i);
  });
});

test('requisition endpoint accepts a valid one-character station code', async () => {
  const originalCreate = requisitions.create;
  requisitions.create = async () => 'EQ-TEST';
  try {
    await withServer(async baseUrl => {
      const response = await fetch(`${baseUrl}/api/requisitions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pnr: '8156780890',
          requestOf: 'Test',
          train: '22973 GIMB PURI SUP',
          date: '09-12-2026',
          berths: 1,
          cls: '3A',
          from: 'GIMB - GANDHIDHAM BG',
          to: 'R - RAIPUR JN',
          passenger: 'Test Passenger',
          mobile: '9876543210',
        }),
      });
      assert.equal(response.status, 201);
      assert.equal((await response.json()).reference, 'EQ-TEST');
    });
  } finally {
    requisitions.create = originalCreate;
  }
});

test('requisition endpoint rejects a fractional berth count', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/requisitions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pnr: '8156780890',
        requestOf: 'Test',
        train: '22973 - GIMB PURI SUP',
        date: '09-12-2026',
        berths: 1.5,
        cls: '3A',
        from: 'GIMB',
        to: 'R',
        passenger: 'Test Passenger',
        mobile: '9876543210',
      }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'Berths must be a whole number from 1 to 99.');
  });
});

test('requisition endpoint rejects malformed JSON', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/requisitions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'Request body must be valid JSON.');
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

test('officer requisitions require authorization', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/requisitions`);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });
});
