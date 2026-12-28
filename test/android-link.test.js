const test = require('node:test');
const assert = require('node:assert');

process.env.USE_MOCK = 'true';
process.env.TURSO_DATABASE_URL = '';
process.env.TURSO_AUTH_TOKEN = '';
const app = require('../server');

test('the website names the Android app it trusts', async t => {
  const server = app.listen(0);
  t.after(() => server.close());
  const res = await fetch(`http://127.0.0.1:${server.address().port}/.well-known/assetlinks.json`);
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  const [entry] = await res.json();
  assert.strictEqual(entry.target.package_name, 'app.vercel.pnr12345.twa');
  assert.match(entry.target.sha256_cert_fingerprints[0], /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
});
