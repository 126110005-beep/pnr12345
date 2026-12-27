const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'status.js'), 'utf8');
const start = source.indexOf('async function notifyStatusChange(');
const end = source.indexOf('\nasync function pollSavedPnrs', start);
assert.ok(start >= 0 && end > start, 'notifyStatusChange must be present');
const load = (navigator, Notification) => new Function('navigator', 'Notification', 'console',
  `${source.slice(start, end)}\nreturn notifyStatusChange;`)(navigator, Notification, { error() {} });

// Chrome on Android throws "Illegal constructor" for page notifications.
class AndroidNotification { constructor() { throw new TypeError('Illegal constructor'); } }

test('status alerts go through the service worker, as Android requires', async () => {
  const shown = [];
  const registration = { active: {}, showNotification: async (title, options) => { shown.push([title, options]); } };
  const notify = load({ serviceWorker: { getRegistration: async () => registration } }, AndroidNotification);
  await notify('2101234567', 'CNF/B1/20');
  assert.equal(shown.length, 1);
  assert.match(shown[0][0], /2101234567/);
  assert.equal(shown[0][1].body, 'CNF/B1/20');
  assert.equal(shown[0][1].data.url, '/index.html?pnr=2101234567');
});

test('without a service worker the page notification is used, and a refusal never throws', async () => {
  const shown = [];
  await load({}, class { constructor(title) { shown.push(title); } })('2101234567', 'RAC/2');
  assert.equal(shown.length, 1);
  await assert.doesNotReject(load({}, AndroidNotification)('2101234567', 'RAC/2'));
});

test('tapping an alert focuses the open PNR page or opens it', async () => {
  const worker = fs.readFileSync(path.join(__dirname, '..', 'service-worker.template.js'), 'utf8');
  const handlers = {};
  const opened = [];
  let windows = [];
  const self = {
    addEventListener: (type, handler) => { handlers[type] = handler; },
    location: { origin: 'https://app.example' },
    clients: { matchAll: async () => windows, openWindow: async url => { opened.push(url); } },
  };
  new Function('self', 'caches', worker)(self, {});
  const click = async () => {
    let work;
    handlers.notificationclick({
      notification: { close() {}, data: { url: '/index.html?pnr=2101234567' } },
      waitUntil: promise => { work = promise; },
    });
    await work;
  };
  await click();
  assert.deepEqual(opened, ['https://app.example/index.html?pnr=2101234567']);
  let focused = 0;
  windows = [{ url: 'https://app.example/index.html?pnr=2101234567', focus: async () => { focused += 1; } }];
  await click();
  assert.equal(focused, 1);
  assert.equal(opened.length, 1);
});
