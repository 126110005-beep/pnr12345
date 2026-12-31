const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/requisition.js'), 'utf8');
const start = source.indexOf('function refreshPairedField(');
const end = source.indexOf('/* ---------- Validation, draft, status', start);
assert.ok(start >= 0 && end > start);

test('equal journey fields can be separated and edited independently', () => {
  const classes = new Set();
  const classList = {
    contains: name => classes.has(name),
    toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
  };
  const label = {};
  const fields = [
    { dataset: { label: 'Originating date', sharedLabel: 'Originating & boarding date' }, querySelector: () => label },
    { querySelector: () => label },
  ];
  const toggle = { dataset: {}, setAttribute() {} };
  const row = { classList, querySelectorAll: () => fields, querySelector: () => toggle };
  const values = { originDate: { value: '05-12-2026' }, boardingDate: { value: '05-12-2026' } };
  const pair = { first: 'originDate', second: 'boardingDate' };
  const refresh = new Function('$', 'rowOf', 'fitInputText', 'PAIRED_FIELDS', 'setFormLabel',
    source.slice(start, end) + '\nreturn refreshPairedField;')(
    id => values[id], () => row, () => {}, [pair], (el, text) => { el.text = text; });
  refresh(pair);
  assert.equal(fields[1].hidden, true);
  classes.add('paired-separate');
  refresh(pair);
  assert.equal(fields[1].hidden, false);
  values.boardingDate.value = '06-12-2026';
  refresh(pair, 'boardingDate');
  assert.equal(values.originDate.value, '05-12-2026');
  assert.equal(values.boardingDate.value, '06-12-2026');
});
