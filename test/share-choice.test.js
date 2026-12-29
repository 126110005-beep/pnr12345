const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

// Runs the real choice screen; `meta` is what the service worker stored, or null.
async function openChoice(meta) {
  const link = href => ({ href, addEventListener(type, run) { this.click = run; } });
  const elements = { shareReceived: { textContent: '' }, shareStatus: link('index.html'), shareForm: link('requisition.html') };
  const went = [];
  let emptied = 0;
  const caches = {
    open: async () => ({ match: async () => (meta ? { json: async () => meta } : undefined) }),
    delete: async () => { emptied += 1; },
  };
  await new Function('window', 'document', 'caches', 'location', 'console', `return ${read('public/share-choice.js').replace(/^[\s\S]*?(?=\(async)/, '')}`)(
    { caches }, { getElementById: id => elements[id] }, caches, { replace: href => went.push(href) }, { error() {} });
  const choose = id => elements[id].click({ preventDefault() {} });
  return { ...elements, went, choose, emptied: () => emptied };
}

test('something shared from WhatsApp opens the choice screen first', async () => {
  const handlers = {};
  const kept = [];
  const caches = { delete: async () => {}, open: async () => ({ put: async key => { kept.push(key); } }) };
  const self = { addEventListener: (type, handler) => { handlers[type] = handler; }, location: { origin: 'https://app.example' } };
  new Function('self', 'caches', read('service-worker.template.js'))(self, caches);
  const body = new FormData();
  body.append('text', 'PNR 2101234567');
  body.append('files', new File(['x'], 'ticket.pdf', { type: 'application/pdf' }));
  let answer;
  handlers.fetch({ request: { method: 'POST', url: 'https://app.example/share-target', formData: async () => body }, respondWith: value => { answer = value; } });
  const response = await answer;
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), 'https://app.example/share.html');
  assert.deepEqual(kept, ['/__share/meta', '/__share/file/0']);
});

test('each choice opens its page with the shared content still waiting', async () => {
  const page = await openChoice({ files: [{ name: 'ticket.pdf' }] });
  assert.equal(page.shareReceived.textContent, 'ticket.pdf');
  page.choose('shareStatus');
  page.choose('shareForm');
  assert.deepEqual(page.went, ['index.html?share=1', 'requisition.html?share=1']);
  assert.equal(page.emptied(), 0);
});

test('the choice screen says what arrived, and copes when nothing did', async () => {
  assert.equal((await openChoice({ files: [{}, {}] })).shareReceived.textContent, '2 files received');
  assert.equal((await openChoice({ text: 'PNR  2101234567\nTrain 12046', files: [] })).shareReceived.textContent, 'PNR 2101234567 Train 12046');
  const empty = await openChoice(null);
  assert.match(empty.shareReceived.textContent, /Nothing was received/);
  assert.equal(empty.shareStatus.href, 'index.html'); // a plain link
});

test('the PNR page and the form both read shared content', () => {
  for (const page of ['index.html', 'requisition.html']) {
    const html = read(`public/${page}`);
    assert.match(html, /id="shareImport"/, page);
    assert.match(html, /src="share-import\.js"/, page);
    assert.match(html, /href="share\.css"/, page);
  }
});
