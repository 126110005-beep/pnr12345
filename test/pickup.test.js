const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const rules = require('../public/pickup-rules');
const { instant } = require('../public/journey-rules');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const ORDER = 'ENG-LPR-GEN-GEN-S1-S2-S3-S4-S5-S6-B2-B1-A1-GEN-LPR';
const now = instant('30-12-2026', '08:00');
const run = (changes = {}, stop = {}) => ({
  CPOS: 'Departed from VADODARA JN(BRC) at 07:50 30-Dec (Delay: 00:25)', TNM: 'SAYAJINAGRI EXP', STD: '29-Dec-2026',
  STNS: [
    { SC: 'BHUJ', SN: 'BHUJ', ETA: 'Source', ISD: true },
    { SC: 'BRC', SN: 'VADODARA JN', ETA: '07:45 30-Dec', DARR: '00:25', ISA: true, ISD: true },
    { SC: 'ST', SN: 'SURAT', ETA: '10:20 30-Dec', DARR: '00:25', PF: '2', ISA: false, ISD: false, arrivalCoachPosition: ORDER, ...stop },
    { SC: 'DDR', SN: 'DADAR', ETA: '14:20 30-Dec', DARR: '00:25', ISA: false, ISD: false },
  ],
  ...changes,
});
const link = { train: '20908', date: '29-12-2026', station: 'ST', coach: 'S3' };

test('a link holds only the train, date, station and chosen coach', () => {
  assert.equal(rules.makeLink('https://railjourney.app', link), 'https://railjourney.app/pickup.html#20908/29-12-2026/ST/S3');
  assert.equal(rules.makeLink('https://railjourney.app', { ...link, coach: '' }), 'https://railjourney.app/pickup.html#20908/29-12-2026/ST');
  assert.deepEqual(rules.readLink('#20908/29-12-2026/ST/S3'), link);
  assert.deepEqual(rules.readLink('#20908%2F29-12-2026%2Fst'), { ...link, coach: '' });
});

test('a PNR given by mistake never gets into a link, and broken links are refused', () => {
  assert.equal(rules.makeLink('', { ...link, train: '1234567890' }), '');
  assert.doesNotMatch(rules.makeLink('', { ...link, pnr: '1234567890', passengers: [{ name: 'Test' }] }), /1234567890|Test/);
  assert.equal(rules.readLink('#20908/29-12-2026/ST/1234567890').coach, '');
  for (const bad of ['', '#', '#20908', '#20908/31-02-2026/ST', '#20908/29-12-2026/<b>', '#abc/29-12-2026/ST', '#%E0%A4%A']) {
    assert.equal(rules.readLink(bad), null, bad);
  }
});

test('the page says when the train is expected, how late it is and where the coach stops', () => {
  const said = rules.arrival(run(), link, now);
  assert.equal(said.state, 'coming');
  assert.equal(said.headline, 'Running 25 min late');
  assert.equal(said.time, instant('30-12-2026', '10:20'));
  assert.equal(said.platform, '2');
  assert.equal(said.station, 'SURAT');
  assert.equal(said.part, 'middle');
  assert.equal(said.place, 6);
  assert.deepEqual(said.front, { towards: 'DADAR' });
  assert.equal(said.position, 'Departed from VADODARA JN(BRC) at 07:50 30-Dec');
  assert.equal(said.overdue, false);
});

test('arriving, waiting to start and cancelled are told apart', () => {
  const arrived = rules.arrival(run({}, { ISA: true, ETA: '10:21 30-Dec', DARR: '01:05' }), link, now);
  assert.deepEqual([arrived.state, arrived.headline, arrived.gone], ['arrived', 'Arrived 1 h 5 min late', false]);
  assert.equal(rules.arrival(run({}, { ISA: true, ISD: true }), link, now).gone, true);
  const waiting = rules.arrival(run({ CPOS: 'Yet to start from its source' }, { DARR: 'On Time' }), link, now);
  assert.deepEqual([waiting.state, waiting.headline, waiting.late], ['waiting', 'Not started yet', 0]);
  assert.equal(rules.arrival(run({ ISCANCEL: 1 }), link, now).state, 'cancelled');
});

test('nothing is made up when the data is missing', () => {
  assert.equal(rules.arrival(run(), { ...link, station: 'XYZ' }, now), null);
  assert.equal(rules.arrival(run(), { ...link, station: 'BHUJ' }, now), null); // it starts there
  assert.equal(rules.arrival({}, link, now), null);
  const bare = rules.arrival(run({}, { ETA: '', DARR: '', PF: '', arrivalCoachPosition: '' }), link, now);
  assert.deepEqual([bare.time, bare.late, bare.platform, bare.part, bare.place], [null, null, '', '', null]);
  assert.equal(bare.headline, 'Running, delay not reported');
  assert.equal(rules.arrival(run(), { ...link, coach: '' }, now).part, '');
});

test('a train past its expected time without an arrival is called overdue, not arrived', () => {
  const said = rules.arrival(run(), link, instant('30-12-2026', '10:30'));
  assert.deepEqual([said.state, said.overdue], ['coming', true]);
});

test('a train cut short is not said to reach a station it will not reach', () => {
  const short = run({ EXCP: '[Train is Partially Cancelled from: X to  Y]' }, { ETA: 'CANCEL', DARR: 'On Time', PF: '' });
  const said = rules.arrival(short, link, now);
  assert.deepEqual([said.state, said.headline, said.time], ['cancelled', 'Cancelled at this station', null]);
  assert.equal(said.notice, 'Train is Partially Cancelled from: X to Y');
  assert.deepEqual(rules.meetingStops(short.STNS).map(stop => stop.code), ['DDR']);
});

test('while an update is awaited the timetable and delay stand in for the expected time', () => {
  const said = rules.arrival(run({}, { ETA: '**UA**', STA: '07:20 30-Dec', DARR: '00:37' }), link, now);
  assert.equal(said.time, instant('30-12-2026', '07:57'));
  assert.equal(rules.arrival(run({}, { ETA: '**UA**', STA: '07:10 30-Dec', DARR: '00:37' }), link, now).overdue, true);
});

test('only stations still ahead can be shared', () => {
  assert.deepEqual(rules.meetingStops(run().STNS), [{ code: 'ST', name: 'SURAT' }, { code: 'DDR', name: 'DADAR' }]);
  assert.equal(rules.runDate('29-Dec-2026'), '29-12-2026');
  assert.equal(rules.runDate('soon'), '');
});

test('time left is short', () => {
  assert.equal(rules.timeLeft(140 * 60000), '2 h 20 min left');
  assert.equal(rules.timeLeft(12 * 60000), '12 min left');
  assert.equal(rules.timeLeft(3 * 86400000), '3 days left');
});

test('the pickup page is kept out of search and works offline as a page', () => {
  const page = read('public/pickup.html');
  assert.match(page, /<meta name="robots" content="noindex/);
  assert.doesNotMatch(read('public/sitemap.xml'), /pickup/);
  const worker = read('service-worker.template.js');
  for (const file of ['/pickup.html', '/pickup.js', '/pickup.css', '/pickup-rules.js', '/share-arrival.js']) assert.ok(worker.includes(`'${file}'`), file);
});

test('the page asks the server only about the train and its date', () => {
  const script = read('public/pickup.js');
  assert.deepEqual([...script.matchAll(/fetch\(([^\n]*)/g)].length, 1);
  assert.match(script, /fetch\(`\/api\/train\/\$\{link\.train\}\/live\?date=\$\{link\.date\}`/);
});

test('a station the railway forgot to mark is not offered once the train is past it', () => {
  // As on 14312: ADIPUR stayed unmarked although the train was hundreds of kilometres further.
  const data = run();
  data.STNS.splice(1, 0, { SC: 'AI', SN: 'ADIPUR', STA: '16:54 29-Dec', ETA: '**UA**', DARR: '00:08', PF: '2', ISA: false, ISD: false });
  assert.deepEqual(rules.meetingStops(data.STNS).map(stop => stop.code), ['ST', 'DDR']);
  const said = rules.arrival(data, { ...link, station: 'AI', coach: '' }, now);
  assert.equal(said.state, 'arrived');
  assert.equal(said.gone, true);
  assert.equal(said.overdue, false);
});
