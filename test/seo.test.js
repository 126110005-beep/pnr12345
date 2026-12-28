const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');

for (const [page, words] of [['index.html', /PNR Status/], ['track-train.html', /Track Train/]]) {
  test(`${page} tells search engines what it does`, () => {
    const html = read(page);
    assert.match(html.match(/<title>(.*?)<\/title>/)[1], words);
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
    assert.strictEqual(data.url, `https://pnr12345.vercel.app/${page}`);
    assert.match(html, /<section class="guide"/);
  });

  test(`${page} help text has Hindi`, () => {
    const dict = read('i18n.js');
    const guide = read(page).match(/<section class="guide"[\s\S]*?<\/section>/)[0];
    for (const [, , text] of guide.matchAll(/<(h2|h3|p)[^>]*>([^<]+)</g)) assert.ok(dict.includes(JSON.stringify(text) + ':'), text);
  });
}
