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

  const clock = time => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(time);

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

    if (!list.children.length && !notes.length) return void box.replaceChildren(); // nothing left to decide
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

  const PARTS = {
    front: 'Near the front of the train',
    middle: 'Near the middle of the train',
    back: 'Near the back of the train',
  };
  let spot = null; // the arrival being guided, with the parts of the card that change
  const routes = new Map(); // train number -> its timetable

  async function getJson(url) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch (error) {
      console.error('Could not load ' + url, error);
    }
    return null;
  }

  async function routeOf(number) {
    if (!routes.has(number)) {
      const schedule = await getJson(`/api/train/${encodeURIComponent(number)}/schedule`);
      const stops = schedule && schedule.data && schedule.data.stations;
      if (!stops) return null;
      routes.set(number, stops);
    }
    return routes.get(number);
  }

  // A train's coach order at one station. When today's is not out, the same train's order from
  // an earlier day is used, with its date: the order seldom changes much.
  const earlierOrders = new Map();
  async function orderFor(number, station, startDate) {
    const on = async date => {
      const live = await getJson(`/api/train/${encodeURIComponent(number)}/live?date=${date}`);
      const stops = live && live.data && live.data.STNS;
      const near = PlatformMap.neighbours(stops, station);
      return { order: JourneyRules.orderAt(stops, station), left: JourneyRules.hasLeft(stops, station), near };
    };
    const today = await on(startDate);
    if (today.order || today.left) return { ...today, from: '' };
    const key = `${number} ${station} ${startDate}`;
    if (!earlierOrders.has(key)) {
      let earlier = { order: '', from: '' };
      for (const days of [1, 2, 7]) {
        const date = JourneyRules.addDays(startDate, -days);
        const { order, near } = await on(date);
        if (order) { earlier = { order, near, from: date }; break; }
      }
      earlierOrders.set(key, earlier);
    }
    return earlierOrders.get(key);
  }

  // The board writes "27-Dec-2026"; the live lookup wants "27-12-2026".
  function boardDate(text) {
    const match = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(text || '');
    const month = match ? 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.indexOf(match[2].toUpperCase()) / 3 + 1 : 0;
    return Number.isInteger(month) && month > 0 ? `${match[1]}-${String(month).padStart(2, '0')}-${match[3]}` : '';
  }

  function earlierNote(holder, label, from) {
    if (!from) return;
    const note = add(holder, 'p', '', 'fine-print');
    add(note, 'span', label);
    note.append(' ');
    add(note, 'strong', from);
  }

  function endSpot() {
    if (spot && spot.gps) spot.gps.end();
    spot = null;
  }

  // Nothing on the card helps once the train is gone.
  function trainLeft() {
    const box = $('coachCard');
    endSpot();
    box.replaceChildren();
    add(box, 'h2', 'Where to stand');
    add(box, 'p', 'Your train has already left this station.');
  }

  function frontNote(holder, stops, station) {
    const end = JourneyRules.frontEnd(stops, station);
    if (!end) return;
    const line = add(holder, 'p', '', 'coach-place front-end');
    add(line, 'span', end.towards ? 'The front is the end towards' : 'The front is the end away from');
    add(line, 'strong', end.towards || end.awayFrom);
  }

  // Where the coach is in its own train, which holds whatever else is at the platform.
  function ownPlace(holder, coach, order) {
    const place = JourneyRules.coachPlace(order, coach);
    const part = JourneyRules.trainPart(order, coach);
    if (part) add(holder, 'p', PARTS[part], 'spot-part');
    if (place && place.position) {
      const line = add(holder, 'p', '', 'coach-place');
      add(line, 'span', 'Position from the front');
      add(line, 'strong', String(place.position));
    }
  }

  function directions(holder, coach, match) {
    const line = add(holder, 'p', '', 'spot-answer');
    if (match.beyond) {
      add(line, 'span', match.beyond === 'front' ? 'Stand beyond the front of that train' : 'Stand beyond the last coach of that train');
      return;
    }
    add(line, 'span', 'Stand near coach');
    add(line, 'strong', match.coach);
    if (match.further) {
      const walk = add(holder, 'p', '', 'coach-place');
      add(walk, 'span', match.further > 0 ? 'then this many coaches towards the back of your train' : 'then this many coaches towards the front of your train');
      add(walk, 'strong', String(Math.abs(match.further)));
    }
  }

  // Stays until it is tapped away: someone looking up from their luggage must not miss it.
  function platformAlert(state) {
    const box = state.alertBox;
    box.replaceChildren();
    box.hidden = !state.changedTo;
    if (!state.changedTo) return;
    const text = add(box, 'p');
    add(text, 'span', 'Your platform has changed. Go to platform');
    text.append(' ');
    add(text, 'strong', state.changedTo);
    const done = add(box, 'button', 'OK', 'spot-again');
    done.type = 'button';
    done.addEventListener('click', () => { state.changedTo = ''; platformAlert(state); });
  }

  // The train to go by: the one the passenger typed, otherwise the one the board shows.
  async function otherTrain(state, rows, found) {
    const { typed, station } = state;
    let other = typed ? (rows || []).find(row => row.number === typed) || { number: typed, name: '' } : found.ahead;
    if (!other || other.order || other.local) return other;
    const started = boardDate(other.startDate);
    if (started) return { ...other, ...await orderFor(other.number, station, started) };
    const live = await getJson(`/api/train/${encodeURIComponent(other.number)}/live`);
    return { ...other, order: JourneyRules.orderAt(live && live.data && live.data.STNS, station) };
  }

  // Works out the one answer on the card and redraws it when it has changed.
  async function guide() {
    const current = run;
    const state = spot;
    if (!state) return;
    const request = state.request = (state.request || 0) + 1;
    const { booking, station, coaches } = state;
    const overtaken = () => current !== run || state !== spot || request !== state.request;
    const rows = await getJson(`/api/station/${encodeURIComponent(station)}/board`);
    if (overtaken()) return;
    const found = rows ? JourneyRules.trainAhead(rows, booking.trainNumber, Date.now()) : { state: 'failed' };
    if (found.state === 'not-listed') { // the board drops a train soon after it leaves
      const { left } = await orderFor(booking.trainNumber, station, state.startDate);
      if (overtaken()) return;
      if (left) return void trainLeft();
    }
    const platform = (found.own && found.own.platform) || '';
    if (platform && state.platform && platform !== state.platform) {
      state.typed = ''; // that train was on the old platform
      state.changedTo = platform;
      platformAlert(state);
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    }
    state.platform = platform || state.platform;
    const typed = state.typed;
    if (state.from) { // today's order may have come out since
      const latest = await orderFor(booking.trainNumber, station, state.startDate);
      if (overtaken()) return;
      if (latest.order && latest.from !== state.from && coaches.some(coach => JourneyRules.coachPlace(latest.order, coach))) {
        Object.assign(state, latest);
        coachList(state.listBox, coaches, state.order);
      }
    }
    const other = await otherTrain(state, rows, found);
    const own = await routeOf(booking.trainNumber);
    const same = other && other.order ? JourneyRules.sameDirection(own, await routeOf(other.number), station) : null;
    if (overtaken()) return;
    state.route = own;
    // Only a train that is really there can be measured from. A passenger types one they can see.
    const there = Boolean(other && other.order && (typed || other.arrived));
    state.unclear = there && same === null;
    state.standing = there && same !== null ? { number: other.number, name: other.name, order: other.order, opposite: !same } : null;
    state.gps.refresh();

    const holder = document.createElement('div');
    if (state.platform) {
      const line = add(holder, 'p', '', 'coach-place');
      add(line, 'span', 'Your platform');
      add(line, 'strong', state.platform);
    }
    if (found.state === 'arrived') add(holder, 'p', 'Your train has reached this station.', 'spot-alert');
    const match = (coach, opposite) => (other ? JourneyRules.alignCoach(state.order, other.order, coach, opposite) : null);
    const usable = coaches.filter(coach => match(coach, same === false));
    if (usable.length) {
      const due = !typed && !other.arrived;
      add(holder, 'p', typed ? 'Going by the train you entered'
        : due ? 'Going by the train due there before yours' : 'Going by the train standing there now');
      add(holder, 'p', `${other.number} ${other.name}${due ? ` · ${clock(found.aheadArrives)}` : ''}`.trim(), 'spot-train');
    }
    coaches.forEach(coach => {
      if (coaches.length > 1) {
        const title = add(holder, 'p', '', 'coach-place');
        add(title, 'span', 'For your coach');
        add(title, 'strong', coach);
      }
      if (usable.includes(coach)) {
        directions(holder, coach, match(coach, same === false));
        // When the timetables cannot tell which way that train faces, give the other answer too.
        const reversed = same === null && match(coach, true);
        if (reversed && !reversed.beyond) {
          const or = add(holder, 'p', '', 'coach-place');
          add(or, 'span', 'If that train faces the other way, stand near coach');
          add(or, 'strong', reversed.coach);
        }
      }
      ownPlace(holder, coach, state.order);
    });
    frontNote(holder, own, station);
    if (usable.length) {
      const { gap } = match(usable[0], same === false);
      add(holder, 'p', gap ? `The trains differ in length, so this could be about ${gap} ${gap === 1 ? 'coach' : 'coaches'} off.`
        : 'The trains are the same length, so this should be close.', 'fine-print');
      earlierNote(holder, "That train's coach order is from", other.from);
    } else if (typed) {
      add(holder, 'p', 'That train cannot be used to find your spot. Check the number.');
    }
    earlierNote(holder, "Your train's order for today is not out yet. This is from", state.from);
    add(holder, 'p', "If the platform's coach display differs, trust the display.", 'fine-print');
    // Screen readers speak this part when it changes, so an unchanged answer is left alone.
    if (state.drawn === holder.innerHTML) return;
    state.drawn = holder.innerHTML;
    state.holder.replaceChildren(...holder.childNodes);
  }

  function trainBox(box, ownNumber) {
    const state = spot;
    const form = add(box, 'form', '', 'spot-form');
    const label = add(form, 'label', 'See a train on your platform? Enter its number');
    label.htmlFor = 'standingTrain';
    const input = add(form, 'input');
    input.id = 'standingTrain';
    input.inputMode = 'numeric';
    input.maxLength = 5;
    input.placeholder = 'Train number';
    input.autocomplete = 'off';
    add(form, 'button', 'Show where to stand', 'spot-again').type = 'submit';
    const message = add(box, 'p');
    message.setAttribute('role', 'status');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const number = input.value.trim();
      message.textContent = '';
      if (number && !/^\d{5}$/.test(number)) return void (message.textContent = 'Enter the 5-digit train number.');
      if (number === String(ownNumber)) return void (message.textContent = 'That is your own train.');
      state.typed = number; // empty goes back to the station board
      // On a phone the keyboard covers the page and the answer is above the box, so show it.
      input.blur();
      message.textContent = 'Looking at the station board...';
      await guide();
      message.textContent = '';
      if (state !== spot) return;
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      state.holder.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    });
  }

  function coachList(box, coaches, order) {
    box.replaceChildren();
    const shownCoach = coaches.find(coach => JourneyRules.coachPlace(order, coach));
    if (!shownCoach) return;
    const details = add(box, 'details', '', 'coach-details');
    add(details, 'summary', 'See the full coach order');
    add(details, 'p', 'Coach order at your station. It can change, so check the platform display.', 'fine-print');
    const list = add(details, 'ol', '', 'coach-order');
    JourneyRules.coachPlace(order, shownCoach).coaches.forEach(name => {
      const item = add(list, 'li', name);
      if (coaches.includes(name)) item.className = 'mine';
    });
  }

  async function showCoach(booking, trip, current) {
    const box = $('coachCard');
    box.replaceChildren();
    box.hidden = false;
    add(box, 'h2', 'Where to stand');
    const coaches = [...new Set(JourneyRules.passengersOf(booking).map(JourneyRules.coachOf).filter(Boolean))];
    if (!coaches.length) {
      add(box, 'p', 'Your coach is shown once a seat is confirmed or RAC.');
      return;
    }
    const line = add(box, 'p', '', 'coach-place');
    add(line, 'span', 'Coach');
    add(line, 'strong', coaches.join(', '));
    const departure = trip.boardingDeparture === null ? trip.ticketDeparture : trip.boardingDeparture;
    const wait = departure - Date.now();
    // The railway publishes the order only for a run that is about to start or under way.
    if (wait > 24 * JourneyRules.HOUR) {
      add(box, 'p', 'Coach order appears on the day of travel.');
      return;
    }
    const station = trip.boardingCode;
    const message = add(box, 'p', 'Loading coach order...');
    const { order, from, left, near } = await orderFor(booking.trainNumber, station, trip.originDate);
    const stops = await routeOf(booking.trainNumber);
    if (current !== run) return;
    message.remove();
    if (left) return void trainLeft();
    if (!coaches.some(coach => JourneyRules.coachPlace(order, coach))) {
      add(box, 'p', 'Coach order is not available for this station.');
      frontNote(box, stops, station);
      return;
    }
    // The station board only reaches two hours ahead.
    if (wait >= 2 * JourneyRules.HOUR) {
      coaches.forEach(coach => ownPlace(box, coach, order));
      frontNote(box, stops, station);
      earlierNote(box, "Your train's order for today is not out yet. This is from", from);
      add(box, 'p', 'Check again within two hours of your train to see which coach to stand near.', 'fine-print');
      coachList(add(box, 'div'), coaches, order);
      return;
    }
    const state = { booking, station, coaches, order, from, near, route: stops, startDate: trip.originDate, typed: '', platform: '', changedTo: '' };
    state.alertBox = add(box, 'div', '', 'spot-alert');
    state.alertBox.setAttribute('role', 'alert');
    state.alertBox.hidden = true;
    state.holder = add(box, 'div', '', 'spot');
    state.holder.setAttribute('aria-live', 'polite');
    add(state.holder, 'p', 'Looking at the station board...');
    state.gps = PlatformGuide.create(add(box, 'div'), () => state);
    spot = state;
    trainBox(box, booking.trainNumber);
    state.listBox = add(box, 'div');
    coachList(state.listBox, coaches, order);
    await guide();
  }

  // Platforms change at the last minute, so the board is read again while the page is open.
  const recheck = () => { if (spot && !document.hidden) guide(); };
  setInterval(recheck, 60 * 1000);
  document.addEventListener('visibilitychange', recheck);

  async function show(booking) {
    const current = ++run;
    shown = null;
    endSpot();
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
      // Half a day's grace: the train may be running very late.
      if (departure > Date.now() - 12 * JourneyRules.HOUR) await showCoach(booking, trip, current);
    } catch (error) {
      console.error('Could not work out the journey deadlines:', error); // the PNR result still shows
    }
  }

  setInterval(() => { if (shown && !document.hidden) renderDeadlines(); }, 60 * 1000);

  return { show };
})();
