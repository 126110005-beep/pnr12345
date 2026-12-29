const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const waitingRows = new Function(`${read('requisition-steps.js').match(/function waitingRows[\s\S]*?\r?\n  }/)[0]}; return waitingRows;`)();

test('the preview lists each passenger status and marks the waitlisted ones', () => {
  const rows = waitingRows([
    { number: 1, bookingStatus: 'WL/12', currentStatus: 'CNF/C3/41' },
    { bookingStatus: 'GNWL/14', currentStatus: 'PQWL/4' },
  ]);
  assert.deepStrictEqual(rows.map(r => [r.number, r.current, r.waitlisted]), [['1', 'CNF/C3/41', false], ['2', 'PQWL/4', true]]);
  assert.deepStrictEqual(waitingRows(undefined), []);
});

test('ticket status stays out of the printed form and its image', () => {
  assert.doesNotMatch(read('requisition.js'), /waitingRows|waiting-status|Waiting status/);
});

test('the preview says which PNR a moved passenger is on', () => {
  const rows = waitingRows([{ currentStatus: 'WL/36' }, { currentStatus: 'RELD/0' }], ['2345678901']);
  assert.deepStrictEqual(rows.map(r => r.current), ['WL/36', 'RELD/0 → PNR 2345678901']);
});
