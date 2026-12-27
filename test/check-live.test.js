const test = require('node:test');
const assert = require('node:assert/strict');
const { checkLive } = require('../scripts/check-live');

const healthy = {
  '/index.html': [200, '<form id="pnrForm">'],
  '/health': [200, '{"status":"ok","mock":false}'],
  '/api/train/12951/live': [200, '{"data":{"STNS":[{}]}}'],
  '/api/pnr/1234567890': [404, '{"error":"This PNR was not found."}'],
};
async function run(changes = {}) {
  const waits = [];
  const answers = { ...healthy, ...changes };
  const results = await checkLive({
    site: 'https://site.test',
    wait: async ms => { waits.push(ms); },
    fetch: async url => {
      const answer = answers[url.replace('https://site.test', '')];
      const [status, body] = typeof answer === 'function' ? answer() : answer;
      return new Response(body, { status });
    },
  });
  return { failed: results.filter(result => !result.ok).map(result => result.name), waits, results };
}

test('a working site passes without retries', async () => {
  const { failed, waits } = await run();
  assert.deepEqual(failed, []);
  assert.deepEqual(waits, []);
});

test('a lasting railway outage is reported by name', async () => {
  const { failed, results } = await run({ '/api/pnr/1234567890': [502, '{"error":"busy"}'] });
  assert.deepEqual(failed, ['PNR lookup']);
  assert.match(results.find(result => !result.ok).problem, /HTTP 502/);
});

test('a short hiccup is not an outage', async () => {
  let calls = 0;
  const { failed } = await run({ '/api/train/12951/live': () => (++calls < 3 ? [502, '{}'] : healthy['/api/train/12951/live']) });
  assert.deepEqual(failed, []);
});

test('sample data, error pages and a missing API are all failures', async () => {
  assert.deepEqual((await run({ '/health': [200, '{"mock":true}'] })).failed, ['Server']);
  assert.deepEqual((await run({ '/api/train/12951/live': [200, '<html>oops</html>'] })).failed, ['Train tracking']);
  assert.deepEqual((await run({ '/api/pnr/1234567890': [404, '{"error":"API endpoint not found."}'] })).failed, ['PNR lookup']);
});
