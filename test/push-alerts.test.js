process.env.TURSO_DATABASE_URL = "";
process.env.TURSO_AUTH_TOKEN = "";
process.env.ALERTS_SECRET = "";

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

// Runs the real push-alerts.js against stand-ins for the browser.
function openPhone({ permission = 'granted', answer = () => ({ watching: true }), pnrs = ['2101234567'], endpoint = 'https://push/one',
  keyResponse = () => ({ ok: true, json: async () => ({ key: 'AAAA' }) }) } = {}) {
  const storage = new Map();
  const posts = [];
  const state = { permission, endpoint, unsubscribed: 0, subscription: null };
  const listeners = {};
  const Notification = { get permission() { return state.permission; }, requestPermission: async () => state.permission };
  const pushManager = {
    getSubscription: async () => state.subscription,
    subscribe: async () => {
      const { endpoint: address } = state;
      state.subscription = { endpoint: address, options: {}, toJSON: () => ({ endpoint: address }), unsubscribe: async () => { state.unsubscribed += 1; state.subscription = null; } };
      return state.subscription;
    },
  };
  const registration = { pushManager };
  const window = { Notification, PushManager: class {}, addEventListener: (type, listener) => { listeners[type] = listener; } };
  const fetch = async (url, options) => {
    if (url.endsWith('/key')) return keyResponse();
    const body = JSON.parse(options.body);
    posts.push([url.split('/').pop(), body]);
    const reply = answer(url.split('/').pop(), body);
    return { ok: !reply.error, json: async () => reply };
  };
  const alerts = new Function('window', 'navigator', 'Notification', 'localStorage', 'document', 'fetch', 'PnrHistory', 'SavedRules', 'console',
    `${read('public/push-alerts.js')}\nreturn PushAlerts;`)(
    window, { serviceWorker: { ready: Promise.resolve(registration), getRegistration: async () => registration } }, Notification,
    { getItem: key => (storage.has(key) ? storage.get(key) : null), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    { documentElement: { lang: 'hi' } }, fetch,
    { list: () => pnrs.map(pnr => ({ pnr })) }, { today: () => 1, arrange: list => ({ upcoming: list, past: [] }) }, { error() {} });
  return { alerts, posts, state, storage, listeners };
}

test('an unavailable alert key is retried after a temporary server failure', async () => {
  let requests = 0;
  const { alerts } = openPhone({ keyResponse: () => ++requests === 1
    ? { ok: false } : { ok: true, json: async () => ({ key: 'AAAA' }) } });
  assert.equal(await alerts.available(), false);
  assert.equal(await alerts.available(), true);
  assert.equal(requests, 2);
});

test('turning alerts on watches the upcoming PNRs, and later checks are added by themselves', async () => {
  const { alerts, posts, storage } = openPhone();
  storage.set('pnr-alert-2101234567', '{}');
  assert.equal(await alerts.watch('2101234567'), null); // off: nothing is sent
  assert.equal(posts.length, 0);
  assert.equal(await alerts.available(), true);
  await alerts.turnOn();
  assert.equal(alerts.isOn(), true);
  assert.equal(storage.has('pnr-alert-2101234567'), false); // or every change would be announced twice
  await alerts.watch('2101234568');
  assert.deepEqual(posts.map(([path, body]) => [path, body.pnr, body.lang]), [['watch', '2101234567', 'hi'], ['watch', '2101234568', 'hi']]);
});

test('refusing notifications, or a failure half way, leaves alerts off', async () => {
  const refused = openPhone({ permission: 'denied' });
  await refused.alerts.available();
  await assert.rejects(refused.alerts.turnOn(), /phone settings/);
  assert.equal(refused.posts.length, 0);
  const failing = openPhone({ answer: path => (path === 'watch' ? { error: 'busy' } : { ok: true }) });
  await failing.alerts.available();
  await assert.rejects(failing.alerts.turnOn(), /busy/);
  assert.equal(failing.alerts.isOn(), false);
  assert.equal(failing.posts.at(-1)[0], 'off');
});

test('turning off, and removing a saved PNR, reach the server', async () => {
  const { alerts, posts, state, listeners } = openPhone();
  await alerts.available();
  await alerts.turnOn();
  listeners['pnr-removed']({ detail: { pnrs: ['2101234567'] } });
  await alerts.turnOff();
  assert.deepEqual(posts.slice(1), [['unwatch', { endpoint: 'https://push/one', pnr: '2101234567' }], ['off', { endpoint: 'https://push/one' }]]);
  assert.equal(alerts.isOn(), false);
  assert.equal(state.unsubscribed, 1);
});

test('when the browser changes the phone address, its PNRs move to the new one', async () => {
  const { alerts, posts, state } = openPhone({ pnrs: ['2101234567', '2101234568'] });
  await alerts.available();
  await alerts.turnOn();
  posts.length = 0;
  state.subscription = null;
  state.endpoint = 'https://push/two';
  await alerts.watch('2101234567');
  assert.deepEqual(posts.map(([path, body]) => [path, body.pnr || body.endpoint, (body.subscription || {}).endpoint]),
    [['watch', '2101234567', 'https://push/two'], ['watch', '2101234568', 'https://push/two'], ['off', 'https://push/one', undefined]]);
});

test('a push always shows a notification, even when its content cannot be read', async () => {
  const handlers = {};
  const shown = [];
  const self = {
    addEventListener: (type, handler) => { handlers[type] = handler; }, location: { origin: 'https://app.example' },
    registration: { showNotification: async (title, options) => { shown.push([title, options]); } },
  };
  new Function('self', 'caches', read('service-worker.template.js'))(self, {});
  const push = async data => { let work; handlers.push({ data, waitUntil: promise => { work = promise; } }); await work; };
  await push({ json: () => ({ title: 'Confirmed · 14312', body: 'WL/1 → CNF', tag: 'pnr-1', url: '/index.html?pnr=2101234567' }) });
  await push(null);
  assert.equal(shown[0][0], 'Confirmed · 14312');
  assert.equal(shown[0][1].data.url, '/index.html?pnr=2101234567');
  assert.equal(shown[1][0], 'PNR status changed');
});

test('without a secret and database the server says alerts are unavailable', async t => {
  const app = require('../server');
  const server = app.listen(0);
  t.after(() => server.close());
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/alerts`;
  assert.equal((await fetch(`${base}/key`)).status, 503);
  assert.equal((await fetch(`${base}/watch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 503);
  assert.equal(await app.checkAlerts(), null);
});

test('the timed check is private, and only its schedule can start it', () => {
  const config = JSON.parse(read('vercel.json'));
  assert.deepEqual(config.schedules, { 'check-alerts': { schedule: '*/15 * * * *', function: 'api/check-alerts' } });
  assert.deepEqual(config.functions['api/check-alerts.js'].experimentalTriggers, [{ type: 'schedule/v1beta' }]);
  assert.equal(typeof require('../api/check-alerts').POST, 'function');
  // With an api folder Vercel answers every /api address itself, so they are sent back to server.js.
  assert.deepEqual(config.rewrites, [{ source: '/api/(.*)', destination: '/index' }]);
});

// Vercel cannot require() modules that are ESM-only, although Node itself can. One such require
// would stop the whole site from starting.
test('the server and the timed check start where ESM packages cannot be required', async () => {
  const { execFileSync } = require('node:child_process');
  const root = path.join(__dirname, '..');
  execFileSync(process.execPath, ['--no-experimental-require-module', '-e',
    "require('./server'); require('./api/check-alerts'); import('web-push').then(push => { if (typeof push.sendNotification !== 'function') process.exit(1); });"],
  { cwd: root, stdio: 'pipe', env: { ...process.env, TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '' } });
});
