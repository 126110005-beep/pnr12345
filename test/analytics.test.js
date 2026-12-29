const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const publicDir = path.join(__dirname, '..', 'public');

test('visit counting removes PNRs, trains and arrival links from addresses', () => {
  const added = [];
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(publicDir, 'analytics.js'), 'utf8'), {
    window,
    document: { createElement: () => ({}), head: { appendChild: element => added.push(element) } },
  });
  const [name, beforeSend] = window.vaq[0];
  assert.equal(name, 'beforeSend');
  for (const tail of ['?pnr=1234567890', '?train=12345&date=01-01-2027', '#t=12345', '?share=1#x']) {
    const sent = beforeSend({ type: 'pageview', url: `https://railjourney.app/index.html${tail}` });
    assert.equal(sent.url, 'https://railjourney.app/index.html');
  }
  assert.equal(added[0].src, '/_vercel/insights/script.js');
});

test('every page counts visits', () => {
  for (const page of fs.readdirSync(publicDir).filter(n => n.endsWith('.html') && !n.startsWith('google'))) {
    assert.match(fs.readFileSync(path.join(publicDir, page), 'utf8'), /src="analytics\.js"/, page);
  }
});
