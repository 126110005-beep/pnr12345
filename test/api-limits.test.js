// Own test file so the rate-limit counters start fresh in a separate process.
// Never touch the real cache database or serve mock data from these tests.
process.env.USE_MOCK = 'false';
process.env.TURSO_DATABASE_URL = '';
process.env.TURSO_AUTH_TOKEN = '';

const test = require('node:test');
const assert = require('node:assert/strict');

const app = require('../server');
const railEnquiries = require('../rail-enquiries');

async function withServer(callback) {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

const as = ip => ({ headers: { 'x-forwarded-for': ip } });

test('train search rejects very long text instead of forwarding it upstream', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/trains?q=${'9'.repeat(500)}`, as('10.0.0.1'));
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /too long/i);
  });
});

test('short train search text returns an empty list without calling NTES', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/trains?q=12`, as('10.0.0.1'));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);
  });
});

test('concurrent lookups of one PNR share a single upstream call', async () => {
  const original = railEnquiries.pnrStatus;
  let calls = 0;
  railEnquiries.pnrStatus = async () => {
    calls += 1;
    await new Promise(resolve => setTimeout(resolve, 60));
    return { data: { TrainNo: '12046', From: 'CDG', To: 'NDLS', PassengerStatus: [] } };
  };
  try {
    await withServer(async baseUrl => {
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => fetch(`${baseUrl}/api/pnr/2101234567`, as('10.0.0.2'))));
      assert.deepEqual(responses.map(r => r.status), [200, 200, 200, 200, 200]);
      assert.equal(calls, 1);
    });
  } finally {
    railEnquiries.pnrStatus = original;
  }
});

test('a failed PNR lookup is not stuck: the next request retries upstream', async () => {
  const original = railEnquiries.pnrStatus;
  let calls = 0;
  railEnquiries.pnrStatus = async () => {
    calls += 1;
    if (calls === 1) throw new railEnquiries.RailApiError('upstream down', 503);
    return { data: { TrainNo: '12046', From: 'CDG', To: 'NDLS', PassengerStatus: [] } };
  };
  try {
    await withServer(async baseUrl => {
      const failed = await fetch(`${baseUrl}/api/pnr/3101234567`, as('10.0.0.3'));
      assert.equal(failed.status, 503);
      const retried = await fetch(`${baseUrl}/api/pnr/3101234567`, as('10.0.0.3'));
      assert.equal(retried.status, 200);
      assert.equal(calls, 2);
    });
  } finally {
    railEnquiries.pnrStatus = original;
  }
});

test('train endpoints are rate limited per IP without affecting PNR lookups', async () => {
  await withServer(async baseUrl => {
    const statuses = [];
    let retryAfter = '';
    for (let i = 0; i < 65; i += 1) {
      const response = await fetch(`${baseUrl}/api/train/abc/live?date=2026-12-28`, as('10.0.0.4'));
      statuses.push(response.status);
      if (response.status === 429) retryAfter = response.headers.get('retry-after');
    }
    assert.equal(statuses.slice(0, 60).every(status => status === 400), true);
    assert.equal(statuses.slice(60).every(status => status === 429), true);
    assert.ok(Number(retryAfter) >= 1);

    const pnr = await fetch(`${baseUrl}/api/pnr/123`, as('10.0.0.4'));
    assert.equal(pnr.status, 400, 'PNR route keeps its own separate limit');
  });
});

test('PNR lookups are rate limited after 20 requests a minute', async () => {
  const original = railEnquiries.pnrStatus;
  railEnquiries.pnrStatus = async () => ({ data: { TrainNo: '12046', PassengerStatus: [] } });
  try {
    await withServer(async baseUrl => {
      const statuses = [];
      for (let i = 0; i < 22; i += 1) {
        statuses.push((await fetch(`${baseUrl}/api/pnr/4101234567`, as('10.0.0.5'))).status);
      }
      assert.equal(statuses.slice(0, 20).every(status => status === 200), true);
      assert.deepEqual(statuses.slice(20), [429, 429]);
    });
  } finally {
    railEnquiries.pnrStatus = original;
  }
});

test('unknown API paths answer with JSON, not an HTML error page', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/does-not-exist`, as('10.0.0.6'));
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type'), /json/);
  });
});

test('running status can be requested without a date to find the current run', async () => {
  const original = railEnquiries.liveTrainStatus;
  const seen = [];
  railEnquiries.liveTrainStatus = async args => { seen.push(args); return { data: { TN: '12046' } }; };
  try {
    await withServer(async baseUrl => {
      const response = await fetch(`${baseUrl}/api/train/12046/live?mode=status`, as('10.0.0.7'));
      assert.equal(response.status, 200);
      assert.deepEqual(seen, [{ trainNo: '12046', date: '' }]);
      railEnquiries.liveTrainStatus = original; // the real function validates the date
      const bad = await fetch(`${baseUrl}/api/train/12046/live?mode=status&date=2026-02-31`, as('10.0.0.7'));
      assert.equal(bad.status, 400);
    });
  } finally {
    railEnquiries.liveTrainStatus = original;
  }
});

test('the old Live train address redirects to Track train and keeps the train number', async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/train-enquiries.html?train=12046`, { redirect: 'manual', ...as('10.0.0.8') });
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('location'), '/track-train.html?train=12046');
    const page = await fetch(`${baseUrl}/track-train.html`, as('10.0.0.8'));
    assert.equal(page.status, 200);
  });
});
