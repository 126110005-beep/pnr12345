const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/requisition.js'), 'utf8');
const start = source.indexOf('const LANGUAGE_DRAFT_KEY');
const end = source.indexOf('function initializeForm(', start);
assert.ok(start >= 0 && end > start);

function form(storage, values, step, pairs = [], separated = new Set()) {
  const window = {};
  const messages = [];
  const api = new Function('window', 'document', 'sessionStorage', '$', 'FIELDS', 'say', 'PAIRED_FIELDS', 'rowOf',
    `let formPnr = '2101234567'; ${source.slice(start, end)}
    return { restoreLanguageDraft, pnr: () => formPnr };`)(window, { body: { dataset: { step } } }, storage,
    id => values[id], Object.keys(values), message => messages.push(message), pairs,
    id => ({ classList: { contains: () => separated.has(id), add: () => separated.add(id) } }));
  return { ...api, window, messages };
}

test('changing language preserves a partially filled form and consumes the temporary copy', () => {
  const data = new Map();
  const storage = { setItem: (k, v) => data.set(k, v), getItem: k => data.get(k), removeItem: k => data.delete(k) };
  const values = { pnr: { value: '2101234567' }, passenger: { value: 'Sample' }, mobile: { value: '' } };
  assert.equal(form(storage, values, 'passenger').window.saveRailFormForLanguageChange(), true);
  const restored = { pnr: { value: '' }, passenger: { value: '' }, mobile: { value: 'old' } };
  const page = form(storage, restored, '');
  page.restoreLanguageDraft();
  assert.equal(restored.passenger.value, 'Sample');
  assert.equal(restored.mobile.value, '');
  assert.equal(page.window.railRestoredStep, 'passenger');
  assert.equal(data.size, 0);
});

test('separately edited journey fields remain expanded after a language change', () => {
  const data = new Map();
  const storage = { setItem: (k, v) => data.set(k, v), getItem: k => data.get(k), removeItem: k => data.delete(k) };
  const pairs = [{ first: 'originDate', second: 'boardingDate' }];
  const values = { originDate: { value: '05-12-2026' }, boardingDate: { value: '05-12-2026' } };
  form(storage, values, 'journey', pairs, new Set(['originDate'])).window.saveRailFormForLanguageChange();
  const restored = new Set();
  form(storage, values, '', pairs, restored).restoreLanguageDraft();
  assert.ok(restored.has('originDate'));
});

test('a storage failure keeps the language switch from discarding the form', () => {
  const page = form({ setItem() { throw new Error('storage unavailable'); } }, { passenger: { value: 'Sample' } }, '');
  assert.equal(page.window.saveRailFormForLanguageChange(), false);
  assert.match(page.messages[0], /still open/);
});
