// Railway rules behind the deadline and coach cards. No DOM use, so the tests share it.
//
// Sources, checked on 29 December 2026. Review these when a rule changes:
// - Ordinary trains, 72/24/8 hours: New India Samachar (pib.gov.in), 16-30 April 2026.
// - Vande Bharat Sleeper, 72/8 hours: gazette G.S.R. 41(E) of 16 January 2026.
// - Chart: Commercial Circular 10 of 2025 says 8 hours or the evening before; the April 2026
//   summary says 9 to 18 hours. The card shows the range that covers both.
// - Quota cut-offs: South Central Railway's published procedure. Other zones are not known.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./station-match'));
  else root.JourneyRules = factory(root.StationMatch);
})(typeof self !== 'undefined' ? self : this, function (StationMatch) {
  const HOUR = 60 * 60 * 1000;
  const IST = 5.5 * HOUR;
  const code = value => String(value || '').trim().toUpperCase();

  // Calendar day for the tracker and its quick date buttons.
  function indiaDate(offset = 0, now = Date.now()) {
    return new Date(now + IST + offset * 24 * HOUR).toISOString().slice(0, 10);
  }

  // DD-MM-YYYY and HH:MM in Indian time, whatever the phone is set to.
  function instant(date, time) {
    const d = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(date || ''));
    const t = /^(\d{1,2}):(\d{2})/.exec(String(time || ''));
    if (!d || !t || +t[1] > 23 || +t[2] > 59) return null;
    const day = new Date(Date.UTC(+d[3], +d[2] - 1, +d[1]));
    if (day.getUTCDate() !== +d[1] || day.getUTCMonth() !== +d[2] - 1) return null;
    return day.getTime() + +t[1] * HOUR + +t[2] * 60000 - IST;
  }

  function addDays(date, days) {
    const [day, month, year] = date.split('-').map(Number);
    const d = new Date(Date.UTC(year, month - 1, day + days));
    return [d.getUTCDate(), d.getUTCMonth() + 1].map(n => String(n).padStart(2, '0')).join('-') + `-${d.getUTCFullYear()}`;
  }

  // When the train leaves its first station and the ticket's first station.
  function tripTimes(stops, booking) {
    const find = value => (stops || []).find(stop => code(stop.StationCode) === code(value));
    const boarding = StationMatch.boardingStop(stops, booking);
    const from = find(booking.from) || boarding;
    const origin = (stops || [])[0];
    const boardingDate = booking.boardingDate || booking.journeyDate;
    if (!origin || !boarding || instant(boardingDate, '00:00') === null) return null;
    const originDate = addDays(boardingDate, Number(origin.Day) - Number(boarding.Day));
    const leaves = stop => instant(addDays(originDate, Number(stop.Day) - Number(origin.Day)), stop.STD);
    const trip = {
      originCode: code(origin.StationCode), originDate, originTime: origin.STD,
      boardingCode: code(boarding.StationCode), // as the timetable and station board know it
      originDeparture: leaves(origin), ticketDeparture: leaves(from), boardingDeparture: leaves(boarding),
    };
    return trip.originDeparture === null || trip.ticketDeparture === null ? null : trip;
  }

  const passengersOf = booking => (booking.passengers || [])
    .filter(p => !/\bCAN|\bMOD\b|^REL(D|EASED)?\b/.test(code(p.currentStatus))); // RELD: moved to another PNR
  const isConfirmed = p => /^(CNF|CONFIRMED)\b/.test(code(p.currentStatus));

  // The times at which cancelling gets dearer, or null where no figure should be given.
  function refundSteps(booking, departure, now) {
    const passengers = passengersOf(booking);
    if (!passengers.length || !passengers.every(isConfirmed)) return null;
    const quotas = [booking.ticketQuota, ...passengers.map(p => p.quota)];
    if (quotas.some(quota => /^(TQ|PT|TATKAL|PREMIUM TATKAL)$/.test(code(quota)))) return null;
    const name = code(booking.trainName);
    if (name.includes('AMRIT BHARAT')) return null; // only some of these follow the newer rule
    const sleeper = /VANDE BHARAT|\bVB\b/.test(name) && /^(1A|2A|3A|3E|SL)$/.test(code(booking.travelClass));
    const slabs = sleeper ? [[72, 25], [8, 50]] : [[72, 'flat'], [24, 25], [8, 50]];
    return slabs.map(([hours, charge]) => ({ until: departure - hours * HOUR, charge }))
      .filter(step => step.until > now);
  }

  // South Central Railway: the latest time to hand in an emergency quota request.
  function quotaDeadline(originDate, originTime) {
    const departure = instant(originDate, originTime);
    if (departure === null) return null;
    const minutes = (departure - instant(originDate, '00:00')) / 60000;
    if (minutes <= 14 * 60) return instant(addDays(originDate, -1), '14:00');
    if (minutes < 19 * 60) return instant(addDays(originDate, -1), '16:00');
    return instant(originDate, '09:00');
  }

  const chartWindow = departure => ({ from: departure - 18 * HOUR, to: departure - 8 * HOUR });

  // The coach of a confirmed or RAC berth, such as "B3" from "CNF/B3/41".
  function coachOf(passenger) {
    const current = code(passenger.currentStatus);
    if (!/^(CNF|CONFIRMED|RAC)\b/.test(current)) return '';
    const inStatus = text => (/^(?:CNF|RAC)\s*[/ ]\s*([A-Z]{1,3}\d{1,2})\b/.exec(code(text)) || [])[1];
    const booked = /^(CNF|CONFIRMED)$/.test(current) ? inStatus(passenger.bookingStatus) : '';
    const given = code(passenger.coach);
    return inStatus(current) || (/^[A-Z]{1,3}\d{1,2}$/.test(given) ? given : '') || booked || '';
  }

  // First AC compartments: the last berth of each, and its size. The railway sends the letter with
  // the berth once the chart is prepared. Two designs run: LHB coaches (24 berths, 10 in the
  // half coach) and older ICF ones (22 and 10). Source: the seat maps on etrain.info, checked on
  // 29 December 2026 against a charted ticket (berths 13 and 14 came with the letter E).
  const FIRST_AC = {
    H: {
      newer: { A: [4, 4], B: [6, 2], C: [10, 4], D: [12, 2], E: [14, 2], F: [18, 4], G: [20, 2], H: [24, 4] },
      older: { A: [4, 4], B: [8, 4], C: [10, 2], D: [12, 2], E: [14, 2], F: [18, 4], G: [22, 4] },
    },
    HA: { newer: { A: [4, 4], B: [6, 2], C: [10, 4] }, older: { A: [4, 4], B: [8, 4], C: [10, 2] } },
    HB: { older: { A: [4, 4], B: [8, 4], C: [10, 2] } },
  };

  // The compartment of a First AC berth: { letter, berths } or, where the two designs disagree,
  // { letter, newer, older }. Null unless the letter and the berth fit a known design.
  function firstAcCompartment(booking, passenger) {
    if (code(booking.travelClass) !== '1A' || /VANDE BHARAT|\bVB\b/.test(code(booking.trainName))) return null;
    const berth = /^CNF\/(H|HA|HB)\d{1,2}\/(\d{1,2})\b/.exec(code(passenger.currentStatus));
    const letter = code(passenger.coach);
    if (!berth || !/^[A-H]$/.test(letter)) return null;
    const sizes = {};
    for (const [design, map] of Object.entries(FIRST_AC[berth[1]])) {
      if (!map[letter]) continue;
      const [last, size] = map[letter];
      if (+berth[2] <= last && +berth[2] > last - size) sizes[design] = size;
    }
    const found = [...new Set(Object.values(sizes))];
    if (!found.length) return null;
    return found.length === 1 ? { letter, berths: found[0] } : { letter, newer: sizes.newer, older: sizes.older };
  }

  // Where a coach stands in an order such as "ENG-LPR-B1-B2", counted from the front of the train.
  // The engine itself is not counted.
  function coachPlace(order, coach) {
    const coaches = String(order || '').split('-').map(code).filter(Boolean);
    const index = coaches.indexOf(code(coach));
    if (index < 0) return null;
    const position = coaches[0] === 'ENG' ? index
      : coaches[coaches.length - 1] === 'ENG' ? coaches.length - 1 - index
        : isVandeBharat(coaches) ? index + 1 : null;
    return { coaches, index, position };
  }

  const MINUTE = 60000;
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

  // A station board time such as "14:20 29-Dec" plus a delay such as "00:24". It has no year, so
  // the year closest to now is meant.
  function boardTime(text, delay, now) {
    const match = /^(\d{1,2}:\d{2}) (\d{1,2})-([A-Za-z]{3})/.exec(String(text || ''));
    const month = match ? MONTHS.indexOf(match[3].toUpperCase()) + 1 : 0;
    if (!month) return null;
    const year = new Date(now).getUTCFullYear();
    const times = [year - 1, year, year + 1]
      .map(y => instant(`${match[2].padStart(2, '0')}-${String(month).padStart(2, '0')}-${y}`, match[1]))
      .filter(time => time !== null)
      .sort((a, b) => Math.abs(a - now) - Math.abs(b - now));
    if (!times.length) return null;
    const late = /^(\d{1,2}):(\d{2})$/.exec(String(delay || ''));
    return times[0] + (late ? (+late[1] * 60 + +late[2]) * MINUTE : 0);
  }

  // When a train on the board is expected at the platform and when it should be gone.
  function atPlatform(row, now) {
    const arrival = boardTime(row.sta, row.delayArr, now);
    const departure = boardTime(row.std, row.delayDep, now);
    if (arrival === null && departure === null) return null;
    return {
      arrives: arrival === null ? departure - 30 * MINUTE : arrival, // it starts here
      leaves: departure === null ? arrival + 20 * MINUTE : departure, // it ends here
      starts: arrival === null,
    };
  }

  // The train to go by on your platform: one standing there, or else the last one due before yours.
  function trainAhead(rows, trainNumber, now) {
    const own = (rows || []).find(row => row.number === String(trainNumber));
    const times = own && atPlatform(own, now);
    if (!times) return { state: 'not-listed' };
    // Only the board's own mark says a train is in: its times run a few minutes behind.
    if (own.arrived || (times.starts && times.leaves <= now)) return { state: 'arrived', platform: own.platform, own };
    if (!own.platform) return { state: 'no-platform' };
    const [best] = rows
      .filter(row => row !== own && !row.cancelled && !row.local && row.platform === own.platform)
      .map(row => ({ row, times: atPlatform(row, now) }))
      .filter(item => item.times && item.times.arrives <= times.arrives && item.times.leaves >= now - 5 * MINUTE)
      .sort((a, b) => Boolean(b.row.arrived) - Boolean(a.row.arrived) || b.times.arrives - a.times.arrives);
    const found = { platform: own.platform, own };
    return best ? { ...found, state: 'ok', ahead: best.row, aheadArrives: best.times.arrives } : { ...found, state: 'none' };
  }

  // Vande Bharat sets have no separate engine. Their lists run from the front: on all four routes
  // compared, the return train's list was the other way round.
  function isVandeBharat(coaches) {
    return coaches.length > 1 && coaches.every(name => /^[CE]\d{1,2}$/.test(name));
  }

  // The vehicles of a train from its front, or null when the list does not show which end that is.
  function fromFront(order) {
    const coaches = String(order || '').split('-').map(code).filter(Boolean);
    if (coaches[0] === 'ENG' || isVandeBharat(coaches)) return coaches;
    return coaches[coaches.length - 1] === 'ENG' ? coaches.reverse() : null;
  }

  // Which coach of the other train stands where yours will, if both fronts stop at the same spot.
  // `further` counts coaches from that one towards the back of your train, and `gap` is how many
  // coaches the trains differ by: the more, the less exact the answer.
  function alignCoach(ownOrder, otherOrder, coach, opposite) {
    const own = fromFront(ownOrder);
    const other = fromFront(otherOrder);
    const index = own ? own.indexOf(code(coach)) : -1;
    if (index < 0 || !other) return null;
    // Facing the other way, its front is at your train's far end. Both are taken to stop centred.
    const place = opposite ? own.length - 1 - index + Math.round((other.length - own.length) / 2) : index;
    const gap = Math.abs(own.length - other.length);
    if (place < 0) return { beyond: 'front', gap };
    if (place >= other.length) return { beyond: 'back', gap };
    const single = other
      .map((name, at) => ({ name, at }))
      // Only numbered coaches: people cannot pick out a parcel van or one of several GEN coaches.
      .filter(({ name }) => /\d$/.test(name) && other.indexOf(name) === other.lastIndexOf(name))
      .sort((a, b) => Math.abs(a.at - place) - Math.abs(b.at - place));
    if (!single.length) return null;
    return { coach: single[0].name, further: (place - single[0].at) * (opposite ? -1 : 1) || 0, gap };
  }

  const reverses = stop => String(stop.Reversal || '0') !== '0';

  // Whether two trains come into a station the same way, from the side on which each has the
  // nearest other station they share. null when the two timetables cannot say. A train that
  // reverses here leaves on the side it came from, so all its stations are on that side.
  function sameDirection(ownStops, otherStops, station) {
    const own = (ownStops || []).map(stop => code(stop.StationCode));
    const other = (otherStops || []).map(stop => code(stop.StationCode));
    const here = own.indexOf(code(station));
    const there = other.indexOf(code(station));
    if (here < 0 || there < 0) return null;
    const [nearest] = own
      .map((name, at) => ({ at, match: other.indexOf(name) }))
      .filter(item => item.at !== here && item.match >= 0 && item.match !== there)
      .sort((a, b) => Math.abs(a.at - here) - Math.abs(b.at - here));
    if (!nearest) return null;
    const ownSide = reverses(ownStops[here]) || nearest.at < here;
    const otherSide = reverses(otherStops[there]) || nearest.match < there;
    return ownSide === otherSide;
  }

  // Which way the front of the train points as it comes in, named by a neighbouring stop.
  function frontEnd(stops, station) {
    const here = (stops || []).findIndex(stop => code(stop.StationCode) === code(station));
    if (here < 0) return null;
    const name = stop => String(stop.StationName || stop.StationCode || '').trim();
    if (stops[here + 1] && !reverses(stops[here])) return { towards: name(stops[here + 1]) };
    return stops[here - 1] ? { awayFrom: name(stops[here - 1]) } : null;
  }

  // Which part of the train a coach is in: 'front', 'middle' or 'back'.
  function trainPart(order, coach) {
    const coaches = fromFront(order);
    const index = coaches ? coaches.indexOf(code(coach)) : -1;
    if (index < 0) return '';
    const along = index / (coaches.length - 1 || 1);
    return along <= 1 / 3 ? 'front' : along >= 2 / 3 ? 'back' : 'middle';
  }

  // The coach order one station has in a train's live run.
  function orderAt(stops, station) {
    const stop = (stops || []).find(item => code(item.SC) === code(station));
    return (stop && (stop.arrivalCoachPosition || stop.departureCoachPosition)) || '';
  }

  // The last stop a live run has reached, or -1. The railway sometimes forgets to mark a stop, so
  // every stop before this one counts as passed whatever its own marks say.
  function lastReached(stops) {
    return (stops || []).reduce((last, stop, index) => (stop.ISA === true || stop.ISD === true ? index : last), -1);
  }

  // Whether a live run has already departed from a station.
  function hasLeft(stops, station) {
    const at = (stops || []).findIndex(item => code(item.SC) === code(station));
    return at >= 0 && (stops[at].ISD === true || at < lastReached(stops));
  }

  return {
    orderAt, hasLeft, lastReached, reverses, fromFront, HOUR, indiaDate, instant, addDays, tripTimes, passengersOf, isConfirmed, refundSteps, quotaDeadline, chartWindow, coachOf, coachPlace, firstAcCompartment,
    boardTime, atPlatform, trainAhead, alignCoach, sameDirection, frontEnd, trainPart,
  };
});
