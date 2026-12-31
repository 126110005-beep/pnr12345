const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Runs the real form-filling code from requisition.js against simple stand-ins for the page.
const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'requisition.js'), 'utf8');
function slice(from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} must be present`);
  return source.slice(start, end);
}
const definitions = slice('const CLASSES = [', '/* ---------- Build the rows');
const filling = slice('/* ---------- Fill from the PNR API', '/* ---------- Signature ---------- */');

const ticket = {
  trainNumber: '12046', trainName: 'CDG NDLS SHATABDI',
  from: 'CDG', fromName: 'CHANDIGARH', boarding: 'UMB', boardingName: 'AMBALA CANT JN',
  to: 'NDLS', toName: 'NEW DELHI', journeyDate: '05-01-2027', travelClass: 'CC',
  passengers: [{}, {}, {}],
};
const reply = (body, ok = true) => ({ ok, json: async () => body });
const noSchedule = async () => reply({ error: 'unavailable' }, false);

function openForm({ saved = {}, fetch = noSchedule } = {}) {
  const elements = new Map();
  const element = () => ({
    value: '', textContent: '', disabled: false, attributes: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, replaceChildren() {}, append() {}, addEventListener() {}, dispatchEvent() {}, querySelector: () => element(), querySelectorAll: () => [],
  });
  const $ = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const store = new Map(Object.entries(saved));
  const PnrHistory = {
    get: pnr => store.get(pnr) || null,
    save: (pnr, patch = {}) => store.set(pnr, { ...store.get(pnr), ...patch, pnr }),
    render() {},
  };
  const form = { querySelectorAll: () => [], dispatchEvent() {} };
  const api = new Function('$', 'form', 'fetch', 'PnrHistory', 'AppIcons', 'window', 'Event', 'StationMatch', 'SavedRules', 'document',
    `${definitions}
    const hints = []; const hint = { set textContent(text) { hints.push(text); }, classList: { toggle() {} } };
    const rowOf = () => ({ querySelector: () => hint, classList: { add() {}, contains: () => false } });
    const check = () => true, refreshPairedFields = () => {}, fitAllInputText = () => {}, fitInputText = () => {};
    const loadStations = async () => {}, loadStationSuggestionsIfPresent = () => {}, say = () => {};
    ${filling}
    return { applyApi, fetchPnr, loadPnr, snapshot, hints, startPnr: typeof startPnr === 'function' ? startPnr : () => {} };`)(
    $, form, fetch, PnrHistory, { setLabel() {} }, { addEventListener() {} }, class {}, require('../public/station-match'), require('../public/saved-rules'), { createElement: element });
  return { ...api, $, store };
}

test('the form uses the boarding point on the ticket, not the station the ticket starts from', () => {
  const page = openForm();
  page.applyApi(ticket);
  assert.equal(page.$('from').value, 'UMB - AMBALA CANT JN');
});

test('without a separate boarding point the starting station is used', () => {
  const page = openForm();
  page.applyApi({ ...ticket, boarding: '', boardingName: '' });
  assert.equal(page.$('from').value, 'CDG - CHANDIGARH');
  page.applyApi({ ...ticket, boarding: 'CDG', boardingName: '' });
  assert.equal(page.$('from').value, 'CDG - CHANDIGARH');
});

test('reopening a saved PNR keeps every value the user changed', async () => {
  const page = openForm();
  page.applyApi(ticket);
  page.$('pnr').value = '2101234567';
  Object.entries({ berths: '2', from: 'KUN - KARNAL', to: 'DLI - DELHI', cls: 'EC', train: '12046 - EDITED', passenger: 'A TRAVELLER' })
    .forEach(([id, value]) => { page.$(id).value = value; });
  const later = openForm({ saved: { 2101234567: { api: ticket, form: page.snapshot() } } });
  await later.loadPnr('2101234567');
  assert.deepEqual(
    ['berths', 'from', 'to', 'cls', 'train', 'passenger'].map(id => later.$(id).value),
    ['2', 'KUN - KARNAL', 'DLI - DELHI', 'EC', '12046 - EDITED', 'A TRAVELLER']);
});

test('a station the user corrected survives the schedule lookup too', async () => {
  const schedule = async () => reply({ data: { stations: [
    { StationCode: 'KLK', StationName: 'KALKA', Day: 1 }, { StationCode: 'UMB', StationName: 'AMBALA', Day: 1 },
  ] } });
  const page = openForm();
  page.applyApi(ticket);
  page.$('originFrom').value = 'SML - SHIMLA';
  page.$('originDate').value = '04-01-2027';
  const later = openForm({ fetch: schedule, saved: { 2101234567: { api: ticket, form: page.snapshot() } } });
  await later.loadPnr('2101234567');
  assert.equal(later.$('originFrom').value, 'SML - SHIMLA');
  assert.equal(later.$('originDate').value, '04-01-2027');
});

test('forms saved before the boarding fix are corrected when reopened', async () => {
  const old = { from: 'CDG - CHANDIGARH', to: 'NDLS - NEW DELHI', berths: '3' };
  const page = openForm({ saved: { 2101234567: { api: ticket, form: old } } });
  await page.loadPnr('2101234567');
  assert.equal(page.$('from').value, 'UMB - AMBALA CANT JN');
});

test('a slow PNR lookup cannot fill the form after another PNR was opened', async () => {
  let answer;
  const other = { ...ticket, trainNumber: '22222', trainName: 'OTHER', passengers: [{}] };
  const page = openForm({
    fetch: url => (String(url).includes('/api/pnr/') ? new Promise(resolve => { answer = resolve; }) : noSchedule()),
    saved: { 2222222222: { api: other } },
  });
  page.$('pnr').value = '1111111111';
  const slow = page.fetchPnr();
  await page.loadPnr('2222222222');
  answer(reply(ticket));
  await slow;
  assert.equal(page.$('pnr').value, '2222222222');
  assert.equal(page.$('train').value, '22222 - OTHER');
  assert.equal(page.store.has('1111111111'), false);
  assert.equal(page.$('fetchPnr').disabled, false);
});

test('an older form lookup cannot re-enable the button during a newer lookup', async () => {
  const answers = {};
  const page = openForm({ fetch: url => String(url).includes('/api/pnr/')
    ? new Promise(resolve => { answers[String(url).slice(-10)] = resolve; }) : noSchedule() });
  page.$('pnr').value = '1111111111';
  const first = page.fetchPnr();
  page.$('pnr').value = '2222222222';
  const second = page.fetchPnr();
  answers['1111111111'](reply(ticket));
  await first;
  assert.equal(page.$('fetchPnr').disabled, true);
  answers['2222222222'](reply(ticket));
  await second;
  assert.equal(page.$('fetchPnr').disabled, false);
});

test('details typed while the schedule is loading are not overwritten', async () => {
  let schedule;
  const page = openForm({
    fetch: () => new Promise(resolve => { schedule = resolve; }),
    saved: { 2101234567: { api: ticket, form: { passenger: 'OLD NAME', from: 'UMB - AMBALA CANT JN' } } },
  });
  const loading = page.loadPnr('2101234567');
  page.$('passenger').value = 'NEW NAME';
  schedule(reply({ data: { stations: [{ StationCode: 'KLK', StationName: 'KALKA', Day: 1 }] } }));
  await loading;
  assert.equal(page.$('passenger').value, 'NEW NAME');
});

test('values the user did not touch follow a newer ticket status', async () => {
  const filled = { berths: '3', cls: 'CC' };
  const page = openForm({ saved: { 2101234567: {
    api: { ...ticket, passengers: [{}, {}] }, filled, form: { berths: '3', cls: 'EC' },
  } } });
  await page.loadPnr('2101234567');
  assert.equal(String(page.$('berths').value), '2'); // a passenger was cancelled
  assert.equal(page.$('cls').value, 'EC'); // changed by hand, so kept
});

test('boarding before the originating date is an error', () => {
  const { dateProblem } = new Function(`${definitions}\nreturn { dateProblem };`)();
  assert.match(dateProblem('boardingDate', '07-01-2027', '06-01-2027'), /cannot be before/);
  assert.equal(dateProblem('boardingDate', '03-01-2027', '06-01-2027'), '');
  assert.equal(dateProblem('boardingDate', '', '06-01-2027'), '');
  assert.equal(dateProblem('originDate', '06-01-2027', ''), '');
});

test('a journey date that has passed warns but does not block the form', () => {
  const { dateProblem, dateWarning } = new Function(`${definitions}\nreturn { dateProblem, dateWarning };`)();
  const today = new Date(2027, 0, 5, 22, 30);
  const warning = (id, origin, boarding) => dateWarning(id, origin, boarding, today);
  assert.equal(dateProblem('boardingDate', '03-01-2027', '04-01-2027'), ''); // not an error
  assert.match(warning('boardingDate', '03-01-2027', '04-01-2027'), /already passed/);
  assert.match(warning('originDate', '04-01-2027', '04-01-2027'), /already passed/);
  assert.match(warning('originDate', '03-01-2027', '04-01-2027'), /originating date has already passed/);
  assert.equal(warning('boardingDate', '05-01-2027', '05-01-2027'), ''); // today is fine
  assert.equal(warning('boardingDate', '03-01-2027', '06-01-2027'), ''); // started earlier, boarding later
  assert.equal(warning('originDate', '03-01-2027', '06-01-2027'), ''); // future boarding
  assert.equal(warning('originDate', '', '04-01-2027'), ''); // incomplete origin
  assert.equal(warning('originDate', '06-01-2027', '04-01-2027'), ''); // invalid order
  assert.equal(warning('originDate', '04-01-2027', '03-01-2027'), ''); // invalid order even when both dates are past
  assert.equal(warning('train', '01-01-2020', '01-01-2020'), '');
});

test('the starting date is found when the timetable uses another code for the boarding station', async () => {
  const booking = { trainNumber: '14312', from: 'CLDY', fromName: 'CHANDLODIYA', boarding: 'CLDY', boardingName: 'CHANDLODIYA',
    to: 'AII', toName: 'AJMER JN', journeyDate: '30-12-2026', boardingTime: '22:21', passengers: [{}] };
  const stations = [
    { StationCode: 'BHUJ', StationName: 'BHUJ', Day: 1, STD: '16:15' },
    { StationCode: 'CBCC', StationName: 'CHANDLODIYA B CABIN', Day: 1, STD: '22:21' },
  ];
  const page = openForm({ fetch: async url => reply(String(url).includes('/api/pnr/') ? booking : { data: { stations } }) });
  page.$('pnr').value = '1234567890';
  assert.equal(await page.fetchPnr(), true);
  assert.equal(page.$('originDate').value, '30-12-2026');
});

test('berths leave out a passenger who was moved to a new PNR', () => {
  const page = openForm();
  page.applyApi({ ...ticket, newPnrs: ['2345678901'], passengers: [{ currentStatus: 'WL/36' }, { currentStatus: 'RELD/0' }] });
  assert.equal(String(page.$('berths').value), '1');
  assert.equal(page.$('movedNote').hidden, false); // said on every step, not only beside the PNR box
  page.applyApi(ticket);
  assert.equal(page.$('movedNote').hidden, true);
});

test('one ticket\'s passenger never lands on the form of the next PNR', () => {
  const page = openForm({ saved: { 2101234567: { api: ticket } } });
  page.$('pnr').value = '2101234567';
  page.startPnr('2101234567');
  page.applyApi(ticket);
  Object.entries({ passenger: 'A TRAVELLER', mobile: '9876501234', requestOf: 'OFFICE' }).forEach(([id, value]) => { page.$(id).value = value; });
  page.startPnr('2101234567'); // the same PNR again changes nothing
  assert.equal(page.$('passenger').value, 'A TRAVELLER');
  page.startPnr('2222222222');
  assert.deepEqual(['passenger', 'mobile', 'train', 'from'].map(id => page.$(id).value), ['', '', '', '']);
  assert.equal(page.$('requestOf').value, 'OFFICE'); // the same office asks for the next one
});

test('correcting a mistyped PNR keeps a form that was filled by hand', () => {
  const page = openForm({ saved: { 2101234567: { form: {} } } });
  page.startPnr('2101234567');
  page.$('passenger').value = 'A TRAVELLER';
  page.startPnr('2101234568');
  assert.equal(page.$('passenger').value, 'A TRAVELLER');
});

test('a station keeps its name when the name happens to contain the code', () => {
  const page = openForm();
  page.applyApi({ ...ticket, to: 'BH', toName: 'BHARUCH JN', boarding: 'R', boardingName: 'RAIPUR JN' });
  assert.equal(page.$('to').value, 'BH - BHARUCH JN');
  assert.equal(page.$('from').value, 'R - RAIPUR JN');
  page.applyApi({ ...ticket, to: 'BH', toName: 'BH - BHARUCH JN' });
  assert.equal(page.$('to').value, 'BH - BHARUCH JN');
});

test('without a connection the form says so in plain words', async () => {
  const page = openForm({ fetch: async () => { throw new TypeError('Failed to fetch'); } });
  page.$('pnr').value = '2101234567';
  assert.equal(await page.fetchPnr(), false);
  assert.match(page.hints.at(-1), /^Could not connect\./);
});
