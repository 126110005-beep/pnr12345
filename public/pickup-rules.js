// The pickup link and what its page says. No DOM use, so the tests share it.
//
// A link is /pickup.html#20908/29-12-2026/ST/S3: train, the date it starts, station and, if chosen,
// the coach. The part after # is never sent to a server, and there is no PNR in it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./journey-rules'));
  else root.PickupRules = factory(root.JourneyRules);
})(typeof self !== 'undefined' ? self : this, function (JourneyRules) {
  const code = value => String(value || '').trim().toUpperCase();
  const COACH = /^[A-Z]{1,3}\d{1,2}$/;

  function readLink(hash) {
    let text = '';
    try { text = decodeURIComponent(String(hash || '').replace(/^#/, '')); } catch (error) { return null; }
    const [train, date, station, coach] = text.split('/');
    if (!/^\d{5}$/.test(train || '') || JourneyRules.instant(date, '00:00') === null || !/^[A-Z]{1,6}$/.test(code(station))) return null;
    return { train, date, station: code(station), coach: COACH.test(code(coach)) ? code(coach) : '' };
  }

  function makeLink(origin, { train, date, station, coach }) {
    const parts = [String(train), date, code(station)];
    if (coach) parts.push(code(coach));
    return readLink(parts.join('/')) ? `${origin}/pickup.html#${parts.join('/')}` : '';
  }

  // The live run gives its start as "29-Dec-2026".
  function runDate(text) {
    const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(String(text || '').trim());
    const month = match ? 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.indexOf(match[2].toUpperCase()) / 3 + 1 : 0;
    return Number.isInteger(month) && month > 0 ? `${match[1].padStart(2, '0')}-${String(month).padStart(2, '0')}-${match[3]}` : '';
  }

  // A train cut short keeps its later stops in the list, marked like this.
  const isCancelled = stop => /^cancel/i.test(String(stop.ETA || '').trim());

  // Stations a train can still be met at: not its first one, and not those it has reached.
  function meetingStops(stops) {
    return (stops || []).slice(Math.max(0, JourneyRules.lastReached(stops)) + 1).filter(stop => stop.SC && !isCancelled(stop))
      .map(stop => ({ code: code(stop.SC), name: String(stop.SN || stop.SC) }));
  }

  function lateBy(text) {
    if (/^(on time|rt)$/i.test(String(text || '').trim())) return 0;
    const match = /^(\d{1,3}):(\d{2})$/.exec(String(text || '').trim());
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }

  // Worded like the Track train page, so both read alike.
  function headline(state, late) {
    if (state === 'cancelled') return 'Cancellation reported';
    if (state === 'waiting') return 'Not started yet';
    const verb = state === 'arrived' ? 'Arrived' : 'Running';
    if (late === null) return state === 'arrived' ? 'Arrived' : 'Running, delay not reported';
    if (late <= 5) return `${verb} on time`;
    const length = [late >= 60 ? `${Math.floor(late / 60)} h` : '', late % 60 ? `${late % 60} min` : ''].filter(Boolean).join(' ');
    return `${verb} ${length} late`;
  }

  // What to tell someone meeting the train, or null when the run does not call at the station.
  function arrival(run, link, now) {
    const stops = (run && run.STNS) || [];
    const at = stops.findIndex(stop => code(stop.SC) === link.station);
    if (at < 1) return null; // unknown here, or the train starts here
    const stop = stops[at];
    const gone = JourneyRules.hasLeft(stops, link.station);
    const position = String(run.CPOS || '');
    const late = lateBy(stop.DARR);
    const state = Number(run.ISCANCEL) > 0 || isCancelled(stop) ? 'cancelled'
      : stop.ISA === true || gone ? 'arrived'
        : /yet to start/i.test(position) ? 'waiting' : 'coming';
    // "**UA**": the railway is waiting for news, so go by the timetable and the last delay.
    const awaited = /UA/.test(String(stop.ETA || ''));
    const time = awaited ? JourneyRules.boardTime(stop.STA, stop.DARR, now) : JourneyRules.boardTime(stop.ETA, '', now);
    const order = stop.arrivalCoachPosition || stop.departureCoachPosition || '';
    const place = link.coach ? JourneyRules.coachPlace(order, link.coach) : null;
    return {
      state,
      late,
      headline: isCancelled(stop) ? 'Cancelled at this station' : headline(state, late),
      gone,
      station: String(stop.SN || stop.SC),
      time,
      overdue: (state === 'coming' || state === 'waiting') && time !== null && time < now - 5 * 60000,
      platform: /^\d/.test(String(stop.PF || '')) ? String(stop.PF) : '',
      part: link.coach ? JourneyRules.trainPart(order, link.coach) : '',
      place: (place && place.position) || null,
      front: JourneyRules.frontEnd(stops.map(item => ({ StationCode: item.SC, StationName: item.SN, Reversal: item.reversalNumber })), link.station),
      position: position.replace(/\(?\s*(?:Delay:\s*\d{1,2}:\d{2}|On Time)\s*\)?\s*$/i, '').trim(),
      notice: String(run.EXCP || '').replace(/^\[|\]$/g, '').replace(/\s+/g, ' ').trim(),
    };
  }

  function timeLeft(milliseconds) {
    const minutes = Math.max(0, Math.round(milliseconds / 60000));
    if (minutes >= 48 * 60) return `${Math.floor(minutes / 1440)} days left`;
    return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min left` : `${minutes} min left`;
  }

  return { readLink, makeLink, runDate, meetingStops, arrival, timeLeft };
});
