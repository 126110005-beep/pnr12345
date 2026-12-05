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

test('PNR endpoint rejects short PNR values', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/pnr/123`);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'PNR must be exactly 10 digits.');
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
