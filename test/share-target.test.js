const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { extractPnrs, pickPnr } = require('../public/pnr-extract');
const app = require('../server');

const pnrs = text => extractPnrs(text).map(c => c.pnr);

test('extracts a labelled PNR from a WhatsApp message', () => {
  const found = extractPnrs('Hi, my ticket PNR: 4512345678 for 12046, please help');
  assert.deepEqual(found, [{ pnr: '4512345678', keyword: true }]);
  assert.equal(pickPnr(found), '4512345678');
});

test('handles label variants and grouped digits', () => {
  assert.deepEqual(pnrs('PNR No. 451-2345678'), ['4512345678']);
  assert.deepEqual(pnrs('pnr number 45 12345678 booked'), ['4512345678']);
  assert.deepEqual(pnrs('PNR#4512345678'), ['4512345678']);
});

test('ignores numbers that are not 10 digits and phone numbers with +91', () => {
  assert.deepEqual(pnrs('call +91 98765 43210 or 12345678901 or 123456789'), []);
  assert.deepEqual(pnrs('amount 1234567890.50'), []);
});

test('prefers the labelled PNR and refuses to guess between several', () => {
  const found = extractPnrs('9876543210 said PNR 4512345678');
  assert.equal(found[0].pnr, '4512345678');
  assert.equal(pickPnr(found), '4512345678');

  const ambiguous = extractPnrs('2101234567 and 3309876543');
  assert.equal(ambiguous.length, 2);
  assert.equal(pickPnr(ambiguous), null);
  assert.equal(pickPnr(extractPnrs('2101234567')), '2101234567');
  assert.equal(pickPnr([]), null);
});

test('finds PNRs in an exported chat transcript with invisible marks', () => {
  const chat = '[12/12/26, 9:41 pm] Ravi: \u200eTicket details\n[12/12/26, 9:42 pm] Ravi: PNR 8123456789 CNF';
  assert.deepEqual(pnrs(chat), ['8123456789']);
});

test('manifest declares a WhatsApp-compatible share target', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/manifest.webmanifest'), 'utf8'));
  const target = manifest.share_target;
  assert.equal(target.action, '/share-target');
  assert.equal(target.method, 'POST');
  assert.equal(target.enctype, 'multipart/form-data');
  const accept = target.params.files[0].accept;
  for (const type of ['text/plain', 'application/pdf', 'image/*', 'application/zip']) assert.ok(accept.includes(type), type);
});

test('service worker handles the share POST and caches the share scripts', () => {
  const sw = fs.readFileSync(path.join(__dirname, '../service-worker.template.js'), 'utf8');
  assert.match(sw, /pathname === '\/share-target'/);
  assert.match(sw, /'\/share-import\.js'/);
  assert.match(sw, /'\/pnr-extract\.js'/);
});

test('share POST without an active service worker redirects to the form', async () => {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/share-target`, { method: 'POST', redirect: 'manual' });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), '/requisition.html?share=unavailable');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
