const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/requisition.js'), 'utf8');
const start = source.indexOf('let stationSearchRun');
const end = source.indexOf('const rowOf =', start);
assert.ok(start >= 0 && end > start);

function page() {
  const pending = [], messages = [];
  const lists = Object.fromEntries(['stationList', 'trainList'].map(id => [id, {
    items: [], set innerHTML(value) { this.items = []; }, appendChild(item) { this.items.push(item.value); },
  }]));
  const document = { createElement: () => ({}) };
  const fetch = url => new Promise((resolve, reject) => pending.push({ url, resolve, reject }));
  const api = new Function('$', 'document', 'navigator', 'fetch', 'say',
    source.slice(start, end) + '\nreturn { loadStations, loadTrains };')(
    id => lists[id], document, { onLine: true }, fetch, msg => messages.push(msg));
  return { ...api, lists, pending, messages };
}
const reply = data => ({ ok: true, json: async () => data });

test('older station results and errors cannot replace the latest suggestions', async () => {
  const ui = page();
  const old = ui.loadStations('CDG');
  const latest = ui.loadStations('NDLS');
  ui.pending[1].resolve(reply([{ code: 'NDLS', name: 'NEW DELHI' }]));
  await latest;
  ui.pending[0].reject(new Error('offline'));
  await old;
  assert.deepEqual(ui.lists.stationList.items, ['NDLS - NEW DELHI']);
  assert.deepEqual(ui.messages, []);
});

test('clearing a train search prevents an in-flight result from repopulating it', async () => {
  const ui = page();
  const old = ui.loadTrains('12046');
  await ui.loadTrains('');
  ui.pending[0].resolve(reply([{ number: '12046', name: 'Sample' }]));
  await old;
  assert.deepEqual(ui.lists.trainList.items, []);
});
