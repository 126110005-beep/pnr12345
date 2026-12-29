// The deadline and coach cards under a PNR result. The rules are in journey-rules.js.
const JourneyCards = (() => {
  const $ = id => document.getElementById(id);
  const RULES_PAGE = 'https://newindiasamachar.pib.gov.in/WriteReadData/flipbook/2026/Apr/2nd/English/files/basic-html/page7.html';
  const CHARGES = {
    flat: 'Flat charge only, if cancelled before',
    25: '25% of the fare deducted, if cancelled before',
    50: '50% of the fare deducted, if cancelled before',
  };
  let run = 0; // number of the PNR on screen, so a slow answer for an older one is dropped
  let shown = null; // { booking, trip, zone }

  function add(parent, tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function when(time) {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    }).format(time);
  }

  function timeLeft(milliseconds) {
    const minutes = Math.floor(milliseconds / 60000);
    if (minutes >= 48 * 60) return `${Math.floor(minutes / 1440)} days left`;
    if (minutes >= 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`;
    return `${minutes} min left`;
  }

  function row(list, label, value, left) {
    const item = add(list, 'li');
    add(item, 'span', label);
    add(item, 'strong', value);
    if (left) add(item, 'em', left);
  }

  function renderDeadlines() {
    const box = $('deadlines');
    box.replaceChildren();
    box.hidden = true;
    if (!shown) return;
    const { booking, trip, zone } = shown;
    const now = Date.now();
    const passengers = JourneyRules.passengersOf(booking);
    if (!passengers.length || trip.ticketDeparture <= now) return;
    const chartDue = !/prepared/i.test(booking.chartStatus || '') || /not/i.test(booking.chartStatus || '');
    const waiting = !passengers.every(JourneyRules.isConfirmed);

    add(box, 'h2', 'Deadlines');
    const list = add(box, 'ul');
    const notes = [];

    const steps = JourneyRules.refundSteps(booking, trip.ticketDeparture, now);
    if (steps) {
      steps.forEach((step, index) => row(list, CHARGES[step.charge], when(step.until), index ? '' : timeLeft(step.until - now)));
      notes.push(steps.length ? 'After the last time above, there is no refund.'
        : 'Less than 8 hours to departure: cancelling now gives no refund.');
    }

    const chart = JourneyRules.chartWindow(trip.originDeparture);
    if (chartDue && chart.to > now) row(list, 'Chart usually made between', `${when(chart.from)} – ${when(chart.to)}`);

    if (waiting && chartDue) {
      if (zone === 'SCR') {
        const due = JourneyRules.quotaDeadline(trip.originDate, trip.originTime);
        if (due > now) {
          row(list, 'Send the emergency quota request by (South Central Railway)', when(due), timeLeft(due - now));
          notes.push('If that day is a Sunday or holiday, send it earlier.');
        } else notes.push('The emergency quota cut-off time has passed.');
      } else notes.push('Emergency quota: ask the quota office for its cut-off time.');
    }

    if (!list.children.length) list.remove();
    notes.forEach(note => add(box, 'p', note));
    add(box, 'p', 'Times come from the timetable and can change. Tatkal tickets have different refund rules.', 'fine-print');
    const links = add(box, 'p', '', 'fine-print');
    const rules = add(links, 'a', 'Official summary of refund rules');
    rules.href = RULES_PAGE;
    rules.target = '_blank';
    rules.rel = 'noopener';
    if (waiting && chartDue) add(links, 'a', 'Open the quota form').href = 'requisition.html';
    box.hidden = false;
  }

  function coachBox(booking) {
    const box = $('coachCard');
    box.replaceChildren();
    box.hidden = false;
    add(box, 'h2', 'Where to stand');
    const coaches = [...new Set(JourneyRules.passengersOf(booking).map(JourneyRules.coachOf).filter(Boolean))];
    return { box, coaches };
  }

  function renderCoaches(box, coaches, order) {
    let found = false;
    coaches.forEach(coach => {
      const place = JourneyRules.coachPlace(order, coach);
      if (!place) return;
      found = true;
      const line = add(box, 'p', '', 'coach-place');
      add(line, 'span', 'Coach');
      add(line, 'strong', coach);
      if (place.position) {
        add(line, 'span', 'Position from the engine');
        add(line, 'strong', String(place.position));
      }
    });
    if (!found) {
      add(box, 'p', 'Coach order is not available for this station.');
      return;
    }
    add(box, 'p', 'Coach order at your station. It can change, so check the platform display.', 'fine-print');
    const list = add(box, 'ol', '', 'coach-order');
    JourneyRules.coachPlace(order, coaches.find(coach => JourneyRules.coachPlace(order, coach))).coaches.forEach(name => {
      const item = add(list, 'li', name);
      if (coaches.includes(name)) item.className = 'mine';
    });
  }

  async function showCoach(booking, trip, current) {
    const { box, coaches } = coachBox(booking);
    if (!coaches.length) {
      add(box, 'p', 'Your coach is shown once a seat is confirmed or RAC.');
      return;
    }
    const departure = trip.boardingDeparture === null ? trip.ticketDeparture : trip.boardingDeparture;
    const wait = departure - Date.now();
    // The railway publishes the order only for a run that is about to start or under way.
    if (wait > 24 * JourneyRules.HOUR) {
      add(box, 'p', `Coach ${coaches.join(', ')}`, 'coach-place');
      add(box, 'p', 'Coach order appears on the day of travel.');
      return;
    }
    const message = add(box, 'p', 'Loading coach order...');
    let order = '';
    try {
      const response = await fetch(`/api/train/${encodeURIComponent(booking.trainNumber)}/live?date=${trip.originDate}`);
      const payload = await response.json();
      const code = String(booking.boarding || booking.from || '').toUpperCase();
      const stop = response.ok && ((payload.data && payload.data.STNS) || []).find(item => String(item.SC || '').toUpperCase() === code);
      if (stop) order = stop.departureCoachPosition || stop.arrivalCoachPosition || '';
    } catch (error) {
      console.error('Could not load the coach order:', error);
    }
    if (current !== run) return;
    message.remove();
    renderCoaches(box, coaches, order);
  }

  async function show(booking) {
    const current = ++run;
    shown = null;
    $('deadlines').hidden = true;
    $('coachCard').hidden = true;
    if (!booking.trainNumber || !JourneyRules.passengersOf(booking).length) return;
    try {
      const response = await fetch(`/api/train/${encodeURIComponent(booking.trainNumber)}/schedule`);
      const schedule = await response.json();
      if (!response.ok) return;
      const trip = JourneyRules.tripTimes(schedule.data && schedule.data.stations, booking);
      if (!trip || current !== run) return;
      const station = await fetchStationDetails(trip.originCode).catch(() => null);
      if (current !== run) return;
      shown = { booking, trip, zone: (station && station.zoneCode) || '' };
      renderDeadlines();
      const departure = trip.boardingDeparture === null ? trip.ticketDeparture : trip.boardingDeparture;
      // A few hours' grace: the train may be running late.
      if (departure > Date.now() - 6 * JourneyRules.HOUR) await showCoach(booking, trip, current);
    } catch (error) {
      console.error('Could not work out the journey deadlines:', error); // the PNR result still shows
    }
  }

  setInterval(() => { if (shown && !document.hidden) renderDeadlines(); }, 60 * 1000);

  return { show };
})();
