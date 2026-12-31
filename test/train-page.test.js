const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'track-train.js'), 'utf8');
const start = source.indexOf('  function normalizedKey(');
const end = source.indexOf('  function appendSummary(', start);
assert.ok(start >= 0 && end > start, 'title helper functions must be present');
const distStart = source.indexOf('  function distanceCovered(');
const distEnd = source.indexOf('  function appendProgress(', distStart);
assert.ok(distStart >= 0 && distEnd > distStart, 'distanceCovered must be present');
const upStart = source.indexOf('  function upcomingHalts(');
const upEnd = source.indexOf('  function appendUpcoming(', upStart);
assert.ok(upStart >= 0 && upEnd > upStart, 'upcomingHalts must be present');
const { upcomingHalts } = new Function(`${source.slice(upStart, upEnd)}\nreturn { upcomingHalts };`)();
const helperSource = source.slice(start, end);
const { distanceCovered } = new Function(`${helperSource}\n${source.slice(distStart, distEnd)}\nreturn { distanceCovered };`)();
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

const run = (overrides = {}) => ({
  TTLDIST: 243, DSTN: 'NDLS', LSTN: '', CPOS: 'Departed',
  STNS: [
    { SC: 'CDG', DIST: 0, WTTSTNS: [{ SC: 'GHG', DIST: 11 }] },
    { SC: 'UMB', DIST: 45, WTTSTNS: [{ SC: 'MOY', DIST: 60 }] },
    { SC: 'NDLS', DIST: 243, WTTSTNS: [] },
  ],
  ...overrides,
});

test('distance covered uses the kilometre mark of the station the train last crossed', () => {
  assert.deepEqual(distanceCovered(run({ LSTN: 'UMB' })), { covered: 45, total: 243, remaining: 198, percent: 19 });
  assert.equal(distanceCovered(run({ LSTN: 'MOY' })).covered, 60);
});

test('a train that has not started has covered nothing and one that arrived has covered everything', () => {
  assert.equal(distanceCovered(run({ CPOS: 'Yet to start from its source', LSTN: '' })).percent, 0);
  assert.deepEqual(distanceCovered(run({ CPOS: 'Arrived at NEW DELHI(NDLS)', LSTN: 'NDLS' })),
    { covered: 243, total: 243, remaining: 0, percent: 100 });
});

test('distance covered is unavailable when NTES gives no usable distances', () => {
  assert.equal(distanceCovered({}), null);
  assert.equal(distanceCovered(run({ TTLDIST: 0, STNS: [{ SC: 'CDG', DIST: 0 }] })), null);
});

const stateStart = source.indexOf('  function runState(');
const stateEnd = source.indexOf('  function buildRunHero(', stateStart);
assert.ok(stateStart >= 0 && stateEnd > stateStart, 'runState must be present');
const stateSource = source.slice(stateStart, source.lastIndexOf('\n  }\n', stateEnd) + 5);
const { runState } = new Function(`${helperSource}\n${stateSource}\nreturn { runState };`)();
const headline = data => runState(data).headline;

test('the banner only says "on time" when NTES reports a delay figure', () => {
  assert.equal(headline({ CPOS: 'Departed from X at 01:04', LDEL: '1', LSTN: 'X', DSTN: 'NDLS' }), 'Running on time');
  assert.equal(headline({ CPOS: 'Departed from X at 01:04', LSTN: 'X', DSTN: 'NDLS' }), 'Running, delay not reported');
  assert.equal(headline({}), 'No live position for this date');
});

test('delays come from the position text or the delay field', () => {
  assert.equal(headline({ CPOS: 'Departed from Y (Delay: 00:33)', LDEL: '33', LSTN: 'Y', DSTN: 'CDG' }), 'Running 33 min late');
  assert.equal(headline({ CPOS: 'Departed from Y', LDEL: '69', LSTN: 'Y', DSTN: 'ASR' }), 'Running 1 h 9 min late');
});

test('a finished train is described as arrived, not running', () => {
  const done = { CPOS: 'Arrived at NEW DELHI(NDLS) at 12:30 (Delay: 02:25)', LDEL: '145', LSTN: 'NDLS', DSTN: 'NDLS' };
  assert.equal(headline(done), 'Arrived 2 h 25 min late');
  assert.equal(runState(done).moving, false);
  assert.equal(headline({ ...done, CPOS: 'Arrived at NEW DELHI(NDLS) at 10:05 (On Time)', LDEL: '0' }), 'Arrived on time');
  assert.equal(headline({ ...done, LSTN: 'GTL', CPOS: 'Arrived at GUNTAKAL (Delay: 00:19)', LDEL: '19' }), 'Running 19 min late');
});

test('waiting and cancelled trains are never shown as on time', () => {
  assert.equal(headline({ CPOS: 'Yet to start from its source', LDEL: '0' }), 'Not started yet');
  assert.equal(headline({ CPOS: 'Yet to start from its source', LDEL: '0', ISCANCEL: 1 }), 'Cancellation reported');
  assert.equal(headline({ CPOS: 'Departed from X', LDEL: '0', ISCANCEL: 0, LSTN: 'X', DSTN: 'Z' }), 'Running on time');
});

const keepStart = source.indexOf('  function keepsPickedDay(');
const keepEnd = source.indexOf('  let dateChosen', keepStart);
assert.ok(keepStart >= 0 && keepEnd > keepStart, 'keepsPickedDay must be present');
const { keepsPickedDay } = new Function(`${source.slice(keepStart, keepEnd)}\nreturn { keepsPickedDay };`)();

test('a picked day stays with its train and is dropped for a different one', () => {
  assert.equal(keepsPickedDay('12301', '12301'), true);
  assert.equal(keepsPickedDay('12301', '14217'), false);
  assert.equal(keepsPickedDay('', '12301'), true, 'a day picked before the first search still counts');
});

const refreshStart = source.indexOf('  const LIVE_REFRESH_MS');
const refreshEnd = source.indexOf('  // Updates the result in place.', refreshStart);
const liveStateStart = source.indexOf('  function runState(');
const liveStateEnd = source.indexOf('  // Big at-a-glance answer', liveStateStart);
assert.ok(refreshStart >= 0 && refreshEnd > refreshStart && liveStateEnd > liveStateStart, 'refresh helpers must be present');
const { shouldRefresh } = new Function(
  `${helperSource}\n${source.slice(liveStateStart, liveStateEnd)}\n${source.slice(refreshStart, refreshEnd)}\nreturn { shouldRefresh };`)();

test('a moving or waiting train is refreshed after two minutes, only while visible and online', () => {
  const moving = { checkedAt: 0, data: { CPOS: 'Departed from KOTA JN(KOTA) at 03:20', LDEL: '4', LSTN: 'KOTA', DSTN: 'NDLS' } };
  assert.equal(shouldRefresh(moving, 119999, true, true), false);
  assert.equal(shouldRefresh(moving, 120000, true, true), true);
  assert.equal(shouldRefresh(moving, 120000, false, true), false);
  assert.equal(shouldRefresh(moving, 120000, true, false), false);
  assert.equal(shouldRefresh({ checkedAt: 0, data: { CPOS: 'Yet to start from its source' } }, 120000, true, true), true);
});

test('finished, cancelled and missing runs are not refreshed', () => {
  const due = data => shouldRefresh({ checkedAt: 0, data }, 999999, true, true);
  assert.equal(due({ CPOS: 'Arrived at NEW DELHI(NDLS)', LDEL: '0', LSTN: 'NDLS', DSTN: 'NDLS' }), false);
  assert.equal(due({ CPOS: 'Yet to start', ISCANCEL: '1' }), false);
  assert.equal(due({}), false);
  assert.equal(shouldRefresh(null, 999999, true, true), false);
});

test('a delay is written in words, and coloured late only past five minutes', () => {
  const from = source.indexOf('  function delayBadge(');
  assert.ok(from >= 0, 'delayBadge must be present');
  const { delayBadge } = new Function(`${source.slice(from, source.indexOf('\n  }', from) + 4)}\nreturn { delayBadge };`)();
  assert.deepEqual(delayBadge('00:08'), { text: '8 min late', tone: 'late' });
  assert.deepEqual(delayBadge('01:05'), { text: '1 h 5 min late', tone: 'late' });
  assert.deepEqual(delayBadge('02:00'), { text: '2 h late', tone: 'late' });
  assert.deepEqual(delayBadge('00:03'), { text: '3 min late', tone: 'ok' });
  assert.deepEqual(delayBadge('00:00'), { text: 'On Time', tone: 'ok' });
  assert.deepEqual(delayBadge('On Time'), { text: 'On Time', tone: 'ok' });
});

test('refresh follows a changed date even after an explicit date lookup', () => {
  const needsLookup = new Function(source.slice(source.indexOf('  function needsLookup('), keepEnd) + 'return needsLookup;')();
  const run = { requestedDate: '2026-12-30' };
  assert.equal(needsLookup(run, '12046', '12046', '2026-12-31'), true);
  assert.equal(needsLookup(run, '12046', '12046', '2026-12-30'), false);
  assert.equal(needsLookup({ requestedDate: null }, '12046', '12046', null), false);
});

test('railway dates roll over in India and prefer the explicit year of a run', () => {
  const dates = new Function('PickupRules',
    source.slice(source.indexOf('  function startDateFromRun('), source.indexOf('  // Arriving from')) +
    'return { startDateFromRun };')(require('../public/pickup-rules'));
  const { indiaDate } = require('../public/journey-rules');
  const midnight = Date.parse('2026-12-31T18:30:00Z');
  assert.equal(indiaDate(0, midnight), '2027-01-01');
  assert.equal(indiaDate(-1, midnight), '2026-12-31');
  assert.equal(indiaDate(1, midnight), '2027-01-02');
  assert.equal(dates.startDateFromRun({ STD: '31-Dec-2026' }), '2026-12-31');
});
