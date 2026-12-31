const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/track-train.js'), 'utf8');
const start = source.indexOf('  function closeSuggestions()');
const end = source.indexOf("  $('copyTrainResults').addEventListener", start);
assert.ok(start >= 0 && end > start);

function page() {
  const handlers = {};
  const attributes = {};
  const input = { value: '', setAttribute: (k, v) => { attributes[k] = v; },
    removeAttribute: k => { delete attributes[k]; },
    addEventListener: (k, fn) => { handlers[k] = fn; } };
  const box = { hidden: true, children: [], replaceChildren() { this.children = []; },
    appendChild(child) { this.children.push(child); } };
  const document = { activeElement: input, createElement: () => ({
    setAttribute() {}, append() {}, addEventListener() {}, classList: { toggle() {} },
  }) };
  const timers = new Map();
  let timer = 0;
  const requests = [];
  const fetchSuggestions = query => new Promise(resolve => requests.push({ query, resolve }));
  const form = { addEventListener: (k, fn) => { handlers['form-' + k] = fn; }, requestSubmit() {} };
  new Function('$', 'fields', 'suggestBox', 'document', 'navigator', 'setTimeout', 'clearTimeout', 'fetchTrainSuggestions',
    `let suggestItems = [], suggestActive = -1, suggestTimer, suggestSequence = 0;
    const trainNumber = text => /^\\d{5}$/.test(text) ? text : '';
    const showMessage = () => {};
    ${source.slice(start, end)}`)(id => id === 'runningForm' ? form : null, { runningTrain: input }, box,
    document, { onLine: true }, fn => { timers.set(++timer, fn); return timer; }, id => timers.delete(id), fetchSuggestions);
  const type = value => { input.value = value; handlers.input(); };
  const tick = () => { const [id, fn] = timers.entries().next().value; timers.delete(id); return fn(); };
  return { type, tick, requests, box, handlers, attributes };
}

test('clearing a train search ignores suggestions already being fetched', async () => {
  const ui = page();
  ui.type('delhi');
  const pending = ui.tick();
  ui.type('');
  ui.requests[0].resolve([{ number: '12046', name: 'Example' }]);
  await pending;
  assert.equal(ui.box.hidden, true);
  assert.equal(ui.attributes['aria-expanded'], 'false');
});

test('an old name submission cannot select a train after the input changes', async () => {
  const ui = page();
  ui.type('delhi');
  const pending = ui.handlers['form-submit']({ preventDefault() {}, stopImmediatePropagation() {} });
  ui.type('mumbai');
  ui.requests[0].resolve([{ number: '12046', name: 'Example' }]);
  await pending;
  assert.equal(ui.box.hidden, true);
});
