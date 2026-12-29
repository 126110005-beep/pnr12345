// The database is set up but cannot be reached: counting must go on, so the daily limits still hold.
process.env.TURSO_DATABASE_URL = 'libsql://fake.example';
process.env.TURSO_AUTH_TOKEN = 'fake';

const test = require('node:test');
const assert = require('node:assert/strict');

let down = true;
let stored = 40;
const clientPath = require.resolve('@libsql/client');
require.cache[clientPath] = {
  id: clientPath, filename: clientPath, loaded: true,
  exports: { createClient: () => ({ execute: async query => {
    if (down) throw new Error('unreachable');
    if (!query.sql) return { rows: [] }; // creating the table
    return { rows: [{ used: (stored += 1) }] };
  } }) },
};
const { countUse } = require('../turso-cache');

test('uses are still counted while the database is down, and shared again once it is back', async () => {
  const realError = console.error;
  console.error = () => {};
  try {
    assert.equal(await countUse('ocrspace-2026-12-29'), 1);
    assert.equal(await countUse('ocrspace-2026-12-29'), 2);
    assert.equal(await countUse('ocrspace-2026-12-30'), 1); // each day has its own count
  } finally { console.error = realError; }
  down = false;
  assert.equal(await countUse('ocrspace-2026-12-29'), 41);
});
