const test = require('node:test');
const assert = require('node:assert/strict');
const map = require('../public/platform-map');
const { platformsNear, platformNumbers, positions, withoutDoubts } = require('../scripts/update-platforms');

// A 600 m platform running west to east near Vadodara, with the train going east.
const LAT = 22.31;
const metresEast = metres => 73.18 + metres / (Math.cos(LAT * Math.PI / 180) * 111320);
const at = (east, north = 0) => [LAT + north / 110574, metresEast(east)];
const platform = map.findPlatform([['1', ...at(0, 50), ...at(600, 50)], ['2;3', ...at(0), ...at(600)]], '3');
const around = { at: at(300), prev: at(-5000), next: at(5000, 800) };
const order = `ENG-${Array.from({ length: 22 }, (_, i) => `S${i + 1}`).join('-')}`; // 23 vehicles, 552 m
const plan = map.layout(platform, { ...around, vehicles: 23 });
const near = (actual, expected, by = 1) => assert.ok(Math.abs(actual - expected) <= by, `${actual} is not about ${expected}`);

test('island platforms are found by either number', () => {
  assert.deepEqual(platform.ends, [at(0), at(600)]);
  assert.equal(map.findPlatform([['1', 0, 0, 0, 1]], '11'), null);
  assert.equal(map.findPlatform([['1', 0, 0, 0, 1]], ''), null);
});

test('the front of the train is at the end it travels towards', () => {
  assert.deepEqual(plan.front, at(600));
  near(plan.length, 600);
  assert.equal(plan.slack, 24);
  assert.deepEqual(map.layout(platform, { ...around, prev: at(5000), next: at(-5000), vehicles: 23 }).front, at(0));
});

test('trains that start, end or reverse at the station are placed too', () => {
  assert.deepEqual(map.layout(platform, { ...around, prev: null, vehicles: 23 }).front, at(600));
  assert.deepEqual(map.layout(platform, { ...around, next: null, vehicles: 23 }).front, at(600));
  // Came from the west and will go back west: it stands facing east.
  assert.deepEqual(map.layout(platform, { ...around, next: at(-5000), reverses: true, vehicles: 23 }).front, at(600));
});

test('nothing is guessed when the direction is unclear', () => {
  assert.equal(map.layout(platform, { at: at(300), prev: at(300, -5000), next: at(300, 5000), vehicles: 23 }), null);
  assert.equal(map.layout(platform, { at: at(300), vehicles: 23 }), null);
  assert.equal(map.layout(null, { ...around, vehicles: 23 }), null);
});

test('a coach is placed along the platform from the front', () => {
  near(map.coachAt(plan, order, 'S1'), 24 + 36);
  near(map.coachAt(plan, order, 'S22'), 24 + 540);
  assert.equal(map.coachAt(plan, order, 'B1'), null);
});

test('someone on the platform is told how far to walk and which way', () => {
  const target = map.coachAt(plan, order, 'S1'); // 540 m east of the west end
  const say = (east, north, accuracy = 8, waiting = false) => map.advise(plan, target, map.locate(plan, at(east, north)), accuracy, waiting);
  assert.deepEqual(say(340, 5), { state: 'walk', metres: 200, end: 'front' });
  assert.deepEqual(say(580, 5), { state: 'walk', metres: 40, end: 'back' });
  assert.deepEqual(say(535, 5), { state: 'here' });
  assert.equal(say(520, 5).state, 'walk');
  assert.equal(say(520, 5, 8, true).state, 'here'); // already waiting: a small drift changes nothing
});

test('people away from the platform, or with a weak signal, are not sent anywhere', () => {
  const say = (east, north, accuracy) => map.advise(plan, 60, map.locate(plan, at(east, north)), accuracy, false);
  assert.equal(say(300, 120, 10).state, 'off');
  assert.equal(say(300, 3000, 10).state, 'far');
  assert.equal(say(300, 0, 90).state, 'weak');
  assert.equal(say(300, 60, 50).state, 'walk'); // could well be on it
});

test('a phone sharing only its neighbourhood is told apart from a weak signal', () => {
  const say = accuracy => map.advise(plan, 60, map.locate(plan, at(300)), accuracy, false).state;
  assert.equal(say(2000), 'rough');
  assert.equal(say(90), 'weak');
  assert.equal(map.isRough(2000), true);
  assert.equal(map.isRough(90), false);
});

test('a coach can be tapped once the reading is exact, or as good as it will get', () => {
  assert.equal(map.isSettled(9, 0), true);
  assert.equal(map.isSettled(14, 3000), false); // still improving, as it does in the first seconds
  assert.equal(map.isSettled(25, map.SETTLE_MS), true); // under a roof it may never get better
  assert.equal(map.isSettled(50, 60000), false);
});

test('jumpy readings are smoothed without lagging behind a walk', () => {
  let state = null;
  const errors = [9, -12, 7, -8, 11, -9, 6, -10];
  for (let second = 0; second < 40; second += 1) {
    state = map.smooth(state, { point: at(second * 1.3 + errors[second % 8]), accuracy: 10, time: second * 1000 });
  }
  near(map.locate(plan, state.point).along, 600 - 39 * 1.3, 8);
  // After a long gap the old position means nothing.
  assert.deepEqual(map.smooth(state, { point: at(0), accuracy: 10, time: 100000 }).point, at(0));
});

test('stations on each side include those passed without stopping', () => {
  const stops = [{ SC: 'ADI', WTTSTNS: [{ SC: 'ND' }, { SC: 'BJW' }] }, { SC: 'BRC', WTTSTNS: [{ SC: 'VS' }] }, { SC: 'BH' }];
  assert.deepEqual(map.neighbours(stops, 'BRC'), { prev: ['BJW', 'ND', 'ADI'], next: ['VS', 'BH'] });
  assert.deepEqual(map.neighbours(stops, 'ADI').prev, []);
  assert.deepEqual(map.neighbours(stops, 'XX'), { prev: [], next: [] });
});

test('both ends of the platform have a name', () => {
  const route = [{ StationCode: 'ADI', StationName: 'AHMEDABAD' }, { StationCode: 'BRC', StationName: 'VADODARA' }, { StationCode: 'ST', StationName: 'SURAT' }];
  assert.deepEqual(map.endNames(route, 'BRC'), { front: { towards: 'SURAT' }, back: { towards: 'AHMEDABAD' } });
  assert.deepEqual(map.endNames(route, 'ADI'), { front: { towards: 'VADODARA' }, back: { awayFrom: 'VADODARA' } });
});

test('map data is reduced to numbered platforms near the station', () => {
  let id = 100;
  const line = (tags, from, to) => {
    const nodes = [from, to].map(([lat, lon]) => ({ type: 'node', id: id += 1, lat, lon }));
    return [...nodes, { type: 'way', id: id += 1, tags: { railway: 'platform', ...tags }, nodes: nodes.map(node => node.id) }];
  };
  const found = platformsNear(at(300), [
    ...line({ ref: '2;3' }, at(0), at(300)),
    ...line({ ref: '2;3' }, at(300), at(600)), // drawn in two pieces
    ...line({}, at(0, 20), at(600, 20)), // no number
    ...line({ ref: '9' }, at(9000), at(9600)), // another station's
    ...line({ ref: '4' }, at(0, 40), at(30, 40)), // too short to be a whole platform
  ]);
  assert.deepEqual(found.map(entry => entry[0]), ['2;3']);
  near(map.layout(map.findPlatform(found, '2'), { ...around, vehicles: 23 }).length, 600, 2);
  assert.deepEqual(platformNumbers({ name: 'Platform 2 & 3' }), ['2', '3']);
  assert.deepEqual(platformNumbers({ name: 'Ticket hall 4' }), []);
});

test('station positions leave out unknown codes and impossible places', () => {
  const place = (code, coordinates) => ({ properties: { code }, geometry: coordinates && { coordinates } });
  const found = positions({ features: [place('BRC', [73.18, 22.31]), place('NOTACODE', [73, 22]), place('ADI', [0, 0]), place('ST', null)] });
  assert.deepEqual(found, { BRC: [[22.31, 73.18]] });
});

test('platforms of a next-door station, and numbers found twice, are left out', () => {
  const cleaned = withoutDoubts({
    BDTS: [at(0), ['1', ...at(-300), ...at(300)], ['2;3', ...at(700), ...at(1300)], ['4', ...at(-300, 20), ...at(300, 20)], ['4;5', ...at(-300, 40), ...at(300, 40)]],
    BA: [at(1000)],
    OLD: [at(-60)], // an older code for the same station
  });
  assert.deepEqual(cleaned.BDTS.slice(1).map(entry => entry[0]), ['1']);
  assert.deepEqual(cleaned.BA, [at(1000)]);
});

// ---- Without a map ----
const eastwards = map.heading(around);

test('only coaches that can be picked out are offered', () => {
  assert.deepEqual(map.landmarks('ENG-LPR-GEN-S1-S2-S2-B1-GEN'), ['S1', 'B1']);
  assert.deepEqual(map.landmarks('S1-S2'), []); // no engine marked, so its front is unknown
});

test('a spot is measured from a coach of the parked train', () => {
  const parked = 'ENG-GEN-D1-D2-D3-D4-D5-D6';
  const mine = 'ENG-S1-S2-S3-S4-S5-S6-S7';
  // S6 is 7th from the front; D1 is 3rd. Four coaches back.
  assert.deepEqual(map.fromTrain(mine, parked, 'S6', 'D1', false), { target: 96, slack: 0 });
  assert.deepEqual(map.fromTrain(mine, parked, 'S1', 'D3', false), { target: -72, slack: 0 });
  // Facing the other way, S6 stands where that train's 2nd vehicle is: one coach beyond D1.
  assert.deepEqual(map.fromTrain(mine, parked, 'S6', 'D1', true), { target: 24, slack: 0 });
  assert.equal(map.fromTrain(`${mine}-S8-S9`, parked, 'S6', 'D1', false).slack, 48);
  assert.equal(map.fromTrain(mine, parked, 'B1', 'D1', false), null);
  assert.equal(map.fromTrain(mine, parked, 'S1', 'X9', false), null);
});

test('it agrees with the coach the card names', () => {
  const { alignCoach } = require('../public/journey-rules');
  const parked = 'ENG-GEN-D1-D2-D3-D4-D5-D6';
  const mine = 'ENG-S1-S2-S3-S4-S5-S6-S7';
  for (const opposite of [false, true]) {
    const match = alignCoach(mine, parked, 'S4', opposite);
    assert.equal(map.fromTrain(mine, parked, 'S4', match.coach, opposite).target, match.further * map.COACH_M);
  }
});

test('walking without a map counts down to the spot, even if the platform runs at an angle', () => {
  // The train heads east, but this platform runs 40 degrees off that. The spot is 120 m to the back.
  const turn = 40 * Math.PI / 180;
  const start = at(300);
  const walked = metres => at(300 - metres * Math.cos(turn), -metres * Math.sin(turn));
  const say = (metres, target = 120) => map.advise(null, target, map.locateFrom(start, eastwards, walked(metres)), 8, false);
  assert.deepEqual(say(0), { state: 'walk', metres: 120, end: 'back' });
  assert.deepEqual(say(60), { state: 'walk', metres: 60, end: 'back' });
  assert.deepEqual(say(120), { state: 'here' });
  assert.deepEqual(say(180), { state: 'walk', metres: 60, end: 'front' });
  assert.deepEqual(say(40, -120), { state: 'walk', metres: 160, end: 'front' }); // went the wrong way
});

test('leaving the platform is noticed without a map', () => {
  assert.equal(map.advise(null, 120, map.locateFrom(at(300), eastwards, at(300, 150)), 8, false).state, 'off');
  assert.equal(map.locateFrom(at(300), eastwards, at(305, 12)).away, 0);
  assert.equal(map.heading({ at: at(300) }), null);
});
