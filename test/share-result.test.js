const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'share-import.js'), 'utf8');

async function share(result) {
  const box = { hidden: true, className: '', textContent: '' };
  const window = {};
  new Function('window', 'document', 'PnrExtract', source)(
    window, { getElementById: () => box },
    { extractPnrs: () => [{ pnr: '2101234567' }], pickPnr: () => '2101234567' });
  await window.ShareImport.analyze('PNR 2101234567', async () => result);
  return box;
}

test('a shared PNR that could not be looked up is not reported as filled', async () => {
  const box = await share(false);
  assert.match(box.textContent, /could not be fetched/);
  assert.doesNotMatch(box.textContent, /filled/);
  assert.match(box.className, /bad/);
});

test('a shared PNR that was looked up is reported as filled', async () => {
  const box = await share(true);
  assert.match(box.textContent, /form is filled below/);
  assert.match(box.className, /ok/);
});

test('on the PNR page the message speaks of the status, not of a form', async () => {
  const box = { hidden: true, className: '', textContent: '' };
  const meta = { text: 'PNR 2101234567', files: [] };
  const caches = { open: async () => ({ match: async () => ({ json: async () => meta }) }), delete: async () => {} };
  const window = { caches };
  new Function('window', 'document', 'PnrExtract', 'caches', source)(
    window, { getElementById: () => box }, { extractPnrs: () => [{ pnr: '2101234567' }], pickPnr: () => '2101234567' }, caches);
  await window.ShareImport.run(async () => true, 'and its status is below.');
  assert.equal(box.textContent, 'PNR 2101234567 was found and its status is below.');
});
