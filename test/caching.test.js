process.env.USE_MOCK = 'true';
process.env.TURSO_DATABASE_URL = '';
process.env.TURSO_AUTH_TOKEN = '';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = require('../server');

async function cacheHeader(url) {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${url}`);
    return response.headers.get('cache-control');
  } finally {
    server.close();
  }
}

test('ticket details are never stored, not even the error replies', async () => {
  assert.equal(await cacheHeader('/api/pnr/2101234567'), 'no-store');
  assert.equal(await cacheHeader('/api/pnr/123'), 'no-store');
});

test('station names may be kept by the CDN, and failed train lookups may not', async () => {
  assert.equal(await cacheHeader('/api/stations?q=ndls'), 'public, max-age=0, s-maxage=86400');
  assert.equal(await cacheHeader('/api/train/1/schedule'), null);
});

test('no hover style applies on touch screens, where it would stick after a tap', () => {
  const dir = path.join(__dirname, '..', 'public');
  for (const name of fs.readdirSync(dir).filter(file => file.endsWith('.css'))) {
    const css = fs.readFileSync(path.join(dir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const open = [];
    let head = '';
    for (const char of css) {
      if (char === '{') {
        const gated = open.some(Boolean) || /hover:\s*hover/.test(head);
        if (!head.trim().startsWith('@')) assert.ok(gated || !head.includes(':hover'), `${name}: ${head.trim()}`);
        open.push(gated);
        head = '';
      } else if (char === '}') {
        open.pop();
        head = '';
      } else if (char === ';') head = '';
      else head += char;
    }
    assert.equal(open.length, 0, `${name} has unbalanced braces`);
  }
});
