const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'train-enquiries.js'), 'utf8');
const start = source.indexOf('  function normalizedKey(');
const end = source.indexOf('  function appendSummary(', start);
assert.ok(start >= 0 && end > start, 'title helper functions must be present');
const upStart = source.indexOf('  function upcomingHalts(');
const upEnd = source.indexOf('  function appendUpcoming(', upStart);
assert.ok(upStart >= 0 && upEnd > upStart, 'upcomingHalts must be present');
const { upcomingHalts } = new Function(`${source.slice(upStart, upEnd)}\nreturn { upcomingHalts };`)();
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

const halts = [
  { SC: 'CDG', WTTSTNS: [{ SC: 'GHG' }, { SC: 'DHPR' }] },
  { SC: 'UMB', WTTSTNS: [{ SC: 'MOY' }, { SC: 'SHDM' }] },
  { SC: 'KUN', WTTSTNS: [{ SC: 'BZJT' }] },
  { SC: 'NDLS', WTTSTNS: [] },
];

test('a train that has not started lists every halt as upcoming', () => {
  assert.deepEqual(upcomingHalts(halts, '').map(h => h.SC), ['CDG', 'UMB', 'KUN', 'NDLS']);
});

test('upcoming halts start after the station the train last crossed', () => {
  assert.deepEqual(upcomingHalts(halts, 'UMB').map(h => h.SC), ['KUN', 'NDLS']);
  assert.deepEqual(upcomingHalts(halts, 'umb').map(h => h.SC), ['KUN', 'NDLS']);
});

test('a train between halts (at a non-stopping station) skips the halt it already passed', () => {
  assert.deepEqual(upcomingHalts(halts, 'MOY').map(h => h.SC), ['KUN', 'NDLS']);
  assert.deepEqual(upcomingHalts(halts, 'BZJT').map(h => h.SC), ['NDLS']);
});

test('a train at its last station has nothing upcoming, and bad input is safe', () => {
  assert.deepEqual(upcomingHalts(halts, 'NDLS'), []);
  assert.deepEqual(upcomingHalts(null, 'UMB'), []);
  assert.deepEqual(upcomingHalts(halts, 'UNKNOWN').map(h => h.SC), ['CDG', 'UMB', 'KUN', 'NDLS']);
});
