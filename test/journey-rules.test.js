const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../public/journey-rules');

const at = (date, time) => rules.instant(date, time);
const HOUR = 3600000;
const departure = at('10-01-2027', '17:00');
const booking = (...statuses) => ({
  trainName: 'MUMBAI RAJDHANI', travelClass: '3A', chartStatus: 'Chart Not Prepared',
  passengers: statuses.map(currentStatus => ({ currentStatus })),
});
const schedule = [
  { StationCode: 'MMCT', Day: 1, STD: '17:00' },
  { StationCode: 'BRC', Day: 1, STD: '20:30' },
  { StationCode: 'NDLS', Day: 2, STD: '' },
];

test('railway times are read as Indian time', () => {
  assert.equal(departure, Date.UTC(2027, 0, 10, 11, 30));
  assert.equal(at('31-02-2027', '17:00'), null);
  assert.equal(at('10-01-2027', ''), null);
});

test('confirmed tickets on ordinary trains lose money at 72, 24 and 8 hours', () => {
  const steps = now => rules.refundSteps(booking('CNF/B1/1'), departure, now).map(step => [step.until, step.charge]);
  assert.deepEqual(steps(departure - 100 * HOUR), [
    [departure - 72 * HOUR, 'flat'], [departure - 24 * HOUR, 25], [departure - 8 * HOUR, 50]]);
  // Exactly on a cut-off counts as past it, so nobody is told they have time they do not have.
  assert.deepEqual(steps(departure - 24 * HOUR), [[departure - 8 * HOUR, 50]]);
  assert.deepEqual(steps(departure - 8 * HOUR), []);
});

test('Vande Bharat Sleeper takes a quarter even long before departure', () => {
  const sleeper = { ...booking('CNF/B1/1'), trainName: 'VANDE BHARAT SL EXPRESS' };
  assert.deepEqual(rules.refundSteps(sleeper, departure, departure - 100 * HOUR).map(step => step.charge), [25, 50]);
  const chairCar = { ...booking('CNF/C1/1'), trainName: 'VANDE BHARAT EXPRESS', travelClass: 'CC' };
  assert.equal(rules.refundSteps(chairCar, departure, departure - 100 * HOUR)[0].charge, 'flat');
});

test('no refund figures are given where the rule is not certain', () => {
  const now = departure - 100 * HOUR;
  assert.equal(rules.refundSteps(booking('CNF/B1/1', 'WL/4'), departure, now), null);
  assert.equal(rules.refundSteps(booking('RAC/2'), departure, now), null);
  assert.equal(rules.refundSteps({ ...booking('CNF/B1/1'), trainName: 'AMRIT BHARAT EXPRESS' }, departure, now), null);
  const tatkal = booking('CNF/B1/1');
  tatkal.passengers[0].quota = 'TQ';
  assert.equal(rules.refundSteps(tatkal, departure, now), null);
});

test('South Central Railway quota cut-offs depend on the departure time', () => {
  const due = time => rules.quotaDeadline('10-01-2027', time);
  assert.equal(due('06:00'), at('09-01-2027', '14:00'));
  assert.equal(due('14:00'), at('09-01-2027', '14:00'));
  assert.equal(due('14:01'), at('09-01-2027', '16:00'));
  assert.equal(due('18:59'), at('09-01-2027', '16:00'));
  assert.equal(due('19:00'), at('10-01-2027', '09:00'));
});

test('dates at each station come from the timetable days', () => {
  const trip = rules.tripTimes(schedule, { from: 'BRC', boarding: 'BRC', boardingDate: '10-01-2027' });
  assert.equal(trip.originDate, '10-01-2027');
  assert.equal(trip.originTime, '17:00');
  assert.equal(trip.ticketDeparture, at('10-01-2027', '20:30'));
  const overnight = [{ StationCode: 'A', Day: 1, STD: '23:00' }, { StationCode: 'B', Day: 2, STD: '02:00' }];
  assert.equal(rules.tripTimes(overnight, { from: 'A', boarding: 'B', journeyDate: '01-01-2027' }).originDate, '31-12-2026');
  assert.equal(rules.tripTimes(schedule, { from: 'XYZ', boarding: 'XYZ', journeyDate: '10-01-2027' }), null);
});

test('only a confirmed or RAC berth has a coach', () => {
  assert.equal(rules.coachOf({ currentStatus: 'CNF/B3/41' }), 'B3');
  assert.equal(rules.coachOf({ currentStatus: 'RAC/S4/7' }), 'S4');
  assert.equal(rules.coachOf({ currentStatus: 'CNF', coach: 'A1' }), 'A1');
  assert.equal(rules.coachOf({ currentStatus: 'CNF', bookingStatus: 'CNF/S2/12' }), 'S2');
  assert.equal(rules.coachOf({ currentStatus: 'RAC/2' }), '');
  assert.equal(rules.coachOf({ currentStatus: 'WL/4', coach: 'B1' }), '');
  assert.equal(rules.coachOf({ currentStatus: 'CAN', bookingStatus: 'CNF/S2/12' }), '');
});

test('a coach is counted from the engine, whichever end of the list it is on', () => {
  assert.deepEqual(rules.coachPlace('ENG-LPR-B1-B2-B3', 'B2'), { coaches: ['ENG', 'LPR', 'B1', 'B2', 'B3'], index: 3, position: 3 });
  assert.equal(rules.coachPlace('B3-B2-B1-ENG', 'B2').position, 2);
  assert.equal(rules.coachPlace('B1-B2', 'B2').position, null);
  assert.equal(rules.coachPlace('ENG-B1', 'S1'), null);
});
