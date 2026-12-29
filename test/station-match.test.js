const test = require('node:test');
const assert = require('node:assert/strict');
const { boardingStop } = require('../public/station-match');
const { tripTimes } = require('../public/journey-rules');

const stops = [
  { StationCode: 'BHUJ', StationName: 'BHUJ', Day: 1, STD: '16:15' },
  { StationCode: 'CBCC', StationName: 'CHANDLODIYA B CABIN', Day: 1, STD: '22:21' },
  { StationCode: 'MSH', StationName: 'MAHESANA JN', Day: 1, STD: '23:16' },
];
const ticket = { from: 'CLDY', fromName: 'CHANDLODIYA', boarding: 'CLDY', boardingName: 'CHANDLODIYA', boardingTime: '22:21', journeyDate: '30-12-2026' };

test('the exact station code is used first', () => {
  assert.equal(boardingStop(stops, { ...ticket, boarding: 'msh' }).StationCode, 'MSH');
});

test('another code is accepted only when the name and the time both agree', () => {
  assert.equal(boardingStop(stops, ticket).StationCode, 'CBCC');
  assert.equal(boardingStop(stops, { ...ticket, boardingTime: '22:31' }), null);
  assert.equal(boardingStop(stops, { ...ticket, boardingTime: '' }), null);
  assert.equal(boardingStop(stops, { ...ticket, boardingName: 'SABARMATI JN' }), null);
  assert.equal(boardingStop([...stops, { ...stops[1], StationCode: 'CLDX' }], ticket), null);
  assert.equal(boardingStop(null, ticket), null);
});

test('the cards get the code the station board uses', () => {
  const trip = tripTimes(stops, ticket);
  assert.equal(trip.originDate, '30-12-2026');
  assert.equal(trip.boardingCode, 'CBCC');
});
