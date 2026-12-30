const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'status.js'), 'utf8');
const start = source.indexOf('function plainSummary(');
const end = source.indexOf('\nfunction syncEmptyState', start);
assert.ok(start >= 0 && end > start, 'plainSummary must be present');
const { plainSummary } = new Function(`${source.slice(start, end)}\nreturn { plainSummary };`)();

const p = status => ({ currentStatus: status });

test('all confirmed passengers read as one clear sentence', () => {
  const text = plainSummary([p('CNF/B1/4'), p('CNF/B1/5')], { cnf: 2, rac: 0, wl: 0, can: 0 }, 'Chart Prepared');
  assert.equal(text, 'All 2 passengers are confirmed. The chart is prepared, so changes are unlikely. Check again before you board.');
});

test('a single confirmed ticket is described in the singular', () => {
  assert.match(plainSummary([p('CNF/S1/9')], { cnf: 1, rac: 0, wl: 0, can: 0 }, ''), /^Your ticket is confirmed\./);
});

test('mixed statuses show counts and the best waitlist position', () => {
  const text = plainSummary(
    [p('CNF/C3/41'), p('RAC/2'), p('WL/9'), p('WL/4')],
    { cnf: 1, rac: 1, wl: 2, can: 0 }, 'Chart Not Prepared');
  assert.match(text, /^1 of 4 passengers confirmed; 1 is RAC/);
  assert.match(text, /2 are waitlisted \(best position 4\)/);
  assert.match(text, /chart is not prepared yet/);
});

test('cancelled passengers are mentioned and unknown chart states add nothing', () => {
  const text = plainSummary([p('CAN'), p('CNF/B2/1')], { cnf: 1, rac: 0, wl: 0, can: 1 }, 'Unknown');
  assert.equal(text, '1 of 2 passengers confirmed; 1 is cancelled.');
});

test('a released passenger is not left out of the summary', () => {
  const text = plainSummary([p('WL/36'), p('RELD/0')], { cnf: 0, rac: 0, wl: 1, can: 0, rel: 1 }, 'Chart Not Prepared');
  assert.match(text, /^1 is waitlisted \(best position 36\); 1 is no longer on this PNR\./);
});

test('the new PNR, berth and class are filled in beside a released passenger', () => {
  const from = source.indexOf('function fillMovedRows(');
  const element = () => ({ children: [], append(child) { this.children.push(child); }, replaceChildren() { this.children = []; } });
  const box = element();
  const asked = [];
  const fill = new Function('document', 'statusTone', `${source.slice(from, source.indexOf('\n}', from) + 2)}\nreturn fillMovedRows;`)(
    { querySelectorAll: query => { asked.push(query); return [box]; }, createElement: element }, () => 'cnf');
  const text = () => box.children.map(child => child.textContent);
  fill('2345678901', null);
  assert.deepEqual(text(), ['New PNR 2345678901']);
  fill('2345678901', { travelClass: 'SL', journeyDate: '30-12-2026', passengers: [{ currentStatus: 'CNF/S2/16/SU' }] });
  assert.deepEqual(text(), ['New PNR 2345678901', 'CNF/S2/16/SU', 'Class SL']);
  assert.match(asked[0], /data-pnr="2345678901"/);
});

test('the copy button copies the summary, not its own click', async () => {
  const from = source.indexOf('async function copyJourneySummary(');
  const listener = /\$\('copySummary'\)\.addEventListener\('click', (.+)\);/.exec(source)[1];
  const copied = [];
  const click = new Function('$', 'lastResult', 'shareTextForJourney', 'setMsg', 'navigator',
    `${source.slice(from, source.indexOf('\n}', from) + 2)}\nreturn ${listener};`)(
    () => ({ value: '' }), { pnr: '2101234567' }, async () => 'the summary', () => {}, { clipboard: { writeText: async text => { copied.push(text); } } });
  await click({ type: 'click' });
  assert.deepEqual(copied, ['the summary']);
});

test('a berth that is already given is not said to be coming later', () => {
  const from = source.indexOf('function statusExplanation(');
  const explain = new Function(`${source.slice(from, source.indexOf('\n}', from) + 2)}\nreturn statusExplanation;`)();
  assert.equal(explain('CNF/S3/28/LB'), 'Confirmed.');
  assert.match(explain('CNF'), /may appear after chart preparation/);
});
