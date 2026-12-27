const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'train-enquiries.js'), 'utf8');
const start = source.indexOf('  function normalizedKey(');
const end = source.indexOf('  function appendSummary(', start);
assert.ok(start >= 0 && end > start, 'title helper functions must be present');
const { stationTitle, trainTitle } = new Function(
  `${source.slice(start, end)}\nreturn { stationTitle, trainTitle };`)();

test('route stops from live NTES data show the station name and code', () => {
  // Live-status stops use SN (name) and SC (code); they used to render as "Stop 1".
  assert.equal(stationTitle({ SC: 'UMB', SN: 'AMBALA CANTT' }), 'AMBALA CANTT (UMB)');
});

test('schedule rows with long key names still produce station titles', () => {
  assert.equal(stationTitle({ stationName: 'NEW DELHI', stationCode: 'ndls' }), 'NEW DELHI (NDLS)');
  assert.equal(stationTitle({ stnCode: 'cdg' }), 'CDG');
});

test('rows with no station information give an empty title', () => {
  assert.equal(stationTitle({}), '');
  assert.equal(stationTitle(null), '');
});

test('train titles combine number and name and fall back gracefully', () => {
  assert.equal(trainTitle({ TrainNo: '12046', TrainName: 'NDLS SHATABDI' }, 'x').includes('12046'), true);
  assert.equal(trainTitle({}, 'Fallback'), 'Fallback');
});
