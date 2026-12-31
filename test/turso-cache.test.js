// Uses a fake database client: these tests never touch the real one.
process.env.TURSO_DATABASE_URL = 'libsql://fake.example';
process.env.TURSO_AUTH_TOKEN = 'fake';

const test = require('node:test');
const assert = require('node:assert/strict');

const statements = [];
let select;
const clientPath = require.resolve('@libsql/client');
require.cache[clientPath] = {
  id: clientPath, filename: clientPath, loaded: true,
  exports: { createClient: () => ({ execute: async query => {
    statements.push(query.sql || query);
    if (select && query.sql?.startsWith('SELECT')) return select();
    return { rows: [] };
  } }) },
};
const { getCached, setCached } = require('../turso-cache');

test('expired rows are cleaned on the first write, not on every write', async () => {
  for (let i = 0; i < 5; i += 1) await setCached(`key-${i}`, { i }, 1000);
  const cleanups = statements.filter(sql => /DELETE FROM response_cache WHERE expires_at <= \?/.test(sql));
  assert.equal(cleanups.length, 1);
  assert.equal(statements.filter(sql => /INSERT INTO response_cache/.test(sql)).length, 5);
});

test('an older database read cannot undo a concurrent refresh', async t => {
  t.after(() => { select = undefined; });
  select = async () => {
    await setCached('refresh', 'new', 60000);
    return { rows: [{ payload: '"old"', expires_at: Date.now() + 1000 }] };
  };
  assert.equal(await getCached('refresh'), 'new');
  assert.equal(await getCached('refresh'), 'new');
});

test('rows expiring in transit are discarded without deleting newer writes', async t => {
  t.after(() => { select = undefined; });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  select = () => {
    const expiry = now + 10;
    now += 20;
    return { rows: [{ payload: '"old"', expires_at: expiry }] };
  };
  assert.equal(await getCached('expired'), undefined);
  assert.match(statements.at(-1), /DELETE .*cache_key = \? AND expires_at <= \?/);
});
