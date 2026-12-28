const test = require('node:test');
const assert = require('node:assert/strict');
const { extractPnrs, pickPnr } = require('../public/pnr-extract.js');

test('a PNR printed as 3 and 7 digits is found without its label', () => {
  assert.equal(pickPnr(extractPnrs('210-1234567 12046 29-12-2026 843')), '2101234567');
});

test('other hyphenated numbers are not taken for a PNR', () => {
  assert.deepEqual(extractPnrs('call 080-1234567, ref 9210-1234567, id 210-1234567-8'), []);
});

test('on a printed counter ticket, a bare phone number is not taken for the PNR', () => {
  const ticket = 'JOURNEY CM RESERVATION TICKET\n12046 29-12-2026\nRBCPL (1142345678) GSM-119';
  assert.deepEqual(extractPnrs(ticket), []);
  assert.equal(pickPnr(extractPnrs(ticket + '\n210-1234567')), '2101234567');
});

test('a booking fits a document by two of its train, date and place', () => {
  const { matchesBooking } = require('../public/pnr-extract.js');
  const booking = { trainNumber: '12046', trainName: 'CDG SHATABDI EXP', journeyDate: '29-12-2026', from: 'CDG', to: 'NDLS', fromName: 'CHANDIGARH', toName: 'NEW DELHI' };
  assert.equal(matchesBooking('By Train No 12046', booking), false);
  assert.equal(matchesBooking('By Train No 12046 Journey 29.12.26', booking), true);
  assert.equal(matchesBooking('Train 12046 DOJ 29-Dec-2026', booking), true);
  assert.equal(matchesBooking('Train 12046 From CDG', booking), true);
  assert.equal(matchesBooking('Journey Date 29/12/26 From CDG', booking), true);
  assert.equal(matchesBooking('29 - 12 - 2026 Chandigarh', booking), true);
  assert.equal(matchesBooking('BRD CHANDIGARH SCH DEP 29-12 18:43(TUE)', booking), true);
  assert.equal(matchesBooking('BRD CHANDIGARH SCH DEP 28-12 18:43(MON)', booking), false);
  assert.equal(matchesBooking('Journey Date 29/12/26', booking), false);
  assert.equal(matchesBooking('From CDG to NDLS', booking), false);
  assert.equal(matchesBooking('ticket 912046 of 28-12-2026 CDG', booking), false);
});

test('a PNR written one digit per box is put together', () => {
  const { boxedNumbers } = require('../public/pnr-extract.js');
  assert.deepEqual(boxedNumbers('PNR no.\n210 1234567\n9876543210'), ['2101234567']);
  assert.deepEqual(boxedNumbers('PNR no. - 2 1 0 | 1 2 3 | 4 5 6 7'), ['2101234567']);
  assert.deepEqual(boxedNumbers('PNR no.\n2\n1\n0\n1\n2\n3\n4\n5\n6\n7\nName'), ['2101234567']);
  assert.deepEqual(boxedNumbers('Mo 98765 43210'), []);
  assert.deepEqual(boxedNumbers('12046\n29.12.26\n3 AC\n0 0 40'), []);
  assert.deepEqual(extractPnrs('210 1234567'), [], 'plain messages are not read this loosely');
});

test('a PNR label read as "P.R. NO." still marks the number', () => {
  assert.equal(pickPnr(extractPnrs('Mobile 9876543210\nP.R. NO.2101234567')), '2101234567');
  assert.equal(pickPnr(extractPnrs('Mobile 9876543210\nP.N.R. No. 2101234567')), '2101234567');
});
