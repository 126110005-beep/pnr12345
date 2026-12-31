const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Runs the real check() from status.js against simple stand-ins for the page.
const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'status.js'), 'utf8');
const start = source.lastIndexOf('\n', source.indexOf('async function check(')) + 1;
const end = source.indexOf('\n// Finds a PNR inside pasted text', start);
assert.ok(end > start, 'check must be present');

function openPage(fetch) {
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) {
      elements.set(id, { hidden: id !== 'pnr', value: '', disabled: false, focus() {}, setAttribute() {}, removeAttribute() {}, scrollIntoView() {} });
    }
    return elements.get(id);
  };
  const messages = [];
  const saved = [];
  const api = new Function('$', 'fetch', 'setMsg', 'PnrHistory', 'localStorage', 'AppIcons', 'window',
    `let lastResult = null, checkRun = 0;
    const syncEmptyState = () => {}, renderStatusHistory = () => {}, showHistory = () => {};
    function show(d) { lastResult = d; $('result').hidden = false; $('resultActions').hidden = false; }
    ${source.slice(start, end)}
    return { check, shown: () => lastResult && lastResult.pnr };`)(
    $, fetch, text => { messages.push(text); }, { saveStatus: pnr => saved.push(pnr) },
    { getItem: () => null }, { setLabel() {} }, { matchMedia: () => ({ matches: true }) });
  return { ...api, $, messages, saved };
}
const reply = (body, ok = true) => ({ ok, json: async () => body });

test('an invalid submission cancels an older lookup and clears its loading state', async () => {
  let answer;
  const page = openPage(() => new Promise(resolve => { answer = resolve; }));
  const pending = page.check('1111111111');
  await page.check('123');
  assert.equal(page.$('go').disabled, false);
  assert.equal(page.$('skeleton').hidden, true);
  answer(reply({ pnr: '1111111111' }));
  await pending;
  assert.equal(page.shown(), null);
  assert.equal(page.$('result').hidden, true);
  assert.deepEqual(page.saved, []);
  assert.match(page.messages.at(-1), /exactly 10 digits/);
});

test('a slow first lookup cannot replace the result of a newer one', async () => {
  const answers = {};
  const page = openPage(url => new Promise(resolve => { answers[url.slice(-10)] = resolve; }));
  const first = page.check('1111111111');
  const second = page.check('2222222222');
  answers['2222222222'](reply({ pnr: '2222222222' }));
  await second;
  answers['1111111111'](reply({ pnr: '1111111111' }));
  await first;
  assert.equal(page.shown(), '2222222222');
  assert.equal(page.$('result').hidden, false);
  assert.deepEqual(page.saved, ['2222222222']);
});

test('an old lookup that finishes first leaves the page waiting for the newer one', async () => {
  const answers = {};
  const page = openPage(url => new Promise(resolve => { answers[url.slice(-10)] = resolve; }));
  const first = page.check('1111111111');
  const second = page.check('2222222222');
  answers['1111111111'](reply({ error: 'busy' }, false));
  await first;
  assert.equal(page.$('go').disabled, true);
  assert.equal(page.$('skeleton').hidden, false);
  assert.equal(page.messages.includes('busy'), false);
  answers['2222222222'](reply({ pnr: '2222222222' }));
  await second;
  assert.equal(page.$('go').disabled, false);
  assert.equal(page.$('skeleton').hidden, true);
});

test('a failed refresh keeps the last result on screen and says so', async () => {
  let busy = false;
  const page = openPage(async () => (busy ? reply({ error: 'The service is busy.' }, false) : reply({ pnr: '2222222222' })));
  await page.check('2222222222');
  busy = true;
  await page.check('2222222222', true);
  assert.equal(page.$('result').hidden, false);
  assert.equal(page.$('resultActions').hidden, false);
  assert.match(page.messages.at(-1), /The service is busy\..*last result/);
});

test('a failed lookup of a different PNR never leaves the old result showing', async () => {
  const page = openPage(async url => (url.includes('1111111111') ? reply({ error: 'Not found' }, false) : reply({ pnr: '2222222222' })));
  await page.check('2222222222');
  await page.check('1111111111');
  assert.equal(page.$('result').hidden, true);
  assert.equal(page.messages.at(-1), 'Not found');
});
