const test = require('node:test');
const assert = require('node:assert/strict');

// Use an in-memory stand-in for Turso, including across simulated instances.
const rows = new Map();
const clientPath = require.resolve('@libsql/client');
require.cache[clientPath] = {
  id: clientPath, filename: clientPath, loaded: true,
  exports: { createClient: () => ({ execute: async query => {
    if (query.sql?.startsWith('INSERT INTO response_cache')) {
      const [key, payload, expires_at] = query.args;
      rows.set(key, { payload, expires_at });
    }
    if (query.sql?.startsWith('SELECT payload')) return { rows: rows.has(query.args[0]) ? [rows.get(query.args[0])] : [] };
    return { rows: [] };
  } }) },
};
process.env.TURSO_DATABASE_URL = 'libsql://fake.example';
process.env.TURSO_AUTH_TOKEN = 'fake';
process.env.PNR_CACHE_SECRET = 'test-only-secret-with-at-least-32-characters';
const modulePath = require.resolve('../turso-cache');
const freshCache = () => { delete require.cache[modulePath]; return require(modulePath); };

test('shared PNR cache encrypts ticket details and authenticates the lookup key', async () => {
  const ticket = { pnr: '2101234567', passengers: [{ currentStatus: 'CNF/B1/42' }] };
  await freshCache().setCached('pnr:2101234567', ticket, 60000);
  const [[key, row]] = rows;
  assert.equal(key.includes(ticket.pnr), false);
  assert.equal(row.payload.includes(ticket.pnr), false);
  assert.equal(row.payload.includes('CNF'), false);
  assert.deepEqual(await freshCache().getCached('pnr:2101234567'), ticket);
  const otherKey = require('node:crypto').createHmac('sha256',
    Buffer.from(require('node:crypto').hkdfSync('sha256', process.env.PNR_CACHE_SECRET, 'rail-journey', 'pnr-response-cache-v1', 32)))
    .update('pnr:2101234568').digest('hex');
  rows.set(otherKey, row);
  assert.equal(await freshCache().getCached('pnr:2101234568'), undefined);
});

test('without a secret PNRs stay in memory and never reach the database', async () => {
  delete process.env.PNR_CACHE_SECRET;
  delete process.env.ALERTS_SECRET;
  const cache = freshCache();
  const size = rows.size;
  await cache.setCached('pnr:2101234569', { pnr: '2101234569' }, 60000);
  assert.equal(rows.size, size);
  assert.deepEqual(await cache.getCached('pnr:2101234569'), { pnr: '2101234569' });
  assert.equal(await freshCache().getCached('pnr:2101234569'), undefined);
});
