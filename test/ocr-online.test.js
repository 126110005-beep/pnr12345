const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

test('old OCR clients cannot use the server to upload pictures to a provider', async t => {
  const server = app.listen(0);
  t.after(() => server.close());
  await new Promise(resolve => server.once('listening', resolve));
  const request = global.fetch;
  const upstream = t.mock.method(global, 'fetch', async () => new Response('{}'));
  const response = await request(`http://127.0.0.1:${server.address().port}/api/ocr`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image: 'data:image/jpeg;base64,eA==' }),
  });
  assert.equal(response.status, 404);
  assert.equal(upstream.mock.callCount(), 0);
});
