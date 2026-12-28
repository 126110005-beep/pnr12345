const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const extract = require('../public/pnr-extract.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'share-import.js'), 'utf8');

// Shares one "picture" whose reading gives `words`, and returns what ends up in the panel.
async function share(words) {
  const added = [];
  const box = { hidden: true, className: '', textContent: '', append: (...items) => added.push(...items), appendChild: item => added.push(item) };
  const element = tag => ({ tag, getContext: () => ({ fillRect() {}, drawImage() {}, translate() {}, rotate() {} }), addEventListener() {} });
  const meta = { files: [{ name: 'ticket.jpg', type: 'image/jpeg' }] };
  const cache = { match: async key => ({ json: async () => meta, blob: async () => new Blob(['x'], { type: 'image/jpeg' }), key }) };
  const window = { caches: {} };
  const document = { getElementById: () => box, createElement: element, head: { appendChild: script => script.onload() } };
  let readings = 0;
  const Tesseract = { createWorker: async () => ({ recognize: async () => { readings += 1; return { data: { text: words } }; }, terminate() {} }) };
  new Function('window', 'document', 'PnrExtract', 'caches', 'createImageBitmap', 'Tesseract', source)(
    window, document, extract,
    { open: async () => cache, delete: async () => {} },
    async () => ({ width: 100, height: 60 }), Tesseract);
  await window.ShareImport.run(async () => true);
  return { box, pictures: added.filter(item => item.tag === 'canvas'), readings };
}

test('a picture with no readable PNR is shown so it can be typed from', async () => {
  const { box, pictures } = await share('only handwriting');
  assert.match(box.textContent, /Type it from your picture below/);
  assert.equal(pictures.length, 1);
});

test('a picture whose PNR was read is not shown again', async () => {
  const { pictures } = await share('PNR 2101234567');
  assert.equal(pictures.length, 0);
});

test('every file the second reader loads is on the site', () => {
  const named = [...source.matchAll(/'(\/vendor\/paddle\/[^']*)'/g)].map(match => match[1]).filter(file => !file.endsWith('/'));
  assert.equal(named.length, 3);
  for (const file of [...named, '/vendor/paddle/js-yaml.mjs', '/vendor/paddle/ort-wasm-simd-threaded.jsep.wasm']) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', file)), file);
  }
});

test('a clearly labelled PNR needs only one reading', async () => {
  const { readings } = await share('PNR 2101234567');
  assert.equal(readings, 1);
});

test('without the second reader, the first one still tries every turn', async () => {
  const { readings } = await share('only handwriting');
  assert.equal(readings, 4);
});

test('the second reader gets a smaller picture and may use the graphics chip', () => {
  assert.match(source, /backend: 'auto'/);
  assert.match(source, /const SECOND_READER_SIDE = 1400;/);
});
