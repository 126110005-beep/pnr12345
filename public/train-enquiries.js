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
  dateIds.forEach(id => { $(id).value = localDateValue(new Date()); });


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
  let autoRunPending = false;

  async function getData(url, resultId, label, view) {
    const result = $(resultId);
    result.replaceChildren();
    const loading = document.createElement('p');
    loading.className = 'loading';
    loading.textContent = `Loading ${label}...`;
    result.appendChild(loading);
    showMessage('');
    const sequence = (requestCounters[resultId] = (requestCounters[resultId] || 0) + 1);
    try {
      const response = await fetch(url);
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload) throw new Error((payload && payload.error) || `Could not load ${label}. The service may be busy, so please try again.`);
      if (sequence !== requestCounters[resultId]) return; // a newer lookup replaced this one
      if (view === 'running' && autoRunPending) { autoRunPending = false; startDateFromRun(payload.data); }
      renderData(result, payload.data, view);
    } catch (error) {
      autoRunPending = false;
      if (sequence !== requestCounters[resultId]) return;
      const errorText = error instanceof TypeError
        ? `${label} could not be loaded. Try again later.`
        : error instanceof Error && error.message
          ? error.message
          : `${label} could not be loaded. Try again later.`;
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

  function createCard(title) {
    const card = document.createElement('article');
    card.className = 'result-card';
    const heading = document.createElement('h3');
    heading.textContent = title;
    card.appendChild(heading);
    return card;
  }

  function appendStops(container, rows, running = false) {
    const stops = rows.filter(row => row && typeof row === 'object');
    if (!stops.length) return;
    const list = document.createElement('ol');
    list.className = 'stop-list';
    stops.slice(0, 100).forEach((stop, index) => {
      const item = document.createElement('li');
      item.className = 'stop-row';
      const title = document.createElement('strong');
      title.textContent = stationTitle(stop) || `Stop ${index + 1}`;
      item.appendChild(title);
      const details = [];
      const addDetail = (label, value) => {
        if (value && !/^(?:source|destination|--|-|n\/?a|not available)$/i.test(value.trim())) {
          details.push(`${label}: ${value}`);
        }
      };
      if (running) {
        const actualArrival = valueFor(stop, ['actualArrival', 'actualArrivalTime', 'ata', 'arrivalActual']);
        const actualDeparture = valueFor(stop, ['actualDeparture', 'actualDepartureTime', 'atd', 'departureActual']);
        addDetail(actualArrival ? 'Arrived' : 'Expected arrival', actualArrival
          || valueFor(stop, ['expectedArrival', 'eta', 'scheduledArrival', 'sta', 'arrivalTime', 'arrival']));
        addDetail(actualDeparture ? 'Departed' : 'Expected departure', actualDeparture
          || valueFor(stop, ['expectedDeparture', 'etd', 'scheduledDeparture', 'std', 'departureTime', 'departure']));
        addDetail('Delay', valueFor(stop, ['delay', 'lateBy', 'delayTime']));
        addDetail('Platform', valueFor(stop, ['platform', 'platformNumber', 'pf']));
      } else {
        addDetail('Arrival', valueFor(stop, ['scheduledArrival', 'scheduleArrivalTime', 'sta', 'arrivalTime', 'arrival']));
        addDetail('Departure', valueFor(stop, ['scheduledDeparture', 'scheduleDepartureTime', 'std', 'departureTime', 'departure']));
        addDetail('Day', valueFor(stop, ['day', 'dayNumber', 'journeyDay']));
        addDetail('Halt', valueFor(stop, ['halt', 'haltTime', 'stopDuration']));
        addDetail('Distance', valueFor(stop, ['distance', 'distanceKm', 'km']));
      }
      if (details.length) {
        const text = document.createElement('span');
        text.className = 'stop-details';
        text.textContent = details.join(' · ');
        item.appendChild(text);
      }
      list.appendChild(item);
    });
    container.appendChild(list);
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
        badge.className = 'run-time-status ' + (/on\s*time/i.test(status) ? 'ok' : /delay|late/i.test(status) ? 'late' : '');
        badge.textContent = status;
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

  // Big at-a-glance answer: how late the train is, where it is and what comes next.
  function buildRunHero(data) {
    const hero = document.createElement('section');
    hero.className = 'run-hero';
    const positionText = valueFor(data, ['CPOS', 'currentPosition']) || '';
    const notStarted = /yet to start/i.test(positionText);
    const delayMatch = /Delay:\s*(\d{1,2}):(\d{2})/i.exec(positionText);
    const minutes = delayMatch ? Number(delayMatch[1]) * 60 + Number(delayMatch[2]) : Number(valueFor(data, ['LDEL'])) || 0;

    const headline = document.createElement('strong');
    headline.className = 'run-hero-main';
    const tone = notStarted ? 'wait' : minutes <= 5 ? 'on-time' : minutes <= 30 ? 'late' : 'very-late';
    hero.dataset.tone = tone;
    headline.textContent = notStarted ? 'Not started yet'
      : minutes <= 5 ? 'Running on time'
        : `Running ${[minutes >= 60 ? `${Math.floor(minutes / 60)} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ')} late`;
    hero.appendChild(headline);

    const detail = document.createElement('span');
    detail.className = 'run-hero-detail';
    const clean = positionText.replace(/\(?\s*Delay:\s*\d{1,2}:\d{2}\s*\)?/i, '').trim();
    // The next station the train actually stops at (NTES's own next station can be a pass-through).
    const nextHalt = upcomingHalts(rowsFor(data, ['STNS']), valueFor(data, ['LSTN']))[0];
    const next = nextHalt ? (valueFor(nextHalt, ['SN']) || valueFor(nextHalt, ['SC'])) : '';
    detail.textContent = [clean, !notStarted && next ? `Next stop: ${next}` : ''].filter(Boolean).join(' · ');
    hero.appendChild(detail);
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
      const status = displayValue(valueFor(stop, ['DARR'])) || displayValue(valueFor(stop, ['DDEP']));
      if (status) {
        const badge = document.createElement('small');
        badge.className = 'run-time-status ' + (/on\s*time/i.test(status) ? 'ok' : /delay|late/i.test(status) ? 'late' : '');
        badge.textContent = status;
        item.appendChild(badge);
      }
      list.appendChild(item);
    });
    card.appendChild(list);
    container.appendChild(card);
  }

  function appendRunningResult(container, data) {
    const selectedDate = fields.runningDate.value || localDateValue(new Date());
    const header = document.createElement('section');
    header.className = 'run-result-head';
    appendRunDateTabs(header, selectedDate);

    header.appendChild(buildRunHero(data));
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
    if (delayMatch) {
      const minutes = Number(delayMatch[1]) * 60 + Number(delayMatch[2]);
      const pill = document.createElement('span');
      pill.className = 'delay-pill ' + (minutes <= 5 ? 'on-time' : minutes <= 30 ? 'late' : 'very-late');
      pill.textContent = minutes <= 5 ? 'On time' : `Running ${minutes >= 60 ? `${Math.floor(minutes / 60)}h ` : ''}${minutes % 60} min late`;
      current.appendChild(pill);
    }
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
      running: 'Live running details are not available for this train.',
      route: 'No route stops were found for this train.',
    };
    empty.textContent = messages[view] || 'No useful train information was found. Check your details and try again.';
    container.appendChild(empty);
  }

  function renderData(container, data, view) {
    container.replaceChildren();
    if (data === null || data === undefined || (Array.isArray(data) && data.length === 0)) {
      appendEmpty(container, view);
      return;
    }

    if (view === 'running') {
      if (!appendRunningResult(container, data)) appendEmpty(container, view);
      return;
    }

    if (view === 'route') {
      const stops = rowsFor(data, ['schedule', 'stations', 'stops', 'route', 'stns', 'trainSchedule']);
      if (stops.length) {
        const title = trainTitle(data, '');
        if (title) container.appendChild(createCard(title));
        appendStops(container, stops);
      } else {
        const card = createCard(trainTitle(data));
        const hasDetails = appendSummary(card, data, [
          ['Arrival', ['arrivalTime', 'sta', 'arrival']],
          ['Departure', ['departureTime', 'std', 'departure']],
        ]);
        if (hasDetails) container.appendChild(card);
        else appendEmpty(container, view);
      }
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

  attachForm('runningForm', 'runningResults', 'running status', () => {
    const trainNo = trainNumber(fields.runningTrain.value);
    if (!trainNo) throw new Error('Enter a valid train number of 4 to 6 digits.');
    if (!fields.runningDate.value) throw new Error('Choose the journey date.');
    const query = new URLSearchParams({ mode: 'status', date: fields.runningDate.value });
    return `/api/train/${encodeURIComponent(trainNo)}/live?${query}`;
  }, 'running');

  $('runningResults').addEventListener('click', event => {
    const dateButton = event.target.closest('button[data-running-date]');
    if (dateButton) {
      fields.runningDate.value = dateButton.dataset.runningDate;
      $('runningForm').requestSubmit();
      return;
    }
    if (event.target.closest('button[data-running-refresh]')) {
      $('runningForm').requestSubmit();
    }
  });

  $('routeStations').addEventListener('click', () => {
    const trainNo = trainNumber(fields.runningTrain.value);
    if (!trainNo) {
      $('runningResults').replaceChildren();
      const error = document.createElement('p');
      error.className = 'result-error';
      error.textContent = 'Enter a valid train number of 4 to 6 digits.';
      $('runningResults').appendChild(error);
      return;
    }
    const query = new URLSearchParams({ mode: 'stations' });
    getData(`/api/train/${encodeURIComponent(trainNo)}/live?${query}`, 'runningResults', 'train route', 'route');
  });



  function suggestions(inputId, endpoint, kind) {
    let timer;
    $(inputId).addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const query = $(inputId).value.trim().split(/\s+-\s*/)[0];
        if (!query || (kind === 'train' && query.length < 2) || !navigator.onLine) return;
        try {
          const response = await fetch(`${endpoint}?q=${encodeURIComponent(query)}`);
          if (!response.ok) return;
          const items = await response.json();
          const list = $(`${kind}List`);
          list.replaceChildren();
          items.forEach(item => {
            const option = document.createElement('option');
            option.value = kind === 'station' ? `${item.code} - ${item.name}` : `${item.number} - ${item.name}`;
            list.appendChild(option);
          });
        } catch (error) {
          showMessage('Autocomplete is unavailable. Enter a station code or train number manually.', true);
        }
      }, 250);
    });
  }

  suggestions('runningTrain', '/api/trains', 'train');
  $('copyTrainResults').addEventListener('click', copyTrainResults);

  renderFavourites();

  // Typing a full train number shows its current position straight away, no date needed.
  let lastAutoNumber = '';
  function startDateFromRun(data) {
    const first = rowsFor(data, ['STNS'])[0];
    const match = first && /(\d{1,2})-([A-Za-z]{3})/.exec(String(first.STD || first.ETD || ''));
    if (!match) return;
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const month = months.indexOf(match[2].toLowerCase());
    if (month < 0) return;
    const today = new Date();
    let year = today.getFullYear();
    // A run that started in late December can be read in early January (and the reverse).
    if (month - today.getMonth() > 6) year -= 1;
    else if (today.getMonth() - month > 6) year += 1;
    fields.runningDate.value = localDateValue(new Date(year, month, Number(match[1])));
  }
  let autoTimer;
  fields.runningTrain.addEventListener('input', () => {
    clearTimeout(autoTimer);
    const number = trainNumber(fields.runningTrain.value);
    if (number.length !== 5 || number === lastAutoNumber) { if (number.length !== 5) lastAutoNumber = ''; return; }
    autoTimer = setTimeout(async () => {
      lastAutoNumber = number;
      autoRunPending = true;
      await getData(`/api/train/${encodeURIComponent(number)}/live?mode=status`, 'runningResults', 'current position', 'running');
      if (!$('trainResults').hidden) {
        const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        $('trainResults').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      }
    }, 300);
  });

  // Arriving from the home box with ?train=12046 checks that train straight away.
  const requestedTrain = trainNumber(new URLSearchParams(window.location.search).get('train') || '');
  if (requestedTrain) {
    fields.runningTrain.value = requestedTrain;
    $('runningForm').requestSubmit();
  }
})();
