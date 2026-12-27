// Uses a fake database client: these tests never touch the real one.
process.env.TURSO_DATABASE_URL = 'libsql://fake.example';
process.env.TURSO_AUTH_TOKEN = 'fake';

const test = require('node:test');
const assert = require('node:assert/strict');

const statements = [];
const clientPath = require.resolve('@libsql/client');
require.cache[clientPath] = {
  id: clientPath, filename: clientPath, loaded: true,
  exports: { createClient: () => ({ execute: async query => { statements.push(query.sql || query); return { rows: [] }; } }) },
};
const { setCached } = require('../turso-cache');

test('expired rows are cleaned on the first write, not on every write', async () => {
  for (let i = 0; i < 5; i += 1) await setCached(`key-${i}`, { i }, 1000);
  const cleanups = statements.filter(sql => /DELETE FROM response_cache WHERE expires_at <= \?/.test(sql));
  assert.equal(cleanups.length, 1);
  assert.equal(statements.filter(sql => /INSERT INTO response_cache/.test(sql)).length, 5);
});
