const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('../public/digits');
const model = require('../public/vendor/digits/model.json');

function row(count) {
  const width = count * 14;
  const ink = Uint8Array.from({ length: width * 20 }, (_, i) => {
    const x = i % 14;
    const y = Math.floor(i / width);
    return Number(Math.abs(x - 8 + Math.floor(y / 5)) <= 1);
  });
  return read(ink, width, 20, model);
}

test('the shipped model recognizes ten isolated slanted ones', () => {
  assert.equal(row(10), '1'.repeat(10));
});

test('the digit reader does not pad or truncate incomplete rows', () => {
  assert.equal(row(9), '');
  assert.equal(row(11), '');
  assert.equal(read(new Uint8Array(2000), 100, 20, model), '');
});
