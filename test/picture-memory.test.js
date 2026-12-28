// Uses a fake database client: these tests never touch the real one.
process.env.TURSO_DATABASE_URL = 'libsql://fake.example';
process.env.TURSO_AUTH_TOKEN = 'fake';

const test = require('node:test');
const assert = require('node:assert/strict');

const stored = [];
let used = 0;
const clientPath = require.resolve('@libsql/client');
require.cache[clientPath] = {
  id: clientPath, filename: clientPath, loaded: true,
  exports: { createClient: () => ({ execute: async query => {
    if (/INSERT INTO response_cache/.test(query.sql)) stored.push(query.args);
    if (/usage_count \(name, used\)/.test(query.sql)) return { rows: [{ used: (used += 1) }] };
    return { rows: [] };
  } }) },
};
const { isFingerprint, recall, keep } = require('../picture-memory');
const { countUse } = require('../turso-cache');

const file = 'c'.repeat(64);

test('what the database holds shows neither the text nor the fingerprint', async () => {
  await keep(file, ['PNR 2101234567 A Traveller']);
  const row = JSON.stringify(stored[0]);
  assert.doesNotMatch(row, /2101234567|Traveller/);
  assert.ok(!row.includes(file));
  assert.deepEqual(await recall(file), ['PNR 2101234567 A Traveller']);
  assert.deepEqual(await recall('d'.repeat(64)), []);
});

test('only real fingerprints are accepted', () => {
  assert.equal(isFingerprint(file), true);
  assert.equal(isFingerprint(file + '-3'), true);
  for (const bad of [undefined, '', 'abc', file + 'x', file.toUpperCase() + '!', 5]) assert.equal(isFingerprint(bad), false);
});

test('uses are counted in the database, across server instances', async () => {
  assert.equal(await countUse('azure-2026-12'), 1);
  assert.equal(await countUse('azure-2026-12'), 2);
});
