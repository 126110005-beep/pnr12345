const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const rules = require('../public/saved-rules');

const day = rules.dayNumber('29-12-2026');
const entry = (pnr, date, extra = {}) => ({ pnr, api: { boardingDate: date, passengers: [] }, ...extra });
const pnrs = list => list.map(item => item.pnr);

test('dates are read strictly and today is counted in India', () => {
  assert.equal(rules.dayNumber('30-12-2026') - day, 1);
  for (const bad of ['', undefined, '31-02-2026', '2026-12-29', 'soon']) assert.equal(rules.dayNumber(bad), null);
  assert.equal(rules.today(Date.parse('2026-12-28T18:29:00Z')), day - 1);
  assert.equal(rules.today(Date.parse('2026-12-28T18:30:00Z')), day); // midnight in India
});

test('the nearest journey comes first and past ones are kept apart', () => {
  const list = [entry('1', '05-01-2027'), entry('2', '20-12-2026'), entry('3', '29-12-2026'), { pnr: '4' }, entry('5', '28-12-2026'), entry('6', '30-12-2026')];
  const { upcoming, past } = rules.arrange(list, day);
  assert.deepEqual(pnrs(upcoming), ['3', '6', '1', '4']);
  assert.deepEqual(pnrs(past), ['5', '2']);
});

test('the journey date falls back to the ticket date and then to the form', () => {
  assert.equal(rules.journeyDay({ api: { boardingDate: '', journeyDate: '29-12-2026' } }), day);
  assert.equal(rules.journeyDay({ form: { boardingDate: '29-12-2026' } }), day);
  assert.equal(rules.journeyDay({}), null);
});

test('a full list loses its oldest past journeys, never an upcoming one before them', () => {
  const list = [entry('new', '30-12-2026'), entry('p1', '01-12-2026'), entry('p2', '10-12-2026'), entry('old', '15-01-2027')];
  assert.deepEqual(pnrs(rules.trim(list, 3, day)), ['new', 'p2', 'old']);
  assert.deepEqual(pnrs(rules.trim(list, 1, day)), ['new']);
  assert.equal(rules.trim(list, 4, day), list);
  // Looking up an old ticket still shows it.
  assert.deepEqual(pnrs(rules.trim([entry('just', '01-01-2026'), ...list], 4, day)), ['just', 'new', 'p2', 'old']);
});

test('HO quota is named only when the berths are in it', () => {
  const ho = (...passengers) => rules.hoStatus({ api: { passengers: passengers.map(([quota, currentStatus]) => ({ quota, currentStatus })) } });
  assert.equal(ho(['HO', 'CNF/S3/28/LB'], ['HO', 'CNF/S3/29/MB']), 'Confirmed in HO quota');
  assert.equal(ho(['HO', 'CNF/S3/28/LB'], ['GN', 'RLWL/3']), 'HO quota: 1 of 2 confirmed');
  assert.equal(ho(['HO', 'CNF/S3/28/LB'], ['HO', 'CAN/MOD']), 'Confirmed in HO quota');
  assert.equal(ho(['HO', 'PQWL/4']), 'In HO quota, not confirmed yet');
  assert.equal(ho(['GN', 'CNF/S3/28/LB']), '');
  assert.equal(rules.hoStatus({}), '');
});

test('a form counts once it names the passenger, and as made once it was sent out', () => {
  assert.equal(rules.formState({ form: { pnr: '1', passenger: 'A', mobile: '' } }), '');
  assert.equal(rules.formState({ form: { passenger: 'A', mobile: '9000000000' } }), 'filled');
  assert.equal(rules.formState({ form: {}, formMadeAt: 5 }), 'made');
  assert.equal(rules.formState({}), '');
});

function run(answers, saved, options = {}) {
  const kept = [];
  const waits = [];
  return rules.checkAll({
    pnrs: Object.keys(answers),
    lookup: async pnr => { const answer = answers[pnr]; if (answer instanceof Error) throw answer; if (options.during) options.during(pnr); return answer; },
    before: pnr => saved[pnr],
    keep: (pnr, api, changed) => kept.push([pnr, changed]),
    progress() {}, stopped: () => false, wait: async ms => waits.push(ms), ...options,
  }).then(result => ({ result, kept, waits }));
}
const status = text => ({ passengers: [{ currentStatus: text }] });
const ok = text => ({ status: 200, api: status(text) });

test('all are checked in turn, slowly enough for the server, and changes are counted', async () => {
  const { result, kept, waits } = await run({ a: ok('CNF/B1/2'), b: ok('WL/4'), c: ok('WL/1') }, { a: status('WL/2'), b: status('WL/4'), c: null });
  assert.deepEqual(kept, [['a', true], ['b', false], ['c', false]]);
  assert.deepEqual(result, { checked: 3, changed: 1, failed: 0, limited: false });
  assert.equal(waits.length, 2);
  assert.ok(waits.every(ms => 60000 / ms < 20));
});

test('one failure does not stop the rest, but the server saying "too many" does', async () => {
  const realError = console.error;
  console.error = () => {};
  try {
    const failed = await run({ a: new Error('offline'), b: { status: 404 }, c: ok('WL/1') }, { a: null, b: null, c: null });
    assert.deepEqual(failed.result, { checked: 1, changed: 0, failed: 2, limited: false });
    const limited = await run({ a: ok('WL/1'), b: { status: 429 }, c: ok('WL/1') }, { a: null, b: null, c: null });
    assert.deepEqual(limited.result, { checked: 1, changed: 0, failed: 0, limited: true });
  } finally { console.error = realError; }
});

test('a PNR removed meanwhile is not brought back, and checking can be stopped', async () => {
  const saved = { a: null, b: null };
  const { kept } = await run({ a: ok('WL/1'), b: ok('WL/1') }, saved, { during: pnr => { if (pnr === 'b') delete saved.b; } });
  assert.deepEqual(kept.map(item => item[0]), ['a']);
  let calls = 0;
  const halted = await run({ a: ok('WL/1'), b: ok('WL/1') }, { a: null, b: null }, { stopped: () => (calls += 1) > 1 });
  assert.equal(halted.result.checked, 1);
});

test('the summary is plain', () => {
  assert.equal(rules.summary({ checked: 5, changed: 2, failed: 0 }), 'Checked 5 PNRs. 2 changed.');
  assert.equal(rules.summary({ checked: 1, changed: 0, failed: 1 }), 'Checked 1 PNR. No changes. 1 could not be checked.');
});

test('the pages load the rules before the list that uses them', () => {
  for (const page of ['index.html', 'requisition.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', page), 'utf8');
    assert.ok(html.indexOf('src="saved-rules.js"') > 0 && html.indexOf('src="saved-rules.js"') < html.indexOf('src="history.js"'), page);
  }
});

test('a passenger moved to a new PNR is named, and not counted on the old one', () => {
  const api = { newPnrs: ['2345678901'], passengers: [{ currentStatus: 'CNF/B1/1', quota: 'HO' }, { currentStatus: 'RELD/0', quota: 'GN' }] };
  assert.equal(rules.movedText({ api }), '1 moved to a new PNR');
  assert.equal(rules.movedText({ api: { ...api, newPnrs: [] } }), '1 released from this PNR');
  assert.equal(rules.movedText({ api: { passengers: [{ currentStatus: 'WL/4' }] } }), '');
  assert.equal(rules.movedText({}), '');
  assert.equal(rules.hoStatus({ api }), 'Confirmed in HO quota');
  assert.equal(require('../public/journey-rules').passengersOf(api).length, 1);
});

test('a moved passenger is followed to the new PNR wherever a status is written in one line', () => {
  const ticket = { newPnrs: ['2345678901'] };
  assert.equal(rules.currentText(ticket, { currentStatus: 'WL/36' }), 'WL/36');
  assert.equal(rules.currentText(ticket, { currentStatus: 'RELD/0' }), 'RELD/0 → PNR 2345678901');
  assert.equal(rules.currentText({ ...ticket, newTickets: { 2345678901: { passengers: [{ currentStatus: 'CNF/S2/16/SU' }] } } }, { currentStatus: 'RELD/0' }), 'RELD/0 → CNF/S2/16/SU');
  assert.equal(rules.currentText({}, { currentStatus: 'RELD/0' }), 'RELD/0');
});

test('a damaged saved entry does not stop the list from being drawn', () => {
  const broken = { pnr: '2101234567', api: { passengers: 'x', newPnrs: 5 } };
  assert.equal(rules.movedText(broken), '');
  assert.equal(rules.hoStatus(broken), '');
});

test('importing a backup leaves out damaged ticket details', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const store = new Map();
  const localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
  const element = { addEventListener() {} };
  const history = new Function('window', 'document', 'localStorage', 'SavedRules', 'CustomEvent',
    `${fs.readFileSync(path.join(__dirname, '..', 'public', 'history.js'), 'utf8')}\nreturn PnrHistory;`)(
    { addEventListener() {}, dispatchEvent() {} }, { addEventListener() {}, createElement: () => element, body: { appendChild() {} } }, localStorage, rules, class {});
  assert.equal(history.importEntries([
    { pnr: '2101234567', api: { passengers: 'x' }, form: { passenger: 'A' } },
    { pnr: '2101234568', api: { passengers: [{ currentStatus: 'CNF/S1/2' }, null], newPnrs: 'x' } },
  ]), 2);
  assert.equal(history.get('2101234567').api, undefined);
  assert.equal(history.get('2101234567').form.passenger, 'A');
  assert.deepEqual(history.get('2101234568').api, { passengers: [{ currentStatus: 'CNF/S1/2' }], newPnrs: [] });
});
