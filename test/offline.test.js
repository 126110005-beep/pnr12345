const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const worker = fs.readFileSync(path.join(root, 'service-worker.template.js'), 'utf8');
const origin = 'https://app.example';

// Runs the real worker with a stand-in cache that is already filled, as after install.
function load({ online = false } = {}) {
  const handlers = {};
  const stored = new Map(['/index.html', '/requisition.html', '/track-train.html', '/privacy.html'].map(p => [p, p]));
  const caches = {
    match: async key => stored.get(key),
    open: async () => ({ put: async key => { stored.set(key, key); } }),
  };
  const self = { addEventListener: (type, handler) => { handlers[type] = handler; }, location: { origin } };
  const fetch = async () => {
    if (!online) throw new TypeError('offline');
    return { ok: true, clone: () => ({}) };
  };
  new Function('self', 'caches', 'fetch', 'Response', worker)(self, caches, fetch, Response);
  const open = async target => {
    let answer;
    handlers.fetch({ request: { method: 'GET', mode: 'navigate', url: origin + target }, respondWith: value => { answer = value; } });
    return answer;
  };
  return { open, stored };
}

test('offline, a link opens the page it names', async () => {
  const { open } = load();
  assert.equal(await open('/index.html?pnr=2101234567'), '/index.html');
  assert.equal(await open('/track-train.html?train=12951'), '/track-train.html');
  assert.equal(await open('/train-enquiries.html?train=12951'), '/track-train.html');
  assert.equal(await open('/requisition.html?share=1'), '/requisition.html');
  assert.equal(await open('/privacy.html'), '/privacy.html');
  assert.equal(await open('/'), '/index.html');
  assert.equal(await open('/unknown'), '/index.html');
});

test('looking up a PNR never stores it in the offline cache', async () => {
  const { open, stored } = load({ online: true });
  await open('/index.html?pnr=2101234567');
  assert.deepEqual([...stored.keys()].filter(key => String(key).includes('2101234567')), []);
});

test('search engines get a description, an address and a sitemap entry for every page', () => {
  const read = name => fs.readFileSync(path.join(root, 'public', name), 'utf8');
  const sitemap = read('sitemap.xml');
  for (const page of ['index', 'requisition', 'track-train', 'privacy']) {
    const url = `https://railjourney.app/${page}.html`;
    assert.ok(read(`${page}.html`).includes(`<link rel="canonical" href="${url}" />`), page);
    assert.ok(sitemap.includes(`<loc>${url}</loc>`), page);
    if (page !== 'privacy') assert.match(read(`${page}.html`), /<meta name="description" content="[^"]{50,160}"/, page);
  }
  assert.match(read('robots.txt'), /Sitemap: https:\/\/railjourney\.app\/sitemap\.xml/);
});

test('pages load fonts only from this site, and every preloaded font exists', () => {
  for (const page of ['index', 'requisition', 'track-train', 'privacy']) {
    const html = fs.readFileSync(path.join(root, 'public', `${page}.html`), 'utf8');
    assert.doesNotMatch(html, /fonts\.(googleapis|gstatic)\.com/, page);
    for (const [, file] of html.matchAll(/rel="preload" href="([^"]+)"/g)) {
      assert.ok(fs.existsSync(path.join(root, 'public', file)), file);
    }
  }
  const css = fs.readFileSync(path.join(root, 'public', 'fonts.css'), 'utf8');
  const files = [...css.matchAll(/url\(([^)]+)\)/g)].map(match => match[1]);
  assert.equal(files.length, 4);
  files.forEach(file => assert.ok(fs.existsSync(path.join(root, 'public', file)), file));
});

test('a cached OCR engine is reused without another download', async () => {
  const handlers = {};
  const self = { addEventListener: (name, fn) => { handlers[name] = fn; }, location: { origin } };
  const stored = new Map();
  const caches = { open: async () => ({
    match: req => stored.get(req.url),
    put: (req, value) => stored.set(req.url, value),
  }) };
  let downloads = 0;
  const fetch = async () => { downloads++; return new Response('engine'); };
  new Function('self', 'caches', 'fetch', worker)(self, caches, fetch);
  async function read() {
    const request = new Request(origin + '/vendor/tesseract/worker.min.js');
    let response;
    handlers.fetch({ request, respondWith: value => { response = value; } });
    return (await response).text();
  }
  assert.equal(await read(), 'engine');
  assert.equal(await read(), 'engine');
  assert.equal(downloads, 1);
});
