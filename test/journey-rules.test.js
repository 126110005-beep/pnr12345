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
  // Booked as Tatkal, then given a berth from another quota.
  tatkal.passengers[0].quota = 'HO';
  assert.equal(rules.refundSteps({ ...tatkal, ticketQuota: 'TQ' }, departure, now), null);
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

const clock = at('29-12-2026', '14:00');
const train = (number, platform, sta, std, extra) => ({ number, platform, sta, std, delayArr: 'RT', delayDep: 'RT', ...extra });
const mine = train('12951', '1', '14:30 29-Dec', '14:40 29-Dec');

test('the train ahead is the last one due on the same platform before yours', () => {
  const board = [
    train('11111', '1', '13:50 29-Dec', '14:05 29-Dec'),
    train('22222', '1', '14:10 29-Dec', '14:20 29-Dec'),
    train('33333', '2', '14:20 29-Dec', '14:25 29-Dec'),
    train('44444', '1', '14:25 29-Dec', '14:28 29-Dec', { cancelled: true }),
    train('55555', '1', '14:45 29-Dec', '14:50 29-Dec'),
    mine,
  ];
  const found = rules.trainAhead(board, '12951', clock);
  assert.equal(found.state, 'ok');
  assert.equal(found.ahead.number, '22222');
  assert.equal(found.platform, '1');
});

test('delays decide which train comes first', () => {
  const late = train('22222', '1', '14:10 29-Dec', '14:20 29-Dec', { delayArr: '01:00', delayDep: '01:00' });
  assert.equal(rules.trainAhead([late, mine], '12951', clock).state, 'none');
  const earlier = train('33333', '1', '09:00 29-Dec', '09:10 29-Dec', { delayArr: '05:05', delayDep: '05:00' });
  assert.equal(rules.trainAhead([earlier, mine], '12951', clock).ahead.number, '33333');
});

test('nothing is guessed without your train, its platform or once it has arrived', () => {
  assert.equal(rules.trainAhead([], '12951', clock).state, 'not-listed');
  assert.equal(rules.trainAhead([{ ...mine, platform: '' }], '12951', clock).state, 'no-platform');
  assert.equal(rules.trainAhead([{ ...mine, arrived: true }], '12951', clock).state, 'arrived');
  // The board's times lag, so being due is not the same as being in.
  assert.equal(rules.trainAhead([mine], '12951', at('29-12-2026', '14:35')).state, 'none');
});

test('a train that is standing there is used before one still to come', () => {
  const board = [
    train('11111', '1', '13:50 29-Dec', '14:05 29-Dec', { arrived: true }),
    train('22222', '1', '14:10 29-Dec', '14:20 29-Dec'),
    mine,
  ];
  assert.equal(rules.trainAhead(board, '12951', clock).ahead.number, '11111');
});

test('board times without a year are read around new year', () => {
  assert.equal(rules.boardTime('00:10 01-Jan', 'RT', at('31-12-2026', '23:50')), at('01-01-2027', '00:10'));
  assert.equal(rules.boardTime('SRC', 'RT', clock), null);
});

test('your coach is matched to the coach standing at the same place', () => {
  const own = 'ENG-GEN-B1-B2-B3';
  assert.deepEqual(rules.alignCoach(own, 'ENG-S1-S2-S3-S4', 'B2'), { coach: 'S3', further: 0, gap: 0 });
  assert.deepEqual(rules.alignCoach(own, 'S4-S3-S2-S1-ENG', 'B2'), { coach: 'S3', further: 0, gap: 0 });
  // A repeated name such as GEN does not say where to stand, so the nearest single one is used.
  assert.deepEqual(rules.alignCoach(own, 'ENG-S1-GEN-GEN-GEN', 'B2'), { coach: 'S1', further: 2, gap: 0 });
  assert.deepEqual(rules.alignCoach(own, 'ENG-S1', 'B3'), { beyond: 'back', gap: 3 });
  assert.equal(rules.alignCoach(own, 'GEN-GEN-GEN-GEN', 'B2'), null);
  assert.equal(rules.alignCoach('C1-B2', own, 'B2'), null);
});

test('a train number is turned into the coach order at your station', () => {
  const stops = [{ SC: 'BRC', departureCoachPosition: 'ENG-S1' }, { SC: 'ST', arrivalCoachPosition: 'ENG-S2' }];
  assert.equal(rules.orderAt(stops, 'brc'), 'ENG-S1');
  assert.equal(rules.orderAt(stops, 'ST'), 'ENG-S2');
  assert.equal(rules.orderAt(stops, 'NDLS'), '');
  assert.equal(rules.orderAt(undefined, 'ST'), '');
});

const route = (...codes) => codes.map(StationCode => ({ StationCode }));

test('the direction of another train comes from the stations both pass', () => {
  const own = route('ST', 'BH', 'BRC', 'ANND', 'ADI');
  assert.equal(rules.sameDirection(own, route('MMCT', 'ST', 'BRC', 'RTM'), 'BRC'), true);
  assert.equal(rules.sameDirection(own, route('ADI', 'BRC', 'ST'), 'BRC'), false);
  assert.equal(rules.sameDirection(own, route('BRC', 'ST'), 'BRC'), false); // starts here, goes back
  assert.equal(rules.sameDirection(own, route('DHD', 'BRC'), 'BRC'), null);
  assert.equal(rules.sameDirection(own, undefined, 'BRC'), null);
});

test('a train facing the other way is matched from its far end', () => {
  const own = 'ENG-B1-B2-B3-B4';
  const other = 'ENG-S1-S2-S3-S4';
  assert.deepEqual(rules.alignCoach(own, other, 'B1', true), { coach: 'S3', further: 0, gap: 0 });
  assert.deepEqual(rules.alignCoach(own, other, 'B1', false), { coach: 'S1', further: 0, gap: 0 });
  assert.deepEqual(rules.alignCoach(own, 'ENG-S1', 'B4', true), { beyond: 'front', gap: 3 });
});

test('a coach is placed at the front, middle or back of its train', () => {
  const order = 'ENG-A1-B1-B2-B3-B4-S1';
  assert.equal(rules.trainPart(order, 'A1'), 'front');
  assert.equal(rules.trainPart(order, 'B2'), 'middle');
  assert.equal(rules.trainPart(order, 'S1'), 'back');
  assert.equal(rules.trainPart('GEN-B1', 'B1'), '');
});

test('Vande Bharat lists run from the front, without an engine', () => {
  const set = 'C1-C2-E1-C3-C4-C5';
  assert.equal(rules.trainPart(set, 'C1'), 'front');
  assert.equal(rules.coachPlace(set, 'E1').position, 3);
  assert.deepEqual(rules.alignCoach('ENG-B1-B2-B3-B4-B5', set, 'B1'), { coach: 'C2', further: 0, gap: 0 });
});

test('a train that reverses at the station is judged by the side it came from', () => {
  const own = route('ST', 'BRC', 'ADI');
  const reversing = [{ StationCode: 'ST' }, { StationCode: 'BRC', Reversal: 1 }, { StationCode: 'ANND' }];
  assert.equal(rules.sameDirection(own, reversing, 'BRC'), true);
  // Both came from the south; the shared station after the stop must not suggest otherwise.
  const backSouth = [{ StationCode: 'KIM' }, { StationCode: 'BRC', Reversal: 1 }, { StationCode: 'ST' }];
  assert.equal(rules.sameDirection(own, backSouth, 'BRC'), true);
});

test('the front of the train is named by the next stop', () => {
  const stops = [
    { StationCode: 'ST', StationName: 'SURAT' }, { StationCode: 'BRC', StationName: 'VADODARA JN' },
    { StationCode: 'ADI', StationName: 'AHMEDABAD', Reversal: 1 }, { StationCode: 'PBR', StationName: 'PORBANDAR' },
  ];
  assert.deepEqual(rules.frontEnd(stops, 'BRC'), { towards: 'AHMEDABAD' });
  assert.deepEqual(rules.frontEnd(stops, 'ADI'), { awayFrom: 'VADODARA JN' }); // reverses here
  assert.deepEqual(rules.frontEnd(stops, 'PBR'), { awayFrom: 'AHMEDABAD' }); // ends here
  assert.equal(rules.frontEnd(stops, 'NDLS'), null);
});

test('people are pointed to numbered coaches of long-distance trains only', () => {
  assert.deepEqual(rules.alignCoach('ENG-B1-B2', 'ENG-VP-S1', 'B1'), { coach: 'S1', further: -1, gap: 0 });
  const local = train('69117', '1', '14:10 29-Dec', '14:20 29-Dec', { local: true });
  assert.equal(rules.trainAhead([local, mine], '12951', clock).state, 'none');
});

test('a train counts as gone only once the railway marks it departed', () => {
  const stops = [{ SC: 'BRC', ISA: true, ISD: true }, { SC: 'ST', ISA: true, ISD: false }, { SC: 'DDR' }];
  assert.equal(rules.hasLeft(stops, 'BRC'), true);
  assert.equal(rules.hasLeft(stops, 'ST'), false); // standing there
  assert.equal(rules.hasLeft(stops, 'DDR'), false);
  assert.equal(rules.hasLeft(undefined, 'BRC'), false);
});

test('a First AC berth is told as a coupe or a cabin, and only where that is certain', () => {
  const place = (coach, berth, letter, booking = {}) => rules.firstAcCompartment(
    { travelClass: '1A', trainName: 'KUTCH EXPRESS', ...booking }, { currentStatus: `CNF/${coach}/${berth}/LB`, coach: letter });
  assert.deepEqual(place('H1', 13, 'E'), { letter: 'E', berths: 2 });
  assert.deepEqual(place('H1', 3, 'A'), { letter: 'A', berths: 4 });
  assert.deepEqual(place('H1', 24, 'H'), { letter: 'H', berths: 4 });
  assert.deepEqual(place('H1', 8, 'B'), { letter: 'B', berths: 4 }); // only the older design has this
  assert.deepEqual(place('H1', 8, 'C'), { letter: 'C', berths: 4 }); // and only the newer one this
  assert.deepEqual(place('H1', 5, 'B'), { letter: 'B', newer: 2, older: 4 });
  assert.deepEqual(place('HA1', 9, 'C'), { letter: 'C', newer: 4, older: 2 });
  assert.deepEqual(place('HB1', 10, 'C'), { letter: 'C', berths: 2 });
  assert.equal(place('H1', 13, 'D'), null); // letter and berth do not fit any known coach
  assert.equal(place('H1', 13, 'H1'), null); // no letter yet, before the chart
  assert.equal(place('HA1', 13, 'E'), null);
  assert.equal(place('H1', 13, 'E', { travelClass: '2A' }), null);
  assert.equal(place('H1', 13, 'E', { trainName: 'VANDE BHARAT SLEEPER' }), null);
  assert.equal(rules.firstAcCompartment({ travelClass: '1A' }, { currentStatus: 'PQWL/9', coach: '' }), null);
});

test('a train has left an unmarked station once it was seen at a later one', () => {
  const stops = [{ SC: 'BHUJ', ISD: true }, { SC: 'AI', ISA: false, ISD: false }, { SC: 'GIMB', ISA: true, ISD: false }, { SC: 'VG', ISA: false, ISD: false }];
  assert.equal(rules.hasLeft(stops, 'AI'), true);
  assert.equal(rules.hasLeft(stops, 'GIMB'), false);
  assert.equal(rules.hasLeft(stops, 'VG'), false);
});

test('invalid departure times cannot create a quota deadline', () => {
  for (const time of ['', '24:15', '12:60']) {
    assert.equal(at('10-01-2027', time), null);
    assert.equal(rules.quotaDeadline('10-01-2027', time), null);
  }
});
