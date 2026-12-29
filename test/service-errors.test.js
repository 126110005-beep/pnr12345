// Own process: the service address is read when the module loads.
process.env.TURSO_DATABASE_URL = '';
process.env.TURSO_AUTH_TOKEN = '';
process.env.NTES_SERVICE_URL = 'http://service.test';
delete process.env.VERCEL;
process.env.USE_MOCK = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const rail = require('../rail-enquiries');
const app = require('../server');

async function failure(answer) {
  const original = { fetch: globalThis.fetch, error: console.error };
  const logged = [];
  globalThis.fetch = answer;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    await rail.trainSchedule('12951');
  } catch (error) {
    return { message: error.message, status: error.statusCode, logged: logged.join('\n') };
  } finally {
    globalThis.fetch = original.fetch;
    console.error = original.error;
  }
  throw new Error('the lookup should have failed');
}
const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });

test('when the train service is down, visitors never see setup instructions', async () => {
  const result = await failure(async () => { throw new TypeError('connect ECONNREFUSED'); });
  assert.equal(result.status, 503);
  assert.match(result.message, /not available right now/);
  assert.doesNotMatch(result.message, /python|NTES_|http/i);
  assert.match(result.logged, /ECONNREFUSED/); // still in the log for the developer
});

test('internal service problems are logged, not shown', async () => {
  const result = await failure(reply(401, { error: 'NTES service authorization required.' }));
  assert.equal(result.status, 502);
  assert.doesNotMatch(result.message, /authorization/i);
  assert.match(result.logged, /HTTP 401/);
});

test('messages written for visitors are passed on', async () => {
  assert.deepEqual(
    await failure(reply(404, { error: 'No train with the number 99999 was found.' })).then(r => [r.status, r.message]),
    [404, 'No train with the number 99999 was found.']);
  assert.equal((await failure(reply(503, { error: 'Many PNRs are being checked right now.' }))).status, 503);
});

test('a PNR or train that is not found is not logged as an error', async () => {
  const original = { fetch: globalThis.fetch, error: console.error };
  const errors = [];
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const get = path => original.fetch(`http://127.0.0.1:${server.address().port}${path}`);
  let answer = reply(404, { error: 'Not found.' });
  globalThis.fetch = (...args) => answer(...args);
  console.error = (...args) => errors.push(args.join(' '));
  try {
    assert.equal((await get('/api/pnr/1234567890')).status, 404);
    assert.equal((await get('/api/train/99999/schedule')).status, 404);
    assert.deepEqual(errors, []);

    answer = reply(500, {});
    assert.equal((await get('/api/pnr/1234567891')).status, 502);
    assert.equal((await get('/api/train/99998/schedule')).status, 502);
    assert.match(errors.join('\n'), /Error: [\s\S]*Rail enquiry failed:/); // real failures still are
  } finally {
    globalThis.fetch = original.fetch;
    console.error = original.error;
    server.close();
  }
});

test('the station board is cut down to platforms, times and coach order', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = reply(200, { data: { TrainsAtStation: [{
    TrainNumber: '19054', TrainName: 'MFP ST EXPRESS', Platform: '1', STA: '14:20 29-Dec', STD: '14:30 29-Dec',
    DelayArr: 'RT', DelayDep: 'RT', Cancel: 0, arrivalCoachPosition: 'ENG-S1-S2', Source: 'MFP',
    ArrFlag: '1', StartDate: '27-Dec-2026', TrainType: 'MEX',
  }] } });
  try {
    assert.deepEqual(await rail.stationBoard('BRC'), [{
      number: '19054', name: 'MFP ST EXPRESS', platform: '1', sta: '14:20 29-Dec', std: '14:30 29-Dec',
      delayArr: 'RT', delayDep: 'RT', cancelled: false, order: 'ENG-S1-S2',
      arrived: true, startDate: '27-Dec-2026', local: false,
    }]);
  } finally {
    globalThis.fetch = original;
  }
});
