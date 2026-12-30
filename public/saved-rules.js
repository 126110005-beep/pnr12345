// Rules for the Saved PNRs list: order, labels, and checking them all. No DOM use, so the tests
// share it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SavedRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const PAUSE_MS = 3500; // the server allows 20 lookups a minute from one address

  // "29-12-2026" as a number of days, so dates can be compared. null when it is not a date.
  function dayNumber(text) {
    const match = /^\s*(\d{1,2})-(\d{1,2})-(\d{4})\s*$/.exec(String(text || ''));
    if (!match) return null;
    const [day, month, year] = match.slice(1).map(Number);
    const time = new Date(Date.UTC(year, month - 1, day));
    return time.getUTCDate() === day && time.getUTCMonth() === month - 1 ? time.getTime() / 86400000 : null;
  }

  // Today in India, whatever the phone's own time zone.
  const today = (now = Date.now()) => Math.floor((now + 5.5 * 3600000) / 86400000);

  // The day of travel: from the ticket, otherwise from the quota form.
  function journeyDay(entry) {
    const { api = {}, form = {} } = entry;
    return [api.boardingDate, api.journeyDate, form.boardingDate, form.originDate]
      .map(dayNumber).find(day => day !== null) ?? null;
  }

  const isPast = (entry, day) => journeyDay(entry) !== null && journeyDay(entry) < day;

  // Nearest journey first, then those without a date; past journeys apart, latest first.
  function arrange(list, day) {
    const by = direction => (a, b) => direction * (journeyDay(a) - journeyDay(b));
    const coming = list.filter(entry => !isPast(entry, day));
    return {
      upcoming: [
        ...coming.filter(entry => journeyDay(entry) !== null).sort(by(1)),
        ...coming.filter(entry => journeyDay(entry) === null),
      ],
      past: list.filter(entry => isPast(entry, day)).sort(by(-1)),
    };
  }

  // Keeps at most `max`. Past journeys go first, oldest first, then the ones not opened for longest.
  // The first entry was only just saved, so it always stays.
  function trim(list, max, day) {
    if (list.length <= max) return list;
    const { past } = arrange(list.slice(1), day);
    const dropped = new Set(past.slice(Math.max(0, past.length - (list.length - max))));
    return list.filter(entry => !dropped.has(entry)).slice(0, max);
  }

  // RELD: no longer on this PNR, usually because the railway moved the passenger to a new one.
  const isReleased = p => /^\s*REL(?:D|EASED)?\b/i.test((p && p.currentStatus) || '');

  // A passenger's status in one line. For one who was moved it also says where to: the new PNR's
  // statuses once they are loaded (kept in `newTickets`), and its number until then.
  function currentText(ticket, passenger) {
    const status = (passenger && (passenger.currentStatus || passenger.bookingStatus)) || '';
    if (!isReleased(passenger)) return status;
    const places = (ticket.newPnrs || []).map(pnr => {
      const moved = (ticket.newTickets || {})[pnr];
      return (moved && (moved.passengers || []).map(p => p.currentStatus).filter(Boolean).join(', ')) || `PNR ${pnr}`;
    });
    return places.length ? `${status} \u2192 ${places.join(', ')}` : status;
  }

  // A backup file can hold anything, so a damaged entry counts as having no passengers.
  const passengersOf = entry => (entry.api && Array.isArray(entry.api.passengers) ? entry.api.passengers : []);

  // "1 moved to a new PNR" for a saved ticket, or ''.
  function movedText(entry) {
    const count = passengersOf(entry).filter(isReleased).length;
    if (!count) return '';
    return (entry.api.newPnrs || []).length ? `${count} moved to a new PNR` : `${count} released from this PNR`;
  }

  // Whether the berths came through HO quota. '' when the ticket is not in it.
  function hoStatus(entry) {
    const passengers = passengersOf(entry)
      .filter(p => !/\bCAN|\bMOD\b/i.test(p.currentStatus || '') && !isReleased(p));
    const inHo = passengers.filter(p => String(p.quota || '').trim().toUpperCase() === 'HO');
    if (!inHo.length) return '';
    const confirmed = inHo.filter(p => /^\s*(?:CNF|CONFIRMED)(?:\b|\/)/i.test(p.currentStatus || '')).length;
    if (!confirmed) return 'In HO quota, not confirmed yet';
    return confirmed === passengers.length ? 'Confirmed in HO quota' : `HO quota: ${confirmed} of ${passengers.length} confirmed`;
  }

  // 'made' once the form was shared, downloaded or printed; 'filled' when it holds the passenger.
  function formState(entry) {
    if (entry.formMadeAt) return 'made';
    const { passenger, mobile } = entry.form || {};
    return String(passenger || '').trim() && String(mobile || '').trim() ? 'filled' : '';
  }

  const statuses = api => JSON.stringify([(api && api.chartStatus) || '',
    ((api && api.passengers) || []).map(p => p.currentStatus || p.bookingStatus || '')]);

  // Looks PNRs up one after another. `before(pnr)` gives the saved result, or undefined once the
  // PNR was removed; `keep(pnr, api, changed)` stores the new one.
  async function checkAll({ pnrs, lookup, before, keep, progress, stopped, wait }) {
    const result = { checked: 0, changed: 0, failed: 0, limited: false };
    for (const [index, pnr] of pnrs.entries()) {
      if (index) await wait(PAUSE_MS);
      if (stopped()) break;
      if (before(pnr) === undefined) continue;
      progress(index + 1, pnrs.length);
      try {
        const { status, api } = await lookup(pnr);
        if (status === 429) { result.limited = true; break; }
        if (status !== 200 || !api) throw new Error(`PNR status service returned HTTP ${status}.`);
        const old = before(pnr);
        if (old === undefined) continue; // removed while it was being looked up
        const changed = Boolean(old) && statuses(old) !== statuses(api);
        keep(pnr, api, changed);
        result.checked += 1;
        if (changed) result.changed += 1;
      } catch (error) {
        console.error('Saved PNR check failed:', error instanceof Error ? error.message : String(error));
        result.failed += 1;
      }
    }
    return result;
  }

  function summary({ checked, changed, failed, limited }) {
    const parts = [`Checked ${checked} ${checked === 1 ? 'PNR' : 'PNRs'}.`, changed ? `${changed} changed.` : 'No changes.'];
    if (failed) parts.push(`${failed} could not be checked.`);
    if (limited) parts.push('Too many lookups: wait a minute, then check again.');
    return parts.join(' ');
  }

  return { PAUSE_MS, dayNumber, today, journeyDay, arrange, trim, isReleased, currentText, movedText, hoStatus, formState, checkAll, summary };
});
