(() => {
  const $ = id => document.getElementById(id);
  const dateIds = ['runningDate'];
  const fields = {
    runningTrain: $('runningTrain'),
    runningDate: $('runningDate'),
  };

  function localDateValue(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  dateIds.forEach(id => { $(id).value = JourneyRules.indiaDate(); });


  function trainNumber(value) {
    const first = String(value || '').trim().split(/\s+-\s*/)[0].replace(/\D/g, '');
    return /^\d{4,6}$/.test(first) ? first : '';
  }

  function showMessage(message, isError = false) {
    $('pageMessage').textContent = message || '';
    $('pageMessage').classList.toggle('err', isError);
  }

  async function copyTrainResults() {
    const areas = Array.from(document.querySelectorAll('.result-area'))
      .filter(area => area.offsetParent !== null && area.textContent.trim() && !area.querySelector('.loading'));
    if (!areas.length) {
      showMessage('Run an enquiry first, then copy the visible result.', true);
      return;
    }
    const text = areas.map(area => area.innerText.trim()).filter(Boolean).join('\n\n');
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const field = document.createElement('textarea');
        field.value = text;
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.appendChild(field);
        field.select();
        const copied = document.execCommand('copy');
        field.remove();
        if (!copied) throw new Error('Clipboard access is unavailable.');
      }
      showMessage('Visible train enquiry results copied.');
    } catch (error) {
      showMessage('Could not copy the visible results. Check clipboard permissions.', true);
    }
  }

  const requestCounters = {};

  function revealResults() {
    const card = $('trainResults');
    if (card.hidden) return;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }

  // One short sentence for screen readers, instead of reading the whole result out again.
  function announce(text) { $('resultAnnouncement').textContent = text; }

  // ---- Keeping the position current while the page is open ----
  const LIVE_REFRESH_MS = 2 * 60 * 1000; // the server keeps a position for two minutes
  let liveRun = null; // the result on screen: { url, requestedDate, selectedDate, data, checkedAt }
  let liveRefreshing = false;

  // Only a run that can still change is refreshed: not a finished, cancelled or missing one.
  function shouldRefresh(run, now, visible, online) {
    if (!run || !visible || !online || now - run.checkedAt < LIVE_REFRESH_MS) return false;
    const state = runState(run.data);
    return state.moving || state.headline === 'Not started yet';
  }

  // Updates the result in place. The old position stays on screen until, and unless, a new one arrives.
  async function refreshLive() {
    if (!liveRun || liveRefreshing) return;
    const run = liveRun;
    const result = $('runningResults');
    const button = result.querySelector('[data-running-refresh]');
    liveRefreshing = true;
    if (button) AppIcons.setLabel(button, 'Refreshing...'); // not disabled: that would drop keyboard focus
    try {
      const response = await fetch(run.url);
      const payload = await response.json().catch(() => null);
      if (run !== liveRun) return; // another train or day was opened meanwhile
      if (!response.ok || !payload || !payload.data) throw new Error('refresh failed');
      const before = runState(run.data).headline;
      run.data = payload.data;
      run.checkedAt = Date.now();
      if (!run.requestedDate) {
        run.selectedDate = startDateFromRun(run.data) || run.selectedDate;
        if (!dateChosen) fields.runningDate.value = run.selectedDate;
      }
      redrawInPlace(result, run.data);
      showMessage('');
      const state = runState(run.data);
      if (state.headline !== before) announce(state.headline);
    } catch (error) {
      if (run !== liveRun) return;
      run.checkedAt = Date.now(); // wait for the next turn instead of retrying straight away
      showMessage('Could not refresh the live position. Still showing the last one.', true);
      if (button) AppIcons.setLabel(button, 'Refresh');
    } finally {
      liveRefreshing = false;
    }
  }

  // Redraws without closing sections the user opened or losing keyboard focus.
  function redrawInPlace(result, data) {
    const controls = () => [...result.querySelectorAll('button, summary')];
    const sections = () => [...result.querySelectorAll('details')];
    const focused = controls().indexOf(document.activeElement);
    const controlCount = controls().length;
    const opened = sections().map(section => section.open);
    const tabs = result.querySelector('.run-date-tabs');
    const tabScroll = tabs ? tabs.scrollLeft : 0;
    renderData(result, data, 'running', liveRun.selectedDate);
    if (sections().length === opened.length) sections().forEach((section, index) => { section.open = opened[index]; });
    if (focused >= 0 && controls().length === controlCount) controls()[focused].focus({ preventScroll: true });
    const newTabs = result.querySelector('.run-date-tabs');
    if (newTabs) newTabs.scrollLeft = tabScroll;
  }

  function refreshIfDue() {
    if (shouldRefresh(liveRun, Date.now(), document.visibilityState === 'visible', navigator.onLine)) refreshLive();
  }
  setInterval(refreshIfDue, 15 * 1000);
  document.addEventListener('visibilitychange', refreshIfDue);
  window.addEventListener('online', refreshIfDue);

  // What "Share arrival" would send for the run on screen, or null when no station is left to meet it at.
  let arrivalTrip = null;
  function syncShareArrival(data) {
    const train = data ? String(data.TN || '') : '';
    const date = data ? PickupRules.runDate(data.STD) : '';
    const stations = data ? PickupRules.meetingStops(data.STNS) : [];
    const usable = /^\d{5}$/.test(train) && date && stations.length && !(Number(data.ISCANCEL) > 0);
    if (!usable || !arrivalTrip || arrivalTrip.train !== train || arrivalTrip.date !== date) $('arrivalShare').hidden = true;
    arrivalTrip = usable ? { train, name: String(data.TNM || ''), date, stations, coaches: [] } : null;
    $('shareArrival').hidden = !usable;
  }

  async function getData(url, resultId, label, view) {
    $('trainMockNote').hidden = true;
    const failed = `${label.charAt(0).toUpperCase()}${label.slice(1)} could not be loaded. Try again later.`;
    const result = $(resultId);
    liveRun = null;
    syncShareArrival(null);
    const requestedDate = new URL(url, window.location.href).searchParams.get('date');
    result.replaceChildren();
    const loading = document.createElement('p');
    loading.className = 'loading';
    loading.textContent = `Loading ${label}...`;
    result.appendChild(loading);
    showMessage('');
    announce(loading.textContent);
    const sequence = (requestCounters[resultId] = (requestCounters[resultId] || 0) + 1);
    try {
      const response = await fetch(url);
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload) throw new Error((payload && payload.error) || `Could not load ${label}. The service may be busy, so please try again.`);
      if (sequence !== requestCounters[resultId]) return; // a newer lookup replaced this one
      $('trainMockNote').hidden = !payload.mock;
      const selectedDate = requestedDate || startDateFromRun(payload.data) || JourneyRules.indiaDate();
      if (!dateChosen) fields.runningDate.value = selectedDate;
      renderData(result, payload.data, view, selectedDate);
      if (view === 'running' && payload.data) {
        liveRun = { url, requestedDate, selectedDate, data: payload.data, checkedAt: Date.now() };
        announce([trainTitle(payload.data, ''), runState(payload.data).headline].filter(Boolean).join(': '));
        revealResults();
      }
    } catch (error) {
      if (sequence !== requestCounters[resultId]) return;
      const errorText = error instanceof TypeError
        ? failed
        : error instanceof Error && error.message
          ? error.message
          : failed;
      result.replaceChildren();
      const message = document.createElement('p');
      message.className = 'result-error';
      message.textContent = errorText;
      result.appendChild(message);
      showMessage(errorText, true);
    }
  }

  function normalizedKey(key) {
    return String(key).replace(/[^a-z0-9]/gi, '').toLowerCase();
  }

  function valueFor(row, names) {
    if (!row || typeof row !== 'object') return '';
    const keys = new Map(Object.keys(row).map(key => [normalizedKey(key), key]));
    for (const name of names) {
      const key = keys.get(normalizedKey(name));
      const value = key ? row[key] : '';
      if (value === null || value === undefined || value === '' || typeof value === 'object') continue;
      return String(value).trim();
    }
    return '';
  }

  function rowsFor(data, names) {
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== 'object') return [];
    const keys = new Map(Object.keys(data).map(key => [normalizedKey(key), key]));
    for (const name of names) {
      const key = keys.get(normalizedKey(name));
      if (key && Array.isArray(data[key])) return data[key];
    }
    for (const name of ['data', 'result', 'response']) {
      const key = keys.get(normalizedKey(name));
      if (key && data[key] && typeof data[key] === 'object') {
        const rows = rowsFor(data[key], names);
        if (rows.length) return rows;
      }
    }
    return [];
  }

  function trainTitle(row, fallback = 'Train information') {
    const number = valueFor(row, ['trainNo', 'trainNumber', 'train_no', 'TrainNumber', 'TrainNo', 'TN']);
    const name = valueFor(row, ['trainName', 'train_name', 'TrainName', 'TNM', 'name']);
    return [number, name].filter(Boolean).join(' - ') || fallback;
  }

  function stationTitle(row) {
    const name = valueFor(row, ['stationName', 'station_name', 'StationName', 'stnName', 'stationFullName', 'SN', 'station', 'stn', 'name']);
    const code = valueFor(row, ['stationCode', 'station_code', 'StationCode', 'stnCode', 'SC', 'stn', 'code']);
    if (name && code) return `${name} (${code.toUpperCase()})`;
    if (name || code) return name || code.toUpperCase();
    if (row && typeof row === 'object') {
      const nested = valueFor(row, ['stationInfo', 'stationDetails']);
      if (nested) return nested;
      const nestedKey = Object.keys(row).find(key => ['station', 'stn'].includes(normalizedKey(key))
        && row[key] && typeof row[key] === 'object');
      if (nestedKey && row[nestedKey] !== row) return stationTitle(row[nestedKey]);
    }
    return '';
  }

  function appendSummary(container, row, fields) {
    const items = fields
      .map(([label, names]) => [label, valueFor(row, names)])
      .filter(([, value]) => value);
    if (!items.length) return false;
    const summary = document.createElement('div');
    summary.className = 'result-summary';
    items.forEach(([label, value]) => {
      const item = document.createElement('p');
      item.className = 'result-item';
      const name = document.createElement('span');
      name.textContent = label;
      const content = document.createElement('strong');
      content.textContent = value;
      item.append(name, content);
      summary.appendChild(item);
    });
    container.appendChild(summary);
    return true;
  }



  function displayValue(value) {
    const text = String(value || '').trim();
    return /^(?:\*\*UA\*\*|UA|--|-|n\/?a|not available|source)$/i.test(text) ? '' : text;
  }

  function shiftDate(value, days) {
    const date = new Date(`${value}T12:00:00`);
    date.setDate(date.getDate() + days);
    return localDateValue(date);
  }

  function shortDate(value) {
    const date = new Date(`${value}T12:00:00`);
    return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function appendRunDateTabs(container, selectedDate) {
    const nav = document.createElement('div');
    nav.className = 'run-date-tabs';
    nav.setAttribute('aria-label', 'Select train start date');
    [1, 0, -1, -2, -3, -4].forEach(offset => {
      const date = shiftDate(selectedDate, offset);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `run-date-tab${offset === 0 ? ' selected' : ''}`;
      button.dataset.runningDate = date;
      button.setAttribute('aria-pressed', String(offset === 0));
      button.textContent = shortDate(date);
      nav.appendChild(button);
    });
    container.appendChild(nav);
  }

  function appendCoachPosition(container, stop) {
    const order = valueFor(stop, ['departureCoachPosition']);
    const classes = valueFor(stop, ['departureCoachClass']);
    if (!order) return;
    const details = document.createElement('details');
    details.className = 'run-coach';
    const summary = document.createElement('summary');
    summary.textContent = 'Coach position';
    const content = document.createElement('p');
    content.textContent = order.split('-').filter(Boolean).join(' · ');
    details.append(summary, content);
    if (classes) {
      const classInfo = document.createElement('p');
      classInfo.textContent = `Coach classes: ${classes.split('-').filter(Boolean).join(' · ')}`;
      details.appendChild(classInfo);
    }
    container.appendChild(details);
  }





  // The railway writes a delay as "00:08", which reads like a time of day.
  function delayBadge(status) {
    const written = /^(\d{1,3}):(\d{2})$/.exec(status);
    if (!written) return { text: status, tone: /on\s*time/i.test(status) ? 'ok' : /delay|late/i.test(status) ? 'late' : '' };
    const minutes = Number(written[1]) * 60 + Number(written[2]);
    if (!minutes) return { text: 'On Time', tone: 'ok' };
    const length = [minutes >= 60 ? `${Math.floor(minutes / 60)} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ');
    return { text: `${length} late`, tone: minutes <= 5 ? 'ok' : 'late' };
  }

  function createRunningStopRow(item, index, currentCode, currentIndex) {
    const stop = item.station;
    const code = valueFor(stop, ['SC', 'stationCode', 'code']);
    const name = valueFor(stop, ['SN', 'stationName', 'name']) || `Station ${index + 1}`;
    const current = Boolean(currentCode && code.toUpperCase() === currentCode);
    const past = currentIndex >= 0 && index < currentIndex;
    const row = document.createElement('li');
    row.className = `run-stop${current ? ' is-current' : ''}${past ? ' is-past' : ''}${item.nonStopping ? ' is-nonstop' : ''}`;

    const marker = document.createElement('span');
    marker.className = 'run-stop-marker';
    marker.setAttribute('aria-hidden', 'true');
    const card = document.createElement('article');
    card.className = 'run-stop-card';

    const head = document.createElement('div');
    head.className = 'run-stop-head';
    const title = document.createElement('strong');
    title.textContent = `${name}${code ? ` (${code})` : ''}`;
    head.appendChild(title);
    if (item.nonStopping) {
      const tag = document.createElement('span');
      tag.className = 'run-tag';
      tag.textContent = 'Non-stopping';
      head.appendChild(tag);
    }
    if (current) {
      const tag = document.createElement('span');
      tag.className = 'run-tag current';
      tag.textContent = 'Current position';
      head.appendChild(tag);
    }

    const distance = displayValue(valueFor(stop, ['DIST', 'distance']));
    if (distance) {
      const km = document.createElement('span');
      km.className = 'run-distance';
      km.textContent = `${distance} km`;
      head.appendChild(km);
    }
    card.appendChild(head);

    const timing = document.createElement('div');
    timing.className = 'run-stop-times';
    [
      ['Arrival', ['STA', 'scheduledArrival'], ['ETA', 'actualArrival', 'expectedArrival'], ['DARR']],
      ['Departure', ['STD', 'scheduledDeparture'], ['ETD', 'actualDeparture', 'expectedDeparture'], ['DDEP']],
    ].forEach(([label, scheduledKeys, actualKeys, statusKeys]) => {
      const block = document.createElement('div');
      block.className = 'run-time';
      const nameEl = document.createElement('span');
      nameEl.textContent = label;
      const scheduled = displayValue(valueFor(stop, scheduledKeys));
      const actual = displayValue(valueFor(stop, actualKeys));
      const value = document.createElement('strong');
      const shown = scheduled || actual || '—';
      const parts = /^(\d{1,2}:\d{2})\s+(\S.*)$/.exec(shown);
      if (parts) {
        value.textContent = parts[1];
        const day = document.createElement('small');
        day.className = 'run-date';
        day.textContent = parts[2];
        value.appendChild(day);
      } else {
        value.textContent = shown;
      }
      block.append(nameEl, value);
      if (actual && actual !== scheduled) {
        const live = document.createElement('small');
        live.textContent = `Live: ${actual}`;
        block.appendChild(live);
      }
      const status = displayValue(valueFor(stop, statusKeys));
      if (status) {
        const badge = document.createElement('small');
        const { text, tone } = delayBadge(status);
        badge.className = 'run-time-status ' + tone;
        badge.textContent = text;
        block.appendChild(badge);
      }
      timing.appendChild(block);
    });
    card.appendChild(timing);

    const platform = displayValue(valueFor(stop, ['PF', 'platform', 'platformNumber']));
    if (platform) {
      const platformInfo = document.createElement('p');
      platformInfo.className = 'run-platform';
      platformInfo.textContent = `Platform ${platform}`;
      card.appendChild(platformInfo);
    }
    if (!item.nonStopping) appendCoachPosition(card, stop);
    row.append(marker, card);
    return row;
  }

  function appendNonStoppingGroup(track, items, startIndex, currentCode, currentIndex) {
    const endIndex = startIndex + items.length;
    const current = currentIndex >= startIndex && currentIndex < endIndex;
    const past = currentIndex >= 0 && endIndex <= currentIndex;
    const row = document.createElement('li');
    row.className = `run-stop run-stop-group${current ? ' is-current' : ''}${past ? ' is-past' : ''}`;

    const marker = document.createElement('span');
    marker.className = 'run-stop-marker';
    marker.setAttribute('aria-hidden', 'true');
    const card = document.createElement('article');
    card.className = 'run-stop-card';
    const dropdown = document.createElement('details');
    dropdown.className = 'run-nonstop-details';
    const summary = document.createElement('summary');
    const count = document.createElement('strong');
    count.className = 'run-nonstop-count';
    count.textContent = `${items.length} non-stopping station${items.length === 1 ? '' : 's'}${current ? ' · current position here' : ''}`;
    const preview = document.createElement('span');
    preview.className = 'run-nonstop-preview';
    preview.textContent = items.slice(0, 3).map((item, offset) => {
      const stop = item.station;
      const name = valueFor(stop, ['SN', 'stationName', 'name']) || `Station ${startIndex + offset + 1}`;
      const code = valueFor(stop, ['SC', 'stationCode', 'code']);
      return `${name}${code ? ` (${code})` : ''}`;
    }).join(' · ') + (items.length > 3 ? ` · +${items.length - 3} more` : '');
    summary.append(count, preview);

    const list = document.createElement('ol');
    list.className = 'run-nonstop-list';
    items.forEach((item, offset) => {
      list.appendChild(createRunningStopRow(item, startIndex + offset, currentCode, currentIndex));
    });
    dropdown.append(summary, list);
    card.appendChild(dropdown);
    row.append(marker, card);
    track.appendChild(row);
  }

  function appendRunningTimeline(container, data) {
    const stops = rowsFor(data, ['STNS', 'stations', 'stops', 'route']);
    if (!stops.length) return false;

    const currentCode = valueFor(data, ['LSTN']).toUpperCase();
    const route = [];
    stops.forEach(stop => {
      route.push({ station: stop, nonStopping: false });
      rowsFor(stop, ['WTTSTNS']).forEach(station => route.push({ station, nonStopping: true }));
    });
    const currentIndex = route.findIndex(item =>
      valueFor(item.station, ['SC', 'stationCode', 'code']).toUpperCase() === currentCode);

    const track = document.createElement('ol');
    track.className = 'run-timeline';
    const visibleRoute = route.slice(0, 250);
    for (let index = 0; index < visibleRoute.length;) {
      if (!visibleRoute[index].nonStopping) {
        track.appendChild(createRunningStopRow(visibleRoute[index], index, currentCode, currentIndex));
        index += 1;
        continue;
      }

      const startIndex = index;
      while (index < visibleRoute.length && visibleRoute[index].nonStopping) index += 1;
      appendNonStoppingGroup(track, visibleRoute.slice(startIndex, index), startIndex, currentCode, currentIndex);
    }
    container.appendChild(track);
    return true;
  }

  // What the banner may claim. "On time" is only said when NTES actually reports a delay figure.
  function runState(data) {
    const position = valueFor(data, ['CPOS', 'currentPosition']);
    if (Number(valueFor(data, ['ISCANCEL'])) > 0) return { tone: 'very-late', headline: 'Cancellation reported', moving: false };
    if (!position) return { tone: 'wait', headline: 'No live position for this date', moving: false };
    if (/yet to start/i.test(position)) return { tone: 'wait', headline: 'Not started yet', moving: false };

    const written = /Delay:\s*(\d{1,2}):(\d{2})/i.exec(position);
    const reported = valueFor(data, ['LDEL']);
    const minutes = written ? Number(written[1]) * 60 + Number(written[2])
      : /^-?\d+$/.test(reported) ? Number(reported) : null;
    const code = valueFor(data, ['LSTN']).toUpperCase();
    const arrived = /^arrived/i.test(position) && code !== '' && code === valueFor(data, ['DSTN']).toUpperCase();
    const verb = arrived ? 'Arrived' : 'Running';
    if (minutes === null) return { tone: 'wait', headline: arrived ? 'Arrived' : 'Running, delay not reported', moving: !arrived };
    if (minutes <= 5) return { tone: 'on-time', headline: `${verb} on time`, moving: !arrived };
    const length = [minutes >= 60 ? `${Math.floor(minutes / 60)} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ');
    return { tone: minutes <= 30 ? 'late' : 'very-late', headline: `${verb} ${length} late`, moving: !arrived };
  }

  // Big at-a-glance answer: how late the train is, where it is and what comes next.
  function buildRunHero(data) {
    const hero = document.createElement('section');
    hero.className = 'run-hero';
    const positionText = valueFor(data, ['CPOS', 'currentPosition']) || '';
    const state = runState(data);
    hero.dataset.tone = state.tone;
    const headline = document.createElement('strong');
    headline.className = 'run-hero-main';
    headline.textContent = state.headline;
    hero.appendChild(headline);

    const detail = document.createElement('span');
    detail.className = 'run-hero-detail';
    const clean = positionText.replace(/\(?\s*(?:Delay:\s*\d{1,2}:\d{2}|On Time)\s*\)?\s*$/i, '').trim();
    // The next station the train actually stops at (NTES's own next station can be a pass-through).
    const nextHalt = upcomingHalts(rowsFor(data, ['STNS']), valueFor(data, ['LSTN']))[0];
    const next = nextHalt ? (valueFor(nextHalt, ['SN']) || valueFor(nextHalt, ['SC'])) : '';
    detail.textContent = [clean, state.moving && next ? `Next stop: ${next}` : ''].filter(Boolean).join(' · ');
    hero.appendChild(detail);
    const notice = valueFor(data, ['EXCP']).replace(/^\[|\]$/g, '').replace(/\s+/g, ' ').trim();
    if (notice) {
      const alert = document.createElement('span');
      alert.className = 'run-hero-notice';
      alert.textContent = notice;
      hero.appendChild(alert);
    }
    const badge = document.createElement('span');
    badge.className = 'data-badge';
    badge.textContent = 'Live from NTES · may be delayed by a few minutes';
    hero.appendChild(badge);

    const number = valueFor(data, ['TN']);
    if (number) {
      const star = document.createElement('button');
      star.type = 'button';
      star.className = 'fav-star';
      const sync = () => {
        const on = isFavourite(number);
        star.setAttribute('aria-pressed', String(on));
        star.setAttribute('aria-label', on ? 'Remove from favourite trains' : 'Save as a favourite train');
        star.textContent = on ? '★' : '☆';
      };
      star.addEventListener('click', () => {
        toggleFavourite({ number, name: valueFor(data, ['TNM']) });
        sync();
      });
      sync();
      hero.appendChild(star);
    }
    return hero;
  }

  // ---- Favourite trains (kept in this browser only) ----
  const FAV_KEY = 'rail-journey-fav-trains-v1';
  function readFavourites() {
    try { const v = JSON.parse(localStorage.getItem(FAV_KEY)); return Array.isArray(v) ? v : []; } catch (error) { return []; }
  }
  function isFavourite(number) { return readFavourites().some(item => item.number === number); }
  function toggleFavourite(train) {
    let list = readFavourites();
    list = list.some(item => item.number === train.number)
      ? list.filter(item => item.number !== train.number)
      : [{ number: train.number, name: train.name || '' }, ...list].slice(0, 8);
    try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch (error) { /* optional */ }
    renderFavourites();
  }
  // One glass-card strip of favourite and recent trains, in the same style as Saved PNRs.
  const RECENT_KEY = 'rail-journey-recent-searches-v1';
  function readRecentTrains() {
    try {
      const data = JSON.parse(localStorage.getItem(RECENT_KEY)) || {};
      return (data.runningForm || []).map(item => (item.values && item.values.runningTrain) || '').filter(Boolean);
    } catch (error) { return []; }
  }
  function renderFavourites() {
    const box = $('savedTrains');
    box.replaceChildren();
    const favourites = readFavourites();
    const known = new Set(favourites.map(item => item.number));
    const recents = readRecentTrains()
      .map(text => /^\d{4,6}/.exec(text))
      .filter(Boolean)
      .map(match => match[0])
      .filter((number, index, all) => !known.has(number) && all.indexOf(number) === index)
      .map(number => ({ number, name: '', recent: true }));
    const items = [...favourites, ...recents].slice(0, 8);
    box.hidden = !items.length;
    if (!items.length) return;

    const head = document.createElement('div');
    head.className = 'hist-head';
    const title = document.createElement('span');
    title.textContent = 'Saved trains';
    head.appendChild(title);
    const list = document.createElement('div');
    list.className = 'hist-list';
    items.forEach(item => {
      const card = document.createElement('div');
      card.className = 'hist-item';
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'hist-pick';
      const number = document.createElement('span');
      number.className = 'hist-pnr';
      number.textContent = `${item.recent ? '' : '\u2605 '}${item.number}`;
      const sub = document.createElement('span');
      sub.className = 'hist-sub';
      sub.textContent = item.name || 'Recent search';
      pick.append(number, sub);
      pick.addEventListener('click', () => {
        fields.runningTrain.value = item.number;
        $('runningForm').requestSubmit();
      });
      card.appendChild(pick);
      list.appendChild(card);
    });
    box.append(head, list);
  }
  window.addEventListener('recents-updated', renderFavourites);

  // The results card and the copy button only appear once there is something to show.
  const resultsBox = $('runningResults');
  function syncResultVisibility() {
    const hasResults = resultsBox.children.length > 0;
    $('trainResults').hidden = !hasResults;
    $('resultTools').hidden = !hasResults;
  }
  new MutationObserver(syncResultVisibility).observe(resultsBox, { childList: true });
  syncResultVisibility();

  // How far the train has come: kilometres covered, total and percent (null when NTES gives no distances).
  function distanceCovered(data) {
    const halts = rowsFor(data, ['STNS']);
    if (!halts.length) return null;
    const lastHalt = halts[halts.length - 1];
    const total = Number(valueFor(data, ['TTLDIST'])) || Number(valueFor(lastHalt, ['DIST'])) || 0;
    if (!(total > 0)) return null;
    const code = String(valueFor(data, ['LSTN']) || '').toUpperCase();
    const destination = String(valueFor(data, ['DSTN']) || '').toUpperCase();
    const position = String(valueFor(data, ['CPOS']) || '').toLowerCase();
    let covered = 0;
    if (code && code === destination && position.startsWith('arrived')) covered = total;
    else if (code && !position.startsWith('yet to start')) {
      outer: for (const halt of halts) {
        if (String(halt.SC || '').toUpperCase() === code) { covered = Number(halt.DIST) || 0; break; }
        for (const station of rowsFor(halt, ['WTTSTNS'])) {
          if (String(station.SC || '').toUpperCase() === code) { covered = Number(station.DIST) || 0; break outer; }
        }
      }
    }
    covered = Math.max(0, Math.min(total, covered));
    return { covered, total, remaining: total - covered, percent: Math.round((covered / total) * 100) };
  }

  function appendProgress(container, data) {
    const progress = distanceCovered(data);
    if (!progress) return;
    const card = document.createElement('section');
    card.className = 'run-progress';
    const head = document.createElement('div');
    head.className = 'run-progress-head';
    const title = document.createElement('h3');
    title.textContent = 'Distance covered';
    const percent = document.createElement('strong');
    percent.textContent = `${progress.percent}%`;
    head.append(title, percent);
    const track = document.createElement('div');
    track.className = 'run-progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(progress.total));
    track.setAttribute('aria-valuenow', String(progress.covered));
    track.setAttribute('aria-label', `${progress.covered} of ${progress.total} kilometres covered`);
    const fill = document.createElement('span');
    fill.className = 'run-progress-fill';
    fill.style.width = `${progress.percent}%`;
    const marker = document.createElement('i');
    marker.className = 'run-progress-train';
    marker.style.left = `${Math.min(97, Math.max(3, progress.percent))}%`;
    marker.setAttribute('aria-hidden', 'true');
    track.append(fill, marker);
    const text = document.createElement('p');
    text.textContent = progress.covered >= progress.total
      ? `Journey complete \u00b7 ${progress.total} km`
      : `${progress.covered} km covered \u00b7 ${progress.remaining} km to go \u00b7 ${progress.total} km total`;
    card.append(head, track, text);
    container.appendChild(card);
  }

  // Halts that come after the train's current position (all halts if it has not started).
  function upcomingHalts(halts, currentCode) {
    if (!Array.isArray(halts)) return [];
    const code = String(currentCode || '').toUpperCase();
    let passed = -1;
    if (code) {
      halts.forEach((halt, index) => {
        const here = String(halt && halt.SC || '').toUpperCase() === code;
        const between = Array.isArray(halt && halt.WTTSTNS)
          && halt.WTTSTNS.some(station => String(station && station.SC || '').toUpperCase() === code);
        if (here || between) passed = index;
      });
    }
    return halts.slice(passed + 1);
  }

  function appendUpcoming(container, data) {
    const halts = rowsFor(data, ['STNS']);
    const upcoming = upcomingHalts(halts, valueFor(data, ['LSTN'])).slice(0, 5);
    const card = document.createElement('section');
    card.className = 'run-upcoming';
    const title = document.createElement('h3');
    title.textContent = 'Upcoming stations';
    card.appendChild(title);
    if (!upcoming.length) {
      const done = document.createElement('p');
      done.className = 'run-upcoming-empty';
      done.textContent = 'This train has reached its last station.';
      card.appendChild(done);
      container.appendChild(card);
      return;
    }
    const list = document.createElement('ol');
    upcoming.forEach((stop, index) => {
      const item = document.createElement('li');
      if (index === 0) item.className = 'is-next';
      const name = document.createElement('strong');
      const code = valueFor(stop, ['SC']);
      name.textContent = `${valueFor(stop, ['SN']) || code}${code ? ` (${code})` : ''}`;
      const times = document.createElement('span');
      times.className = 'run-upcoming-time';
      const expected = displayValue(valueFor(stop, ['ETA'])) || displayValue(valueFor(stop, ['STA']))
        || displayValue(valueFor(stop, ['ETD'])) || displayValue(valueFor(stop, ['STD']));
      const clock = /^(\d{1,2}:\d{2})/.exec(expected);
      times.textContent = clock ? clock[1] : expected || '\u2014';
      item.append(name, times);
      const platform = displayValue(valueFor(stop, ['PF']));
      if (platform) {
        const pf = document.createElement('small');
        pf.className = 'run-platform-tag';
        pf.textContent = `Platform ${platform}`;
        item.appendChild(pf);
      }
      const status = displayValue(valueFor(stop, ['DARR'])) || displayValue(valueFor(stop, ['DDEP']));
      if (status) {
        const badge = document.createElement('small');
        const { text, tone } = delayBadge(status);
        badge.className = 'run-time-status ' + tone;
        badge.textContent = text;
        item.appendChild(badge);
      }
      list.appendChild(item);
    });
    card.appendChild(list);
    container.appendChild(card);
  }

  function appendRunningResult(container, data, selectedDate) {
    syncShareArrival(data);
    const header = document.createElement('section');
    header.className = 'run-result-head';
    appendRunDateTabs(header, selectedDate);

    header.appendChild(buildRunHero(data));
    if (!rowsFor(data, ['STNS']).length) {
      // No run on this date: keep the date tabs so another day can be picked.
      container.appendChild(header);
      return false;
    }
    appendProgress(header, data);
    appendUpcoming(header, data);

    const summary = document.createElement('div');
    summary.className = 'run-summary';
    const start = document.createElement('div');
    const startLabel = document.createElement('span');
    startLabel.textContent = 'Start date';
    const startValue = document.createElement('strong');
    startValue.textContent = shortDate(selectedDate);
    start.append(startLabel, startValue);

    const current = document.createElement('div');
    current.className = 'run-current-summary';
    const position = document.createElement('strong');
    const positionText = valueFor(data, ['CPOS', 'currentPosition']) || 'Current position unavailable';
    const delayMatch = /\(?\s*Delay:\s*(\d{1,2}):(\d{2})\s*\)?/i.exec(positionText);
    position.textContent = delayMatch ? positionText.replace(delayMatch[0], '').trim() : positionText;
    current.appendChild(position);
    const updateText = valueFor(data, ['LUPDFULL', 'LASTUPD', 'LTIME']);
    if (updateText) {
      const updated = document.createElement('span');
      updated.textContent = `Last updated: ${updateText}`;
      current.appendChild(updated);
    }

    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.className = 'run-refresh';
    refresh.dataset.runningRefresh = 'true';
    AppIcons.setButton(refresh, 'refresh', 'Refresh');
    summary.append(start, current, refresh);
    header.appendChild(summary);

    const title = document.createElement('h3');
    title.className = 'run-train-title';
    title.textContent = trainTitle(data);
    header.appendChild(title);

    const route = document.createElement('div');
    route.className = 'run-route-summary';
    const source = document.createElement('strong');
    source.textContent = `${valueFor(data, ['SRCN', 'sourceStationName']) || valueFor(data, ['SRC'])} (${valueFor(data, ['SRC'])})`;
    const arrow = document.createElement('span');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '→';
    const destination = document.createElement('strong');
    destination.textContent = `${valueFor(data, ['DSTNN', 'destinationStationName']) || valueFor(data, ['DSTN'])} (${valueFor(data, ['DSTN'])})`;
    const totalDistance = displayValue(valueFor(data, ['TTLDIST', 'totalDistance']));
    route.append(source, arrow, destination);
    if (totalDistance) {
      const distance = document.createElement('span');
      distance.textContent = `${totalDistance} km`;
      route.appendChild(distance);
    }
    header.appendChild(route);
    container.appendChild(header);
    return appendRunningTimeline(container, data);
  }

  function appendEmpty(container, view) {
    const empty = document.createElement('p');
    empty.className = 'empty-result';
    const messages = {
      running: 'NTES has no running details for this train on this date. Try another date above.',
    };
    empty.textContent = messages[view] || 'No useful train information was found. Check your details and try again.';
    container.appendChild(empty);
  }

  function renderData(container, data, view, selectedDate) {
    container.replaceChildren();
    if (data === null || data === undefined || (Array.isArray(data) && data.length === 0)) {
      appendEmpty(container, view);
      return;
    }

    if (view === 'running') {
      if (!appendRunningResult(container, data, selectedDate)) appendEmpty(container, view);
      return;
    }

    appendEmpty(container, view);
  }

  function attachForm(formId, resultId, label, buildUrl, view) {
    $(formId).addEventListener('submit', event => {
      event.preventDefault();
      let url;
      try {
        url = buildUrl();
      } catch (error) {
        const result = $(resultId);
        liveRun = null;
        requestCounters[resultId] = (requestCounters[resultId] || 0) + 1; // drop a lookup still running
        announce(error.message);
        result.replaceChildren();
        const message = document.createElement('p');
        message.className = 'result-error';
        message.textContent = error.message;
        result.appendChild(message);
        return;
      }
      getData(url, resultId, label, typeof view === 'function' ? view() : view);
    });
  }

  // Tracking finds the run that matters now (no date). A date is only sent when the user picked another day.
  // The picked day belongs to one train: searching a different train goes back to its current run.
  function keepsPickedDay(previousTrain, nextTrain) {
    return !previousTrain || previousTrain === nextTrain;
  }
  function needsLookup(run, typed, tracked, chosenDate) {
    return !run || typed !== tracked || run.requestedDate !== chosenDate;
  }

  let dateChosen = false;
  let trackedTrain = '';
  ['input', 'change'].forEach(type => fields.runningDate.addEventListener(type, () => { dateChosen = true; }));
  attachForm('runningForm', 'runningResults', 'train position', () => {
    const trainNo = trainNumber(fields.runningTrain.value);
    if (!trainNo) throw new Error('Enter a valid train number of 4 to 6 digits, or search by name.');
    if (dateChosen && !keepsPickedDay(trackedTrain, trainNo)) {
      dateChosen = false;
      fields.runningDate.value = JourneyRules.indiaDate();
    }
    trackedTrain = trainNo;
    const query = new URLSearchParams({ mode: 'status' });
    if (dateChosen && fields.runningDate.value) query.set('date', fields.runningDate.value);
    return `/api/train/${encodeURIComponent(trainNo)}/live?${query}`;
  }, 'running');

  $('runningResults').addEventListener('click', event => {
    const dateButton = event.target.closest('button[data-running-date]');
    if (dateButton) {
      fields.runningDate.value = dateButton.dataset.runningDate;
      dateChosen = true;
      $('runningForm').requestSubmit();
      return;
    }
    if (event.target.closest('button[data-running-refresh]')) {
      // A different train or a newly picked day needs a full lookup; otherwise update in place.
      const typed = trainNumber(fields.runningTrain.value);
      if (needsLookup(liveRun, typed, trackedTrain, dateChosen ? fields.runningDate.value : null)) $('runningForm').requestSubmit();
      else refreshLive();
    }
  });



  // ---- Search box: suggestions by train number or name ----
  const suggestBox = $('trainSuggestions');
  let suggestItems = [];
  let suggestActive = -1;
  let suggestTimer;
  let suggestSequence = 0;

  async function fetchTrainSuggestions(query) {
    const response = await fetch(`/api/trains?q=${encodeURIComponent(query)}`);
    if (!response.ok) return [];
    const items = await response.json();
    return Array.isArray(items) ? items : [];
  }

  function closeSuggestions() {
    suggestSequence += 1; // ignore any search still in flight
    clearTimeout(suggestTimer);
    suggestBox.hidden = true;
    suggestBox.replaceChildren();
    suggestItems = [];
    suggestActive = -1;
    fields.runningTrain.setAttribute('aria-expanded', 'false');
    fields.runningTrain.removeAttribute('aria-activedescendant');
  }

  function chooseTrain(item) {
    fields.runningTrain.value = `${item.number} - ${item.name}`;
    closeSuggestions();
    lastAutoNumber = item.number;
    $('runningForm').requestSubmit();
  }

  function renderSuggestions(items) {
    suggestBox.replaceChildren();
    suggestItems = items.slice(0, 6);
    suggestActive = -1;
    if (!suggestItems.length) { closeSuggestions(); return; }
    suggestItems.forEach((item, index) => {
      const row = document.createElement('li');
      row.setAttribute('role', 'option');
      row.id = `trainOption${index}`;
      const number = document.createElement('strong');
      number.textContent = item.number;
      const name = document.createElement('span');
      name.textContent = item.name;
      row.append(number, name);
      // mousedown keeps focus in the box so the list does not close before the click lands
      row.addEventListener('mousedown', event => { event.preventDefault(); chooseTrain(item); });
      suggestBox.appendChild(row);
    });
    suggestBox.hidden = false;
    fields.runningTrain.setAttribute('aria-expanded', 'true');
  }

  function highlightSuggestion(index) {
    const rows = [...suggestBox.children];
    rows.forEach((row, i) => row.classList.toggle('active', i === index));
    suggestActive = index;
    if (rows[index]) fields.runningTrain.setAttribute('aria-activedescendant', rows[index].id);
  }

  // Typing a full five-digit number tracks the train straight away; names and partial numbers show suggestions.
  let lastAutoNumber = '';
  let nameSearch = 0;
  fields.runningTrain.addEventListener('input', () => {
    suggestSequence += 1;
    nameSearch += 1;
    clearTimeout(suggestTimer);
    const text = fields.runningTrain.value.trim();
    const query = text.split(/\s+-\s*/)[0];
    const number = trainNumber(text);
    if (number.length !== 5) lastAutoNumber = '';
    if (query.length < 2 || !navigator.onLine || /\s+-\s/.test(text)) { closeSuggestions(); return; }
    if (number.length === 5 && number !== lastAutoNumber) {
      lastAutoNumber = number;
      closeSuggestions();
      suggestTimer = setTimeout(() => $('runningForm').requestSubmit(), 300);
      return;
    }
    suggestTimer = setTimeout(async () => {
      if (query.length < 3) { closeSuggestions(); return; }
      const sequence = ++suggestSequence;
      try {
        const items = await fetchTrainSuggestions(query);
        if (sequence === suggestSequence && document.activeElement === fields.runningTrain) renderSuggestions(items);
      } catch (error) { if (sequence === suggestSequence) closeSuggestions(); }
    }, 250);
  });
  fields.runningTrain.addEventListener('keydown', event => {
    if (suggestBox.hidden) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); highlightSuggestion((suggestActive + 1) % suggestItems.length); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); highlightSuggestion((suggestActive - 1 + suggestItems.length) % suggestItems.length); }
    else if (event.key === 'Enter' && suggestActive >= 0) { event.preventDefault(); chooseTrain(suggestItems[suggestActive]); }
    else if (event.key === 'Escape') closeSuggestions();
  });
  fields.runningTrain.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement !== fields.runningTrain) closeSuggestions();
  }, 150));

  // Pressing Track with a name (no number) picks the best match first.
  $('runningForm').addEventListener('submit', async event => {
    const text = fields.runningTrain.value.trim();
    if (trainNumber(text) || text.length < 3) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const search = ++nameSearch;
    try {
      const matches = await fetchTrainSuggestions(text);
      if (search !== nameSearch || fields.runningTrain.value.trim() !== text) return;
      if (matches.length) { chooseTrain(matches[0]); return; }
    } catch (error) { /* falls through to the message below */ }
    if (search !== nameSearch || fields.runningTrain.value.trim() !== text) return;
    showMessage('No train matched that search. Check the number or name and try again.', true);
  }, true);
  $('copyTrainResults').addEventListener('click', copyTrainResults);
  $('shareArrival').addEventListener('click', () => { if (arrivalTrip) ShareArrival.open($('arrivalShare'), arrivalTrip); });

  renderFavourites();

  // The start date of the run NTES found, so the date and date tabs match it.
  function startDateFromRun(data) {
    const full = PickupRules.runDate(data && data.STD);
    if (full) return full.split('-').reverse().join('-');
    const first = rowsFor(data, ['STNS'])[0];
    const match = first && /(\d{1,2})-([A-Za-z]{3})/.exec(String(first.STD || first.ETD || ''));
    if (!match) return;
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const month = months.indexOf(match[2].toLowerCase());
    if (month < 0) return;
    const today = new Date(JourneyRules.indiaDate() + 'T12:00:00');
    let year = today.getFullYear();
    // A run that started in late December can be read in early January (and the reverse).
    if (month - today.getMonth() > 6) year -= 1;
    else if (today.getMonth() - month > 6) year += 1;
    return localDateValue(new Date(year, month, Number(match[1])));
  }
  // Arriving from the home box with ?train=12046 checks that train straight away.
  const requestedTrain = trainNumber(new URLSearchParams(window.location.search).get('train') || '');
  if (requestedTrain) {
    fields.runningTrain.value = requestedTrain;
    lastAutoNumber = requestedTrain;
    // A pickup link names the day its run started, as DD-MM-YYYY.
    const day = /^(\d{2})-(\d{2})-(\d{4})$/.exec(new URLSearchParams(window.location.search).get('date') || '');
    if (day) {
      fields.runningDate.value = `${day[3]}-${day[2]}-${day[1]}`;
      dateChosen = Boolean(fields.runningDate.value);
    }
    $('runningForm').requestSubmit();
  }
})();
