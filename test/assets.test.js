const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const pages = fs.readdirSync(publicDir).filter(name => name.endsWith('.html'));

function localReferences(html) {
  const refs = [];
  for (const match of html.matchAll(/(?:href|src)="([^"#]+)"/g)) {
    const value = match[1];
    if (/^(?:[a-z]+:|\/\/|mailto:|tel:)/i.test(value)) continue;
    refs.push(value.split('?')[0]);
  }
  return refs;
}

test('every local script, stylesheet, image and link in each page exists', () => {
  for (const page of pages) {
    const html = fs.readFileSync(path.join(publicDir, page), 'utf8');
    for (const ref of localReferences(html)) {
      assert.ok(fs.existsSync(path.join(publicDir, ref)), `${page} references missing file ${ref}`);
    }
  }
});

test('every file in the offline precache list exists', () => {
  const worker = fs.readFileSync(path.join(publicDir, '..', 'service-worker.template.js'), 'utf8');
  const list = /APP_ASSETS\s*=\s*\[([\s\S]*?)\]/.exec(worker);
  assert.ok(list, 'APP_ASSETS list must be present');
  const entries = [...list[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.ok(entries.length > 10);
  for (const entry of entries) {
    const file = entry === '/' ? 'index.html' : entry.replace(/^\//, '').split('?')[0];
    assert.ok(fs.existsSync(path.join(publicDir, file)), `service worker precaches missing file ${entry}`);
  }
});

test('pages that use shared scripts and styles load them', () => {
  for (const page of ['index.html', 'requisition.html', 'track-train.html', 'privacy.html']) {
    const html = fs.readFileSync(path.join(publicDir, page), 'utf8');
    assert.match(html, /theme\.css/, `${page} should load the theme styles`);
    assert.match(html, /theme\.js/, `${page} should load the theme script`);
    assert.match(html, /tabbar\.js/, `${page} should show the phone tab bar`);
  }
});

test('every precached file is also referenced by a page or the worker itself', () => {
  const worker = fs.readFileSync(path.join(publicDir, '..', 'service-worker.template.js'), 'utf8');
  const all = pages.map(page => fs.readFileSync(path.join(publicDir, page), 'utf8')).join('\n');
  const entries = [...(/APP_ASSETS\s*=\s*\[([\s\S]*?)\]/.exec(worker)[1]).matchAll(/'\/([^']+)'/g)].map(m => m[1]);
  const sources = fs.readdirSync(publicDir).filter(n => /\.(js|css)$/.test(n))
    .map(n => fs.readFileSync(path.join(publicDir, n), 'utf8')).join('\n');
  for (const entry of entries.filter(name => /\.(js|css)$/.test(name))) {
    assert.ok(all.includes(entry) || sources.includes(entry),
      `${entry} is precached but no page loads it`);
  }
});

test('the service worker template is not in public, where Vercel would serve it unversioned', () => {
  assert.equal(fs.existsSync(path.join(publicDir, 'service-worker.js')), false);
  const config = JSON.parse(fs.readFileSync(path.join(publicDir, '..', 'vercel.json'), 'utf8'));
  assert.equal(config.functions['server.js'].includeFiles, 'service-worker.template.js');
});

test('Vercel adds the security headers to static pages as well as API routes', () => {
  const config = JSON.parse(fs.readFileSync(path.join(publicDir, '..', 'vercel.json'), 'utf8'));
  const rule = config.headers.find(entry => entry.source === '/(.*)');
  assert.deepEqual(rule.headers.map(header => header.key).sort(),
    ['Content-Security-Policy', 'Permissions-Policy', 'Referrer-Policy', 'X-Content-Type-Options', 'X-Frame-Options']);
});

test('both servers allow location for this site only, and nothing else', () => {
  const config = JSON.parse(fs.readFileSync(path.join(publicDir, '..', 'vercel.json'), 'utf8'));
  const policy = config.headers[0].headers.find(header => header.key === 'Permissions-Policy').value;
  assert.equal(policy, 'camera=(), geolocation=(self), microphone=()');
  assert.ok(fs.readFileSync(path.join(publicDir, '..', 'server.js'), 'utf8').includes(`'${policy}'`));
});

test('the privacy page has no unfinished placeholders and exists in both languages', () => {
  const html = fs.readFileSync(path.join(publicDir, 'privacy.html'), 'utf8');
  assert.doesNotMatch(html, /REPLACE WITH|Publisher action required/i);
  assert.match(html, /class="policy" lang="en"/);
  assert.match(html, /class="policy" lang="hi"/);
  const [english, hindi] = html.split('class="policy" lang="hi"');
  assert.equal((english.match(/<h2>/g) || []).length, (hindi.match(/<h2>/g) || []).length);
  assert.equal((english.match(/<li>/g) || []).length, (hindi.match(/<li>/g) || []).length);
});

test('no page has inline scripts, styles or event handlers, which the security policy blocks', () => {
  fs.readdirSync(publicDir).filter(name => name.endsWith('.html')).forEach(name => {
    const html = fs.readFileSync(path.join(publicDir, name), 'utf8');
    assert.doesNotMatch(html, /<style|<script(?![^>]*\bsrc=)(?! type="application\/ld\+json">)|\sstyle="|\son[a-z]+="/i, name);
  });
});

test('the favourite trains label can be read in both themes', () => {
  const css = name => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', name), 'utf8');
  const light = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  const dark = /^\.fav-trains > span \{ color: (#[0-9a-f]{6})/m.exec(css('ui-polish.css'));
  const day = /data-theme="light"\] \.fav-trains > span \{ color: (#[0-9a-f]{6})/.exec(css('theme.css'));
  assert.ok(dark && contrast(dark[1], '#091426') >= 4.5, 'dark theme');
  assert.ok(day && contrast(day[1], '#f4efe3') >= 4.5, 'light theme');
});
