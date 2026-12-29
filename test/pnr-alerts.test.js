const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createAlerts, validSubscription, snapshot, journeyTimes } = require('../pnr-alerts');

const PNR = '2101234567';
const HOUR = 60 * 60 * 1000;
const at = text => Date.parse(`${text}+05:30`);
const phone = (name = 'one') => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
});
const ticket = (status = 'WL/12', extra = {}) => ({
  pnr: PNR, trainNumber: '14312', from: 'ADI', to: 'AII', boarding: 'ADI', journeyDate: '30-12-2026', boardingTime: '22:21',
  chartStatus: 'Chart Not Prepared', passengers: [].concat(status).map(s => ({ currentStatus: s, quota: 'GN', name: 'SECRET NAME' })), ...extra,
});
const stops = [
  { StationCode: 'BHUJ', StationName: 'BHUJ', Day: 1, STD: '16:15' },
  { StationCode: 'ADI', StationName: 'AHMEDABAD', Day: 1, STD: '22:21' },
  { StationCode: 'AII', StationName: 'AJMER JN', Day: 2, STA: '05:30', STD: '05:40' },
];

// The real SQL runs against SQLite in memory, which is what Turso speaks.
function setUp({ time = at('2026-12-29T10:00:00'), secret = 's'.repeat(40) } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  const db = { execute: async ({ sql, args }) => {
    const statement = sqlite.prepare(sql);
    if (/^\s*SELECT/i.test(sql)) return { rows: statement.all(...args), rowsAffected: 0 };
    return { rows: [], rowsAffected: Number(statement.run(...args).changes) };
  } };
  const world = { time, live: ticket(), sent: [], lookups: 0, sendError: null };
  const alerts = createAlerts({
    secret, database: () => db, now: () => world.time, stopsOf: async () => stops,
    lookup: async () => {
      world.lookups += 1;
      if (world.live instanceof Error) throw world.live;
      return world.live;
    },
    send: async (subscription, payload) => {
      if (world.sendError) throw world.sendError;
      world.sent.push({ to: subscription.endpoint, ...JSON.parse(payload) });
    },
  });
  const rows = () => sqlite.prepare('SELECT * FROM pnr_alerts').all();
  const later = async hours => { world.time += hours * HOUR; return alerts.checkAll(); };
  return { alerts, world, rows, later };
}

test('a change is sent once, to the phone that checked the PNR', async () => {
  const { alerts, world, later } = setUp();
  await alerts.watch({ subscription: phone(), pnr: PNR, ticket: ticket() });
  await later(1);
  assert.equal(world.sent.length, 0); // nothing changed
  world.live = ticket('CNF/B1/16/SU', { passengers: [{ currentStatus: 'CNF/B1/16/SU', quota: 'HO' }] });
  await later(1);
  await later(1);
  assert.equal(world.sent.length, 1);
  assert.equal(world.sent[0].title, 'Confirmed in HO quota · 14312 · 30-12');
  assert.match(world.sent[0].body, /WL\/12 → CNF\/B1\/16\/SU/);
  assert.match(world.sent[0].body, /PNR ending 4567/);
  assert.equal(world.sent[0].url, `/index.html?pnr=${PNR}`);
});

test('the chart being prepared is an alert of its own, in Hindi when the page was', async () => {
  const { alerts, world, later } = setUp();
  await alerts.watch({ subscription: phone(), pnr: PNR, lang: 'hi', ticket: ticket(['CNF/B1/1', 'CNF/B1/2']) });
  world.live = ticket(['CNF/B1/1', 'CNF/B1/2'], { chartStatus: 'Chart Prepared' });
  await later(1);
  assert.match(world.sent[0].title, /^चार्ट बन गया/);
  assert.match(world.sent[0].body, /यात्री 2: CNF\/B1\/2/);
});

test('everything about a PNR is deleted once its journey is over, with no visit needed', async () => {
  const { alerts, world, rows, later } = setUp();
  await alerts.watch({ subscription: phone(), pnr: PNR, ticket: ticket() });
  world.time = at('2026-12-31T08:29:00'); // due at 05:30, kept three hours in case it is late
  await alerts.checkAll();
  assert.equal(rows().length, 1);
  assert.equal(world.lookups, 0); // it left long ago, so the railway is not asked any more
  world.time = at('2026-12-31T08:31:00');
  const counts = await alerts.checkAll();
  assert.equal(counts.deleted, 1);
  assert.equal(rows().length, 0);
  assert.equal((await alerts.watch({ subscription: phone(), pnr: PNR, ticket: ticket() })).watching, false);
  assert.equal(rows().length, 0);
  await later(1);
});

test('without a timetable the end is four days after the date of travel starts', () => {
  assert.equal(journeyTimes(ticket(), []).endsAt, at('2027-01-03T00:00:00'));
  assert.equal(journeyTimes(ticket('WL/1', { journeyDate: '' }), stops), null);
});

test('the database never holds a readable PNR, push address or name', async () => {
  const { alerts, rows } = setUp();
  await alerts.watch({ subscription: phone('private-address'), pnr: PNR, ticket: ticket() });
  const stored = JSON.stringify(rows());
  for (const secret of [PNR, 'private-address', 'fcm.googleapis', 'SECRET NAME', 'WL/12']) assert.equal(stored.includes(secret), false, secret);
  assert.equal(JSON.stringify(snapshot(ticket())).includes('SECRET NAME'), false);
});

test('one lookup serves every phone watching the same PNR', async () => {
  const { alerts, world, later } = setUp();
  await alerts.watch({ subscription: phone('one'), pnr: PNR, ticket: ticket() });
  await alerts.watch({ subscription: phone('two'), pnr: PNR, ticket: ticket() });
  world.live = ticket('RAC/3');
  await later(1);
  assert.equal(world.lookups, 1);
  assert.deepEqual(world.sent.map(s => s.to.slice(-3)).sort(), ['one', 'two']);
});

test('two runs at the same moment send one alert', async () => {
  const { alerts, world } = setUp();
  await alerts.watch({ subscription: phone(), pnr: PNR, ticket: ticket() });
  world.live = ticket('RAC/3');
  world.time += HOUR;
  await Promise.all([alerts.checkAll(), alerts.checkAll()]);
  assert.equal(world.sent.length, 1);
});

test('an alert that could not be sent is tried again, and a phone that left is forgotten', async () => {
  const { alerts, world, rows, later } = setUp();
  const realError = console.error;
  console.error = () => {};
  try {
    await alerts.watch({ subscription: phone(), pnr: PNR, ticket: ticket() });
    world.live = ticket('RAC/3');
    world.sendError = Object.assign(new Error('busy'), { statusCode: 503 });
    await later(1);
    world.sendError = null;
    await later(1);
    assert.equal(world.sent.length, 1);
    world.live = ticket('RAC/1');
    world.sendError = Object.assign(new Error('gone'), { statusCode: 410 });
    await later(1);
    assert.equal(rows().length, 0);
  } finally { console.error = realError; }
});

test('railway trouble and half-empty answers never cause an alert', async () => {
  const { alerts, world, rows, later } = setUp();
  await alerts.watch({ subscription: phone(), pnr: PNR, ticket: ticket() });
  world.live = Object.assign(new Error('down'), { statusCode: 503 });
  await later(1);
  world.live = ticket('');
  await later(1);
  world.live = ticket();
  await later(1);
  assert.equal(world.sent.length, 0);
  assert.equal(rows().length, 1);
});

test('a PNR added without a known status starts quietly, and a made-up one is dropped', async () => {
  const { alerts, world, rows, later } = setUp();
  await alerts.watch({ subscription: phone(), pnr: PNR });
  await alerts.checkAll();
  assert.equal(world.sent.length, 0);
  world.live = ticket('RAC/3');
  await later(1);
  assert.equal(world.sent.length, 1);
  await alerts.watch({ subscription: phone(), pnr: '1111111111' });
  world.live = Object.assign(new Error('none'), { statusCode: 404 });
  await later(1);
  assert.equal(rows().length, 1); // the real one is kept through one bad answer
});

test('what the visitor has just seen is not announced again', async () => {
  const { alerts, world, later } = setUp();
  await alerts.watch({ subscription: phone(), pnr: PNR, ticket: ticket() });
  world.live = ticket('RAC/3');
  await alerts.watch({ subscription: phone(), pnr: PNR, ticket: ticket('RAC/3') });
  await later(1);
  assert.equal(world.sent.length, 0);
});

test('removing a PNR or turning alerts off deletes it from the server', async () => {
  const { alerts, rows } = setUp();
  for (const pnr of [PNR, '2101234568', '2101234569']) await alerts.watch({ subscription: phone(), pnr, ticket: ticket() });
  await alerts.unwatch(phone().endpoint, PNR);
  assert.equal(rows().length, 2);
  await alerts.forgetPhone(phone('someone-else').endpoint);
  assert.equal(rows().length, 2);
  await alerts.forgetPhone(phone().endpoint);
  assert.equal(rows().length, 0);
});

test('one phone cannot fill the list', async () => {
  const { alerts, rows } = setUp();
  for (let i = 0; i < 31; i += 1) await alerts.watch({ subscription: phone(), pnr: String(2100000000 + i), ticket: ticket() });
  assert.equal(rows().length, 30);
});

test('only real push services are accepted as an address', () => {
  assert.equal(validSubscription(phone()), true);
  assert.equal(validSubscription({ ...phone(), endpoint: 'https://web.push.apple.com/abc' }), true);
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.example/x',
    'https://evilpush.apple.com/x', 'https://fcm.googleapis.com:8443/x', 'nonsense', null]) {
    assert.equal(validSubscription({ ...phone(), endpoint }), false, String(endpoint));
  }
  assert.equal(validSubscription({ endpoint: phone().endpoint }), false);
});

test('a real encrypted message can be made with the keys from the secret', () => {
  const webPush = require('web-push');
  const crypto = require('node:crypto');
  const browser = crypto.createECDH('prime256v1');
  const keys = { p256dh: browser.generateKeys('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
  const { alerts } = setUp();
  assert.match(alerts.publicKey, /^B[\w-]{86}$/);
  assert.equal(validSubscription({ endpoint: phone().endpoint, keys }), true);
  assert.equal(setUp({ secret: 'short' }).alerts.ready(), false);
  assert.ok(webPush.generateRequestDetails({ endpoint: phone().endpoint, keys }, 'hello', { TTL: 60, topic: 'a'.repeat(32) }).body.length > 0);
});

test('moving a passenger to a new PNR is the headline of the alert', async () => {
  const { alerts, world, later } = setUp();
  await alerts.watch({ subscription: phone(), pnr: PNR, ticket: ticket(['WL/36', 'WL/37']) });
  world.live = ticket(['WL/36', 'RELD/0'], { newPnrs: ['2345678901'] });
  await later(1);
  assert.match(world.sent[0].title, /^Moved to a new PNR/);
  assert.match(world.sent[0].body, /Passenger 2: WL\/37 → RELD\/0/);
  assert.match(world.sent[0].body, /New PNR ending 8901/);
  world.live = ticket(['CNF/B1/4', 'RELD/0'], { newPnrs: ['2345678901'] });
  await later(1);
  assert.match(world.sent[1].title, /^Confirmed ·/); // later news about the other passenger
});
