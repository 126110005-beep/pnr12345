// Railway rules behind the deadline and coach cards. No DOM use, so the tests share it.
//
// Sources, checked on 29 December 2026. Review these when a rule changes:
// - Ordinary trains, 72/24/8 hours: New India Samachar (pib.gov.in), 16-30 April 2026.
// - Vande Bharat Sleeper, 72/8 hours: gazette G.S.R. 41(E) of 16 January 2026.
// - Chart: Commercial Circular 10 of 2025 says 8 hours or the evening before; the April 2026
//   summary says 9 to 18 hours. The card shows the range that covers both.
// - Quota cut-offs: South Central Railway's published procedure. Other zones are not known.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JourneyRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const HOUR = 60 * 60 * 1000;
  const IST = 5.5 * HOUR;
  const code = value => String(value || '').trim().toUpperCase();

  // DD-MM-YYYY and HH:MM in Indian time, whatever the phone is set to.
  function instant(date, time) {
    const d = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(date || ''));
    const t = /^(\d{1,2}):(\d{2})/.exec(String(time || ''));
    if (!d || !t) return null;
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
    const boarding = find(booking.boarding || booking.from);
    const from = find(booking.from) || boarding;
    const origin = (stops || [])[0];
    const boardingDate = booking.boardingDate || booking.journeyDate;
    if (!origin || !boarding || instant(boardingDate, '00:00') === null) return null;
    const originDate = addDays(boardingDate, Number(origin.Day) - Number(boarding.Day));
    const leaves = stop => instant(addDays(originDate, Number(stop.Day) - Number(origin.Day)), stop.STD);
    const trip = {
      originCode: code(origin.StationCode), originDate, originTime: origin.STD,
      originDeparture: leaves(origin), ticketDeparture: leaves(from), boardingDeparture: leaves(boarding),
    };
    return trip.originDeparture === null || trip.ticketDeparture === null ? null : trip;
  }

  const passengersOf = booking => (booking.passengers || [])
    .filter(p => !/\bCAN|\bMOD\b/.test(code(p.currentStatus)));
  const isConfirmed = p => /^(CNF|CONFIRMED)\b/.test(code(p.currentStatus));

  // The times at which cancelling gets dearer, or null where no figure should be given.
  function refundSteps(booking, departure, now) {
    const passengers = passengersOf(booking);
    if (!passengers.length || !passengers.every(isConfirmed)) return null;
    if (passengers.some(p => /^(TQ|PT|TATKAL|PREMIUM TATKAL)$/.test(code(p.quota)))) return null;
    const name = code(booking.trainName);
    if (name.includes('AMRIT BHARAT')) return null; // only some of these follow the newer rule
    const sleeper = /VANDE BHARAT|\bVB\b/.test(name) && /^(1A|2A|3A|3E|SL)$/.test(code(booking.travelClass));
    const slabs = sleeper ? [[72, 25], [8, 50]] : [[72, 'flat'], [24, 25], [8, 50]];
    return slabs.map(([hours, charge]) => ({ until: departure - hours * HOUR, charge }))
      .filter(step => step.until > now);
  }

  // South Central Railway: the latest time to hand in an emergency quota request.
  function quotaDeadline(originDate, originTime) {
    const minutes = (instant(originDate, originTime) - instant(originDate, '00:00')) / 60000;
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

  // Where a coach stands in an order such as "ENG-LPR-B1-B2". The engine itself is not counted.
  function coachPlace(order, coach) {
    const coaches = String(order || '').split('-').map(code).filter(Boolean);
    const index = coaches.indexOf(code(coach));
    if (index < 0) return null;
    const position = coaches[0] === 'ENG' ? index
      : coaches[coaches.length - 1] === 'ENG' ? coaches.length - 1 - index : null;
    return { coaches, index, position };
  }

  return { HOUR, instant, addDays, tripTimes, passengersOf, isConfirmed, refundSteps, quotaDeadline, chartWindow, coachOf, coachPlace };
});
