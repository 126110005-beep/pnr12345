// Position maths for the live platform guide: where a coach should stop along a mapped platform,
// and how far the phone is from there. No DOM use, so the tests share it.
//
// A platform is treated as a straight line. The train is taken to stop centred on it, because the
// railway does not publish stopping points; `slack` says how far out that can be.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./journey-rules'));
  else root.PlatformMap = factory(root.JourneyRules);
})(typeof self !== 'undefined' ? self : this, function (JourneyRules) {
  const COACH_M = 24; // LHB coach with its couplings
  const HERE_M = 15; // near enough to say "wait here": within about one coach
  const code = value => String(value || '').trim().toUpperCase();

  // Metres east and north of `origin`. Points are [latitude, longitude].
  function offset(origin, point) {
    return [
      (point[1] - origin[1]) * Math.cos(origin[0] * Math.PI / 180) * 111320,
      (point[0] - origin[0]) * 110574,
    ];
  }

  // The stations on each side of a stop, nearest first, including those passed without stopping.
  function neighbours(stops, station) {
    const here = (stops || []).findIndex(stop => code(stop.SC) === code(station));
    if (here < 0) return { prev: [], next: [] };
    const passed = stop => ((stop && stop.WTTSTNS) || []).map(item => code(item.SC));
    const before = stops[here - 1];
    const after = stops[here + 1];
    return {
      prev: before ? [...passed(before).reverse(), code(before.SC)].slice(0, 12) : [],
      next: after ? [...passed(stops[here]), code(after.SC)].slice(0, 12) : [],
    };
  }

  // A map entry is [numbers, lat, lon, lat, lon]; an island platform has numbers such as "2;3".
  function findPlatform(platforms, number) {
    const wanted = code(number);
    const entry = (platforms || []).find(item => wanted && item[0].split(';').includes(wanted));
    return entry ? { ends: [[entry[1], entry[2]], [entry[3], entry[4]]] } : null;
  }

  // Which way the train travels as it comes in, from the stations around it, or null.
  function heading({ at, prev, next, reverses }) {
    const from = prev || at;
    const to = reverses || !next ? at : next; // a train that reverses here comes in facing away
    return from && to && from !== to ? offset(from, to) : null;
  }

  // Which end the front of the train points to, from the stations before and after this one.
  // null when the line leaves too squarely to the platform to be sure.
  function layout(platform, { at, prev, next, reverses, vehicles }) {
    if (!platform || !vehicles) return null;
    const travel = heading({ at, prev, next, reverses });
    if (!travel) return null;
    const [a, b] = platform.ends;
    const line = offset(a, b);
    const length = Math.hypot(...line);
    const cosine = (travel[0] * line[0] + travel[1] * line[1]) / (Math.hypot(...travel) * length || 1);
    if (!(Math.abs(cosine) > 0.35)) return null;
    const train = vehicles * COACH_M;
    return {
      front: cosine > 0 ? b : a,
      back: cosine > 0 ? a : b,
      length,
      train,
      slack: Math.round(Math.abs(length - train) / 2),
    };
  }

  // Metres from the platform's front end to the middle of a coach.
  function coachAt(plan, order, coach) {
    const place = JourneyRules.fromFront(order);
    const index = place ? place.indexOf(code(coach)) : -1;
    return index < 0 ? null : (plan.length - plan.train) / 2 + (index + 0.5) * COACH_M;
  }

  // Where a phone is: `along` from the front end, and `away` from the platform itself.
  function locate(plan, point) {
    const line = offset(plan.front, plan.back);
    const here = offset(plan.front, point);
    const along = (here[0] * line[0] + here[1] * line[1]) / plan.length;
    const aside = Math.abs(here[0] * line[1] - here[1] * line[0]) / plan.length;
    const past = Math.max(0, -along, along - plan.length);
    return { along, away: Math.hypot(aside, past) };
  }

  // ---- Without a map: measured from a coach of a parked train that the passenger stands beside ----

  // Coaches a passenger can pick out: numbered, and only one of each in the train.
  function landmarks(order) {
    const coaches = JourneyRules.fromFront(order) || [];
    return coaches.filter(name => /\d$/.test(name) && coaches.indexOf(name) === coaches.lastIndexOf(name));
  }

  // Metres from the parked train's coach `beside` to where `coach` should stop, counted towards the
  // back of the passenger's own train. The trains are lined up as in JourneyRules.alignCoach: fronts
  // together when they face the same way, centres together when they do not.
  function fromTrain(ownOrder, otherOrder, coach, beside, opposite) {
    const own = JourneyRules.fromFront(ownOrder) || [];
    const other = JourneyRules.fromFront(otherOrder) || [];
    const mine = own.indexOf(code(coach));
    const theirs = other.indexOf(code(beside));
    if (mine < 0 || theirs < 0) return null;
    const place = opposite ? own.length - 1 - mine + (other.length - own.length) / 2 : mine;
    return {
      target: (opposite ? theirs - place : place - theirs) * COACH_M,
      slack: Math.abs(own.length - other.length) * COACH_M,
    };
  }

  // Where a phone is, counted from `start` towards the back of a train heading along `travel`.
  // `travel` is only roughly the line of the platform, so it decides which way someone has gone and
  // the distance covered is taken as it is.
  function locateFrom(start, travel, point) {
    const moved = offset(start, point);
    const distance = Math.hypot(...moved);
    const backwards = -(moved[0] * travel[0] + moved[1] * travel[1]) / Math.hypot(...travel);
    const strayed = distance > 700 || (distance > 60 && Math.abs(backwards) < 0.5 * distance);
    return { along: distance < 20 ? backwards : Math.sign(backwards) * distance, away: strayed ? distance : 0 };
  }

  // GPS readings jump about. Each is blended in by how exact it claims to be, while allowing for
  // the walking done since the last one.
  function smooth(previous, reading) {
    const noise = Math.max(3, reading.accuracy) ** 2;
    if (!previous) return { ...reading, variance: noise };
    const seconds = Math.max(0, (reading.time - previous.time) / 1000);
    if (seconds > 20) return { ...reading, variance: noise };
    const expected = previous.variance + (3 * seconds) ** 2;
    const share = expected / (expected + noise);
    return {
      point: previous.point.map((value, axis) => value + share * (reading.point[axis] - value)),
      accuracy: reading.accuracy,
      time: reading.time,
      variance: (1 - share) * expected,
    };
  }

  // With "Approximate" chosen in the permission box the phone gives only its neighbourhood, and
  // moving into the open does not help.
  const isRough = accuracy => accuracy >= 1000;

  // The walk is measured from the reading at the tap. A phone starts at 15 m or so and gets to a few
  // metres within seconds, so wait for that, but not for ever. `waited` is the time since the
  // signal became usable.
  const SETTLE_MS = 15000;
  const isUsable = accuracy => accuracy <= 35;
  const isSettled = (accuracy, waited) => isUsable(accuracy) && (accuracy <= 10 || waited >= SETTLE_MS);

  // What to tell someone at `here` whose coach stops at `target`. `waiting` is what was said last,
  // so standing still near the edge does not flip between the two answers.
  function advise(plan, target, here, accuracy, waiting) {
    if (isRough(accuracy)) return { state: 'rough' };
    if (accuracy > 60) return { state: 'weak' };
    if (here.away > 400) return { state: 'far', metres: Math.round(here.away) };
    if (here.away > 30 + accuracy) return { state: 'off', metres: Math.round(here.away) };
    const walk = target - here.along;
    if (Math.abs(walk) <= (waiting ? HERE_M + 10 : HERE_M)) return { state: 'here' };
    const step = Math.abs(walk) < 50 ? 5 : 10;
    return { state: 'walk', metres: Math.round(Math.abs(walk) / step) * step, end: walk < 0 ? 'front' : 'back' };
  }

  // How to name each end of the platform to someone standing on it.
  function endNames(route, station) {
    const front = JourneyRules.frontEnd(route, station);
    const here = (route || []).findIndex(stop => code(stop.StationCode) === code(station));
    if (!front) return null;
    const name = stop => String(stop.StationName || stop.StationCode || '').trim();
    const back = route[here - 1] ? { towards: name(route[here - 1]) } : { awayFrom: name(route[here + 1]) };
    return { front, back };
  }

  return { COACH_M, neighbours, heading, findPlatform, layout, coachAt, locate, landmarks, fromTrain, locateFrom, isRough, isUsable, isSettled, SETTLE_MS, smooth, advise, endNames };
});
