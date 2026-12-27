// Sample data must never reach the shared database, which production may also read.
process.env.USE_MOCK = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');

const calls = [];
const cachePath = require.resolve('../turso-cache');
require.cache[cachePath] = {
  id: cachePath, filename: cachePath, loaded: true,
  exports: {
    getCached: async key => { calls.push(`read ${key}`); return undefined; },
    setCached: async key => { calls.push(`write ${key}`); },
  },
};
const app = require('../server');

test('mock PNR lookups neither read nor write the shared cache', async () => {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/pnr/2101234567`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).mock, true);
    assert.deepEqual(calls, []);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
