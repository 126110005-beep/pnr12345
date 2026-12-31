const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');

// Minimal DOM for running the actual stepper and clear handler together.
function page({ values = {}, metadata = null, step = '' } = {}) {
  const chips = [];
  const created = [];
  class Element {
    constructor(id = '') {
      this.id = id; this.value = ''; this.dataset = {}; this.children = []; this.events = {};
      this.attributes = {}; this.classes = new Set();
      this.classList = {
        add: (...xs) => xs.forEach(x => this.classes.add(x)),
        remove: (...xs) => xs.forEach(x => this.classes.delete(x)),
        contains: x => this.classes.has(x),
        toggle: (x, on) => on ? this.classes.add(x) : this.classes.delete(x),
      };
    }
    appendChild(child) { child.parentElement = this; this.children.push(child); }
    append(...children) { children.forEach(child => this.appendChild(child)); }
    before(...children) { this.beforeChildren = children; }
    after(child) { if (child.className?.includes('src-chip')) chips.push(child); }
    remove() { const index = chips.indexOf(this); if (index >= 0) chips.splice(index, 1); }
    replaceChildren() { this.children = []; }
    setAttribute(k, v) { this.attributes[k] = v; }
    removeAttribute(k) { delete this.attributes[k]; }
    addEventListener(k, fn) { this.events[k] = fn; }
    scrollIntoView() {}
    querySelectorAll() { return []; }
    querySelector() { return null; }
    createCaption() { const el = new Element(); this.appendChild(el); return el; }
    createTHead() { const el = new Element(); this.appendChild(el); return el; }
    createTBody() { const el = new Element(); this.appendChild(el); return el; }
    insertRow() { const el = new Element(); this.appendChild(el); return el; }
    insertCell() { const el = new Element(); this.appendChild(el); created.push(el); return el; }
  }
  const fields = ['pnr', 'train', 'passenger', 'signName'];
  const elements = Object.fromEntries([...fields, ...fields.map(id => id + 'Hint'), 'rows', 'form', 'reset']
    .map(id => [id, new Element(id)]));
  Object.entries(values).forEach(([id, value]) => { elements[id].value = value; });
  const rows = fields.map(id => {
    const row = new Element(); row.dataset.f = id; return row;
  });
  const document = {
    body: { dataset: {} }, getElementById: id => elements[id] || null,
    createElement: tag => { const el = new Element(); el.tag = tag; created.push(el); return el; },
    querySelector: () => null,
    querySelectorAll: selector => selector === '#rows > .row' ? rows : selector === '.src-chip' ? [...chips] : [],
  };
  const events = {};
  const window = {
    railRestoredTicketMetadata: metadata, railRestoredStep: step,
    addEventListener: (name, fn) => { events[name] = fn; },
    dispatchEvent: event => events[event.type]?.(event),
  };
  const context = vm.createContext({
    document, window, ROWS: [], REQUIRED: ['pnr', 'train', 'passenger'], FIELDS: fields,
    SIGNER: { signName: true }, form: elements.form,
    localStorage: { getItem: () => null, setItem() {} }, setInterval() {},
    Event: class { constructor(type) { this.type = type; } }, confirm: () => true,
    pnrHint() {}, validateAll: () => true, check: () => true, rowOf: () => null,
    applyApi() {}, setSignature() {}, say() {}, resetFetchButton() {}, showMoved() {},
    refreshPairedFields() {}, fitAllInputText() {}, fillRun: 0, lastPnr: '', formPnr: '',
  });
  vm.runInContext(read('requisition-steps.js'), context);
  const source = read('requisition.js');
  const start = source.indexOf("$('reset').addEventListener");
  const end = source.indexOf("$('downloadForm').addEventListener", start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext("const $ = id => document.getElementById(id);\n" + source.slice(start, end), context);
  return { context, document, elements, rows, chips, window, created };
}

test('clearing from Review removes fetched cues and validation and returns to the first step', () => {
  const { context, document, elements, rows, chips } = page();
  elements.pnr.value = '2101234567';
  elements.train.value = '12046';
  elements.passenger.value = 'Sample';
  elements.signName.value = 'Signer';
  vm.runInContext("applyApi({ passengers: [] })", context);
  assert.ok(chips.length >= 2);
  const steps = elements.form.beforeChildren[0].children[0].children;
  const review = steps[4].children[0];
  review.events.click();
  assert.equal(document.body.dataset.step, 'review');
  assert.equal(steps[0].className, 'done');
  assert.ok(chips.length >= 2);
  rows.forEach(row => row.classList.add('good', 'bad'));
  elements.trainHint.textContent = 'Valid';
  elements.trainHint.classList.add('ok');
  elements.reset.events.click();
  assert.equal(document.body.dataset.step, 'pnr');
  assert.equal(steps[0].className, 'now');
  assert.ok(steps.slice(1).every(step => step.className === ''));
  assert.equal(elements.pnr.value, '');
  assert.equal(elements.train.value, '');
  assert.equal(elements.passenger.value, '');
  assert.equal(elements.signName.value, 'Signer');
  assert.equal(elements.trainHint.textContent, '');
  assert.equal(chips.length, 0);
  assert.ok(rows.every(row => !row.classList.contains('good') && !row.classList.contains('bad')));
});

test('language reload restores the original source values, edits and waiting status', () => {
  const values = { pnr: '2101234567', train: '12046', passenger: 'Sample' };
  const first = page({ values });
  vm.runInContext("applyApi({ passengers: [{ number: 1, bookingStatus: 'WL/12', currentStatus: 'WL/4' }], newPnrs: [] })", first.context);
  first.elements.train.value = '12951';
  const metadata = JSON.parse(JSON.stringify(first.window.captureRailTicketMetadata()));
  const restored = page({ values: { ...values, train: '12951' }, metadata, step: 'journey' });
  assert.equal(restored.document.body.dataset.step, 'journey');
  assert.ok(restored.chips.some(chip => chip.textContent === 'From PNR'));
  assert.ok(restored.chips.some(chip => chip.textContent === 'Edited'));
  assert.ok(restored.created.some(el => el.tag === 'table'));
  assert.ok(restored.created.some(el => el.textContent === 'WL/4'));
  assert.equal(restored.window.railRestoredTicketMetadata, undefined);
});

test('a draft cannot restore ticket metadata onto another PNR', () => {
  const metadata = {
    fetched: { pnr: '2101234567', train: '12046' },
    ticket: { pnr: '2101234567', passengers: [{ currentStatus: 'WL/4' }] },
  };
  const restored = page({ values: { pnr: '2101234568', train: '12046' }, metadata });
  assert.equal(restored.chips.length, 0);
  assert.ok(!restored.created.some(el => el.tag === 'table'));
  assert.equal(restored.window.captureRailTicketMetadata(), null);
});
