const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

// The opt-in fixture must work without a database or the railway service.
process.env.USE_MOCK = 'true';
process.env.TURSO_DATABASE_URL = '';
process.env.TURSO_AUTH_TOKEN = '';
const app = require('../server');

test('local mock serves clearly marked train data without an upstream service', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const get = path => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.address().port, path }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    }).on('error', reject);
  });
  assert.equal((await get('/health')).body.mock, true);
  const live = await get('/api/train/12046/live?date=2026-12-31');
  assert.equal(live.status, 200);
  assert.equal(live.body.mock, true);
  assert.equal(live.body.data.TN, '12046');
  assert.equal(live.body.data.STNS.length, 3);
  const schedule = await get('/api/train/12046/schedule');
  assert.equal(schedule.body.mock, true);
  assert.equal(schedule.body.data.stations[0].StationCode, 'CDG');
  assert.equal((await get('/api/trains?q=12046')).body[0].number, '12046');
  assert.equal((await get('/api/station/UMB/board')).body[0].number, '12046');
  assert.equal((await get('/api/train/99999/live')).status, 404);
  assert.equal((await get('/api/train/12046/live?date=2026-02-30')).status, 400);
});
