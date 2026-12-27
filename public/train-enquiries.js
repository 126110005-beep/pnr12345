(() => {
  const $ = id => document.getElementById(id);
  const dateIds = ['betweenDate', 'runningDate'];
  const fields = {
    betweenFrom: $('betweenFrom'),
    betweenTo: $('betweenTo'),
    betweenDate: $('betweenDate'),
    scheduleTrain: $('scheduleTrain'),
    runningTrain: $('runningTrain'),
    runningDate: $('runningDate'),
    liveStationCode: $('liveStationCode'),
    liveStationTo: $('liveStationTo'),
    stationCode: $('stationCode'),
    exceptionTrain: $('exceptionTrain'),
  };

  function localDateValue(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  dateIds.forEach(id => { $(id).value = localDateValue(new Date()); });

  function stationCode(value) {
    const first = String(value || '').trim().split(/\s+-\s*/)[0];
    return /^[A-Za-z0-9]{1,6}$/.test(first) ? first.toUpperCase() : '';
  }

  function trainNumber(value) {
    const first = String(value || '').trim().split(/\s+-\s*/)[0].replace(/\D/g, '');
    return /^\d{4,6}$/.test(first) ? first : '';
  }

  function showMessage(message, isError = false) {
    $('pageMessage').textContent = message || '';
    $('pageMessage').classList.toggle('error', isError);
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

  async function getData(url, resultId, label, view) {
    const result = $(resultId);
    result.replaceChildren();
    const loading = document.createElement('p');
    loading.className = 'loading';
    loading.textContent = `Loading ${label}...`;
    result.appendChild(loading);
    showMessage('');
    try {
      const response = await fetch(url);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || `Could not load ${label}.`);
      renderData(result, payload.data, view);
    } catch (error) {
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
    const name = valueFor(row, ['stationName', 'station_name', 'StationName', 'stnName', 'stationFullName', 'station', 'stn', 'name']);
    const code = valueFor(row, ['stationCode', 'station_code', 'StationCode', 'stnCode', 'stn', 'code']);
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

  const trainFields = [
    ['From', ['SourceName', 'FromStationName', 'sourceStationName', 'fromStationName', 'sourceStation', 'fromStation', 'fromName', 'Source', 'source', 'from']],
    ['Departure', ['DepTimeFrom', 'sourceStationTime', 'fromStationTime', 'departureTime', 'sourceDepartureTime', 'STD', 'std', 'departure']],
    ['To', ['ToStationName', 'DestinationName', 'destinationStationName', 'toStationName', 'destinationStation', 'toStation', 'toName', 'Destination', 'destination', 'to']],
    ['Arrival', ['ArrTimeTo', 'destinationStationTime', 'toStationTime', 'arrivalTime', 'destinationArrivalTime', 'STA', 'sta', 'arrival']],
    ['Journey time', ['TravelTime', 'journeyDuration', 'duration', 'travelTime', 'timeTaken']],
    ['Runs on', ['DayOfRun', 'DaysOfRun', 'dayOfRun', 'runDays', 'runsOn']],
    ['Train type', ['TrainTypeDesc', 'TrainType']],
    ['Classes', ['ClassOfTravel']],
  ];

  const betweenTrainFields = [
    ['From', ['FromStationName', 'FromStation', 'SourceName', 'Source']],
    ['Departure', ['DepTimeFrom', 'sourceStationTime', 'fromStationTime', 'departureTime', 'sourceDepartureTime', 'STD', 'std', 'departure']],
    ['To', ['ToStationName', 'ToStation', 'DestinationName', 'Destination']],
    ['Arrival', ['ArrTimeTo', 'destinationStationTime', 'toStationTime', 'arrivalTime', 'destinationArrivalTime', 'STA', 'sta', 'arrival']],
    ['Journey time', ['TravelTime', 'journeyDuration', 'duration', 'travelTime', 'timeTaken']],
    ['Runs on', ['DayOfRun', 'DaysOfRun', 'dayOfRun', 'runDays', 'runsOn']],
    ['Train type', ['TrainTypeDesc', 'TrainType']],
    ['Classes', ['ClassOfTravel']],
  ];

  function appendTrainCard(container, row, index, fields) {
    const card = createCard(trainTitle(row, `Train ${index + 1}`));
    appendSummary(card, row, fields);
    container.appendChild(card);
    return card;
  }

  // Compact trip card for "trains between stations": times, duration, run days and classes.
  function appendBetweenCard(container, row, index) {
    const card = document.createElement('article');
    card.className = 'result-card trip-card';
    const heading = document.createElement('h3');
    heading.textContent = trainTitle(row, `Train ${index + 1}`);
    card.appendChild(heading);

    const type = displayValue(valueFor(row, ['TrainTypeDesc', 'TrainType']));
    if (type) {
      const badge = document.createElement('span');
      badge.className = 'trip-type';
      badge.textContent = type;
      card.appendChild(badge);
    }

    const times = document.createElement('div');
    times.className = 'trip-times';
    const end = (time, name, code, align) => {
      const box = document.createElement('div');
      box.className = 'trip-end ' + align;
      const t = document.createElement('strong');
      t.textContent = time || '\u2014';
      const s = document.createElement('span');
      s.textContent = [name, code && code !== name ? `(${code})` : ''].filter(Boolean).join(' ');
      box.append(t, s);
      return box;
    };
    const duration = document.createElement('div');
    duration.className = 'trip-duration';
    const length = document.createElement('span');
    length.textContent = displayValue(valueFor(row, ['TravelTime', 'journeyDuration', 'duration', 'travelTime', 'timeTaken'])) || '';
    const line = document.createElement('i');
    line.setAttribute('aria-hidden', 'true');
    duration.append(length, line);
    times.append(
      end(valueFor(row, ['DepTimeFrom', 'departureTime', 'STD', 'std']), valueFor(row, ['FromStationName', 'SourceName']), valueFor(row, ['FromStation', 'Source']), 'start'),
      duration,
      end(valueFor(row, ['ArrTimeTo', 'arrivalTime', 'STA', 'sta']), valueFor(row, ['ToStationName', 'DestinationName']), valueFor(row, ['ToStation', 'Destination']), 'finish'),
    );
    card.appendChild(times);

    const runs = valueFor(row, ['DayOfRun', 'DaysOfRun', 'dayOfRun', 'runDays', 'runsOn']);
    if (runs) {
      const days = document.createElement('div');
      days.className = 'trip-days';
      days.setAttribute('aria-label', 'Runs on ' + runs);
      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach(day => {
        const chip = document.createElement('span');
        chip.textContent = day.charAt(0);
        chip.title = day;
        if (/daily/i.test(runs) || runs.toLowerCase().includes(day.toLowerCase())) chip.className = 'on';
        days.appendChild(chip);
      });
      card.appendChild(days);
    }

    const classes = valueFor(row, ['ClassOfTravel']).split(/[,\s]+/).filter(Boolean);
    if (classes.length) {
      const list = document.createElement('div');
      list.className = 'trip-classes';
      classes.forEach(name => {
        const chip = document.createElement('span');
        chip.textContent = name;
        list.appendChild(chip);
      });
      card.appendChild(list);
    }
    container.appendChild(card);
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

  function appendCoachDiagram(container, data) {
    const order = valueFor(data, ['CoachPosition', 'departureCoachPosition']);
    const classes = valueFor(data, ['CoachClass', 'departureCoachClass']);
    if (!order) {
      appendEmpty(container, 'coach');
      return;
    }
    const coaches = order.split('-').filter(Boolean);
    const classList = classes.split('-').filter(Boolean);
    const card = createCard(trainTitle(data));
    const direction = document.createElement('p');
    direction.className = 'coach-direction';
    direction.textContent = 'Front / engine';
    card.appendChild(direction);
    const diagram = document.createElement('ol');
    diagram.className = 'coach-diagram';
    coaches.forEach((coach, index) => {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = coach;
      item.appendChild(name);
      if (classList[index]) {
        const type = document.createElement('span');
        type.textContent = classList[index];
        item.appendChild(type);
      }
      diagram.appendChild(item);
    });
    card.appendChild(diagram);
    const rear = document.createElement('p');
    rear.className = 'coach-direction rear';
    rear.textContent = 'Rear / guard';
    card.appendChild(rear);
    container.appendChild(card);
  }

  function appendScheduleResult(container, data) {
    const header = createCard(trainTitle(data));
    appendSummary(header, data, [
      ['From', ['SourceName', 'Source']],
      ['To', ['DestinationName', 'Destination']],
      ['Runs', ['DaysOfRun']],
      ['Duration', ['TravelTime']],
      ['Train type', ['TrainTypeDesc', 'TrainType']],
      ['Classes', ['ClassOfTravel']],
      ['Schedule valid from', ['ValidFrom']],
    ]);
    container.appendChild(header);
    const stops = rowsFor(data, ['stations', 'schedule', 'stops', 'route']);
    if (!stops.length) {
      appendEmpty(container, 'schedule');
      return;
    }
    const label = document.createElement('p');
    label.className = 'result-meta';
    label.textContent = `${stops.length} scheduled stations · Distance in km · Times are scheduled`;
    container.appendChild(label);
    appendStops(container, stops);
  }

  function appendStationBoard(container, data) {
    const station = createCard(`${valueFor(data, ['StationName', 'stationName']) || 'Station'} (${valueFor(data, ['Station', 'stationCode'])})`);
    appendSummary(station, data, [
      ['Enquiry window', ['NextHr']],
      ['Trains listed', ['TotalTrains']],
      ['Destination filter', ['ToStationName', 'ToStation']],
    ]);
    const alert = valueFor(data, ['AlertMsg']);
    if (alert) {
      const note = document.createElement('p');
      note.className = 'run-alert';
      note.textContent = alert;
      station.appendChild(note);
    }
    container.appendChild(station);
    const trains = rowsFor(data, ['TrainsAtStation', 'trains', 'results', 'trainList', 'items']);
    if (!trains.length) {
      appendEmpty(container, 'station-board');
      return;
    }
    trains.slice(0, 100).forEach((train, index) => {
      const card = appendTrainCard(container, train, index, [
        ['From', ['SourceName', 'Source']],
        ['To', ['DestinationName', 'Destination']],
        ['Start date', ['StartDate']],
        ['Scheduled arrival', ['STA']],
        ['Expected arrival', ['ETA']],
        ['Scheduled departure', ['STD']],
        ['Expected departure', ['ETD']],
        ['Arrival delay', ['DelayArr']],
        ['Departure delay', ['DelayDep']],
        ['Platform', ['Platform']],
      ]);
      const flags = [];
      if (Number(valueFor(train, ['Cancel'])) === 1) flags.push('Cancelled');
      if (Number(valueFor(train, ['Diverted'])) === 1) flags.push('Diverted');
      if (Number(valueFor(train, ['SrcChange'])) === 1 || Number(valueFor(train, ['DstnChange'])) === 1) flags.push('Route changed');
      if (flags.length) {
        const status = document.createElement('p');
        status.className = 'run-alert';
        status.textContent = flags.join(' · ');
        card.appendChild(status);
      }
      const actions = document.createElement('div');
      actions.className = 'result-actions';
      [
        ['running', 'Running status'],
        ['schedule', 'Train schedule'],
        ['coach', 'Coach position'],
      ].forEach(([action, label]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.action = action;
        button.dataset.train = valueFor(train, ['TrainNumber']);
        button.dataset.startDate = valueFor(train, ['StartDate']);
        const icon = action === 'running' ? 'train' : action === 'schedule' ? 'calendar' : 'route';
        AppIcons.setButton(button, icon, label);
        actions.appendChild(button);
      });
      card.appendChild(actions);
    });
    if (trains.length > 100) {
      const more = document.createElement('p');
      more.className = 'result-meta';
      more.textContent = `Showing 100 of ${trains.length} trains.`;
      container.appendChild(more);
    }
  }

  function appendTrainInstances(container, data) {
    const card = createCard(trainTitle(data));
    appendSummary(card, data, [
      ['From', ['SrcName', 'Src']],
      ['To', ['DstnName', 'Dstn']],
    ]);
    container.appendChild(card);
    const instances = rowsFor(data, ['vInstanceList', 'instances', 'trains']);
    if (!instances.length) {
      appendEmpty(container, 'exceptions');
      return;
    }
    instances.forEach(instance => {
      const item = createCard(valueFor(instance, ['startDate']) || 'Train instance');
      const position = valueFor(instance, ['trainPosition']);
      if (position) {
        const status = document.createElement('p');
        status.className = 'current-position';
        status.textContent = position;
        item.appendChild(status);
      }
      const exception = valueFor(instance, ['excpMsg']);
      const message = document.createElement('p');
      message.className = exception ? 'run-alert' : 'instance-status';
      message.textContent = exception || (Number(valueFor(instance, ['trainStatus'])) === 0
        ? 'No exception reported · Yet to start'
        : Number(valueFor(instance, ['trainStatus'])) === 2
          ? 'No exception reported · Journey completed'
          : 'No exception reported · Train running');
      item.appendChild(message);
      container.appendChild(item);
    });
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
        badge.className = 'run-time-status';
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

  function appendRunningResult(container, data) {
    const selectedDate = fields.runningDate.value || localDateValue(new Date());
    const header = document.createElement('section');
    header.className = 'run-result-head';
    appendRunDateTabs(header, selectedDate);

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
      'station-board': 'No trains are listed for this station right now.',
      'station-details': 'Station details are unavailable.',
      coach: 'Coach position is not available for this train.',
      running: 'Live running details are not available for this train.',
      route: 'No route stops were found for this train.',
      schedule: 'No schedule stops were found for this train.',
      between: 'No trains were found. Check the stations and journey date.',
    };
    empty.textContent = messages[view] || 'No useful train information was found. Check your details and try again.';
    container.appendChild(empty);
  }

  function renderDataBase(container, data, view) {
    container.replaceChildren();
    if (data === null || data === undefined || (Array.isArray(data) && data.length === 0)) {
      appendEmpty(container, view);
      return;
    }

    if (view === 'coach') {
      appendCoachDiagram(container, data);
      return;
    }

    if (view === 'station-details') {
      const card = createCard('Station details');
      const hasDetails = appendSummary(card, data, [
        ['Station code', ['stationCode', 'station_code', 'code']],
        ['Station', ['stationName', 'station_name', 'name']],
      ]);
      if (hasDetails) container.appendChild(card);
      else appendEmpty(container, view);
      return;
    }

    if (view === 'running') {
      if (!appendRunningResult(container, data)) appendEmpty(container, view);
      return;
    }

    if (view === 'schedule') {
      appendScheduleResult(container, data);
      return;
    }

    if (view === 'exceptions') {
      appendTrainInstances(container, data);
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

    if (view === 'station-board') {
      appendStationBoard(container, data);
      return;
    }

    const rows = rowsFor(data, ['trains', 'results', 'trainList', 'items']);
    const fields = view === 'between' ? betweenTrainFields : trainFields;
    const objects = rows.filter(row => row && typeof row === 'object');
    if (objects.length) {
      objects.slice(0, 100).forEach((row, index) => {
        if (view === 'between') appendBetweenCard(container, row, index);
        else appendTrainCard(container, row, index, fields);
      });
      if (objects.length > 100) {
        const more = document.createElement('p');
        more.className = 'result-meta';
        more.textContent = `Showing 100 of ${objects.length} trains.`;
        container.appendChild(more);
      }
    } else if (typeof data === 'object' && !Array.isArray(data)) {
      const card = createCard(trainTitle(data, 'Enquiry result'));
      appendSummary(card, data, fields);
      if (card.querySelector('.result-summary')) container.appendChild(card);
      else appendEmpty(container, view);
    } else {
      appendEmpty(container, view);
    }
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

  attachForm('betweenForm', 'betweenResults', 'trains', () => {
    const from = stationCode(fields.betweenFrom.value);
    const to = stationCode(fields.betweenTo.value);
    if (!from || !to || from === to) throw new Error('Choose two different stations from the suggestions or enter valid station codes.');
    const query = new URLSearchParams({ from, to, date: fields.betweenDate.value });
    return `/api/trains-between?${query}`;
  }, 'between');

  attachForm('scheduleForm', 'scheduleResults', 'train schedule', () => {
    const trainNo = trainNumber(fields.scheduleTrain.value);
    if (!trainNo) throw new Error('Enter a valid train number of 4 to 6 digits.');
    return `/api/train/${encodeURIComponent(trainNo)}/schedule`;
  }, 'schedule');

  $('coachButton').addEventListener('click', () => {
    const trainNo = trainNumber(fields.scheduleTrain.value);
    if (!trainNo) {
      $('scheduleResults').replaceChildren();
      const error = document.createElement('p');
      error.className = 'result-error';
      error.textContent = 'Enter a valid train number of 4 to 6 digits.';
      $('scheduleResults').appendChild(error);
      return;
    }
    getData(`/api/train/${encodeURIComponent(trainNo)}/coach-position`, 'scheduleResults', 'coach position', 'coach');
  });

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

  attachForm('liveStationForm', 'liveStationResults', 'live station board', () => {
    const code = stationCode(fields.liveStationCode.value);
    const toCode = fields.liveStationTo.value ? stationCode(fields.liveStationTo.value) : '';
    if (!code) throw new Error('Choose a station suggestion or enter a valid station code.');
    if (fields.liveStationTo.value && !toCode) throw new Error('Enter a valid destination station code.');
    const hours = document.querySelector('input[name="liveHours"]:checked').value;
    const query = new URLSearchParams({ mode: 'live', hours });
    if (toCode) query.set('to', toCode);
    return `/api/station/${encodeURIComponent(code)}?${query}`;
  }, 'station-board');

  $('clearLiveStation').addEventListener('click', () => {
    fields.liveStationCode.value = '';
    fields.liveStationTo.value = '';
    document.querySelector('input[name="liveHours"][value="4"]').checked = true;
    $('liveStationResults').replaceChildren();
  });

  $('swapStations').addEventListener('click', () => {
    const from = fields.betweenFrom.value;
    fields.betweenFrom.value = fields.betweenTo.value;
    fields.betweenTo.value = from;
  });
  $('clearBetween').addEventListener('click', () => {
    fields.betweenFrom.value = '';
    fields.betweenTo.value = '';
    $('betweenResults').replaceChildren();
  });

  $('exceptionForm').addEventListener('submit', event => {
    event.preventDefault();
    const trainNo = trainNumber(fields.exceptionTrain.value);
    if (!trainNo) {
      $('exceptionResults').replaceChildren();
      const message = document.createElement('p');
      message.className = 'result-error';
      message.textContent = 'Enter a valid train number of 4 to 6 digits.';
      $('exceptionResults').appendChild(message);
      return;
    }
    getData(`/api/train/${encodeURIComponent(trainNo)}/details`, 'exceptionResults', 'train instances and exceptions', 'exceptions');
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

  attachForm('stationForm', 'stationResults', 'station information', () => {
    const code = stationCode(fields.stationCode.value);
    if (!code) throw new Error('Choose a station suggestion or enter a valid station code.');
    const query = new URLSearchParams({ mode: $('stationMode').value });
    return `/api/station/${encodeURIComponent(code)}?${query}`;
  }, () => $('stationMode').value === 'live' ? 'station-board' : 'station-details');

  function goTo(id) {
    if (window.TrainTabs) window.TrainTabs.show(id);
    else $(id).scrollIntoView({ behavior: 'smooth' });
  }

  function selectTrainAndNavigate(trainNo, section) {
    if (section === 'schedule') {
      fields.scheduleTrain.value = trainNo;
      goTo('schedule');
      $('scheduleForm').requestSubmit();
    } else {
      fields.runningTrain.value = trainNo;
      goTo('running');
      $('runningForm').requestSubmit();
    }
  }

  $('betweenResults').addEventListener('click', event => {
    const button = event.target.closest('button[data-train]');
    if (!button) return;
    const trainNo = button.dataset.train;
    if (button.dataset.action === 'schedule') selectTrainAndNavigate(trainNo, 'schedule');
    if (button.dataset.action === 'running') selectTrainAndNavigate(trainNo, 'running');
  });

  $('liveStationResults').addEventListener('click', event => {
    const button = event.target.closest('button[data-train]');
    if (!button) return;
    const trainNo = button.dataset.train;
    if (button.dataset.action === 'schedule' || button.dataset.action === 'coach') {
      fields.scheduleTrain.value = trainNo;
      goTo('schedule');
      if (button.dataset.action === 'coach') $('coachButton').click();
      else $('scheduleForm').requestSubmit();
      return;
    }
    if (button.dataset.action === 'running') {
      fields.runningTrain.value = trainNo;
      const startDate = new Date(button.dataset.startDate || '');
      if (!Number.isNaN(startDate.getTime())) fields.runningDate.value = localDateValue(startDate);
      goTo('running');
      $('runningForm').requestSubmit();
    }
  });

  function renderData(container, data, view) {
    renderDataBase(container, data, view);
    if (view !== 'between') return;
    const cards = Array.from(container.querySelectorAll('.result-card')).filter(card => card.querySelector('h3'));
    const rows = rowsFor(data, ['trains', 'results', 'trainList', 'items'])
      .filter(row => row && typeof row === 'object');
    rows.slice(0, cards.length).forEach((row, index) => {
      const trainNo = trainNumber(valueFor(row, ['trainNo', 'trainNumber', 'train_no', 'TrainNumber']));
      if (!trainNo) return;
      const actions = document.createElement('div');
      actions.className = 'result-actions';
      [
        ['schedule', 'View schedule'],
        ['running', 'Running status'],
      ].forEach(([action, label]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.action = action;
        button.dataset.train = trainNo;
        const icon = action === 'running' ? 'train' : 'calendar';
        AppIcons.setButton(button, icon, label);
        actions.appendChild(button);
      });
      cards[index].appendChild(actions);
    });
  }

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

  suggestions('betweenFrom', '/api/stations', 'station');
  suggestions('betweenTo', '/api/stations', 'station');
  suggestions('stationCode', '/api/stations', 'station');
  suggestions('scheduleTrain', '/api/trains', 'train');
  suggestions('runningTrain', '/api/trains', 'train');
  suggestions('exceptionTrain', '/api/trains', 'train');
  $('copyTrainResults').addEventListener('click', copyTrainResults);
})();
