(() => {
  const $ = id => document.getElementById(id);
  const dateIds = ['betweenDate', 'runningDate', 'fareDate'];
  const fields = {
    betweenFrom: $('betweenFrom'),
    betweenTo: $('betweenTo'),
    betweenDate: $('betweenDate'),
    scheduleTrain: $('scheduleTrain'),
    runningTrain: $('runningTrain'),
    runningDate: $('runningDate'),
    runningFrom: $('runningFrom'),
    stationCode: $('stationCode'),
    fareFrom: $('fareFrom'),
    fareTo: $('fareTo'),
    fareTrain: $('fareTrain'),
    fareClass: $('fareClass'),
    fareQuota: $('fareQuota'),
    fareDate: $('fareDate'),
  };

  function localDateValue(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  dateIds.forEach(id => { $(id).value = localDateValue(new Date()); });

  function stationCode(value) {
    const first = String(value || '').trim().split(/\s+-\s*/)[0];
    return /^[A-Za-z0-9]{2,6}$/.test(first) ? first.toUpperCase() : '';
  }

  function trainNumber(value) {
    const first = String(value || '').trim().split(/\s+-\s*/)[0].replace(/\D/g, '');
    return /^\d{4,6}$/.test(first) ? first : '';
  }

  function showMessage(message, isError = false) {
    $('pageMessage').textContent = message || '';
    $('pageMessage').classList.toggle('error', isError);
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
    const number = valueFor(row, ['trainNo', 'trainNumber', 'train_no', 'TrainNumber', 'TN']);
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
    ['From', ['sourceStationName', 'fromStationName', 'sourceStation', 'fromStation', 'fromName', 'source', 'from']],
    ['Departure', ['sourceStationTime', 'fromStationTime', 'departureTime', 'sourceDepartureTime', 'std', 'departure']],
    ['To', ['destinationStationName', 'toStationName', 'destinationStation', 'toStation', 'toName', 'destination', 'to']],
    ['Arrival', ['destinationStationTime', 'toStationTime', 'arrivalTime', 'destinationArrivalTime', 'sta', 'arrival']],
    ['Journey time', ['journeyDuration', 'duration', 'travelTime', 'timeTaken']],
    ['Runs on', ['daysOfRun', 'dayOfRun', 'runDays', 'runsOn']],
  ];

  function appendTrainCard(container, row, index, fields) {
    const card = createCard(trainTitle(row, `Train ${index + 1}`));
    appendSummary(card, row, fields);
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
      const card = createCard(trainTitle(data));
      const hasCoachInfo = appendSummary(card, data, [
        ['Coach order', ['coachPosition', 'coachOrder', 'departureCoachPosition']],
        ['Coach type', ['coachClass', 'departureCoachClass', 'class']],
      ]);
      if (hasCoachInfo) container.appendChild(card);
      else appendEmpty(container, view);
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
      const status = valueFor(data, ['currentPosition', 'currentPos', 'cpos', 'currentStatus', 'status']);
      if (!status) {
        appendEmpty(container, view);
        return;
      }
      const card = createCard(trainTitle(data));
      const position = document.createElement('p');
      position.className = 'current-position';
      position.textContent = status;
      card.appendChild(position);
      const currentStation = valueFor(data, ['currentStation', 'lastStation', 'stationName']);
      const nextStation = valueFor(data, ['nextStation', 'nextStationName']);
      const summary = {};
      if (currentStation && !status.toLowerCase().includes(currentStation.toLowerCase())) {
        summary.currentStation = currentStation;
      }
      if (nextStation) summary.nextStation = nextStation;
      appendSummary(card, summary, [
        ['At station', ['currentStation']],
        ['Next station', ['nextStation']],
      ]);
      container.appendChild(card);
      return;
    }

    if (view === 'schedule' || view === 'route') {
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

    const stationBoard = view === 'station-board';
    const rows = rowsFor(data, ['trains', 'results', 'trainList', 'items']);
    const objects = rows.filter(row => row && typeof row === 'object');
    if (objects.length) {
      objects.slice(0, 100).forEach((row, index) => {
        appendTrainCard(container, row, index, stationBoard ? [
          ['From', ['sourceStationName', 'fromStationName', 'origin', 'from']],
          ['To', ['destinationStationName', 'toStationName', 'destination', 'to']],
          ['Arrival', ['expectedArrival', 'arrivalTime', 'eta', 'sta']],
          ['Departure', ['expectedDeparture', 'departureTime', 'etd', 'std']],
          ['Platform', ['platform', 'platformNumber', 'pf']],
          ['Status', ['trainStatus', 'status', 'currentStatus']],
          ['Delay', ['delay', 'lateBy', 'delayTime']],
        ] : trainFields);
      });
      if (objects.length > 100) {
        const more = document.createElement('p');
        more.className = 'result-meta';
        more.textContent = `Showing 100 of ${objects.length} trains.`;
        container.appendChild(more);
      }
    } else if (typeof data === 'object' && !Array.isArray(data)) {
      const card = createCard(trainTitle(data, 'Enquiry result'));
      appendSummary(card, data, trainFields);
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
    const from = stationCode(fields.runningFrom.value);
    if (!trainNo) throw new Error('Enter a valid train number of 4 to 6 digits.');
    if (!fields.runningDate.value) throw new Error('Choose the journey date.');
    if (fields.runningFrom.value && !from) throw new Error('Enter a valid station code.');
    const query = new URLSearchParams({ mode: 'status', date: fields.runningDate.value });
    if (from) query.set('from', from);
    return `/api/train/${encodeURIComponent(trainNo)}/live?${query}`;
  }, 'running');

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

  $('stationMode').addEventListener('change', () => {
    $('radiusField').hidden = $('stationMode').value !== 'nearby';
  });
  attachForm('stationForm', 'stationResults', 'station information', () => {
    const code = stationCode(fields.stationCode.value);
    if (!code) throw new Error('Choose a station suggestion or enter a valid station code.');
    const query = new URLSearchParams({ mode: $('stationMode').value });
    if (query.get('mode') === 'nearby') query.set('km', $('stationRadius').value);
    return `/api/station/${encodeURIComponent(code)}?${query}`;
  }, () => $('stationMode').value === 'live' ? 'station-board' : 'station-details');

  attachForm('fareForm', 'fareResults', 'fare', () => {
    const from = stationCode(fields.fareFrom.value);
    const to = stationCode(fields.fareTo.value);
    const trainNo = fields.fareTrain.value ? trainNumber(fields.fareTrain.value) : '';
    if (!from || !to || from === to) throw new Error('Choose two different stations or enter valid station codes.');
    if (fields.fareTrain.value && !trainNo) throw new Error('Enter a valid train number of 4 to 6 digits.');
    const query = new URLSearchParams({ from, to, date: fields.fareDate.value });
    if (trainNo) query.set('trainNo', trainNo);
    if (fields.fareClass.value) query.set('class', fields.fareClass.value);
    if (fields.fareQuota.value) query.set('quota', fields.fareQuota.value);
    return `/api/fare?${query}`;
  }, 'fare');

  function selectTrainAndNavigate(trainNo, section) {
    if (section === 'schedule') {
      fields.scheduleTrain.value = trainNo;
      $('scheduleForm').requestSubmit();
    } else {
      fields.runningTrain.value = trainNo;
      $('running').scrollIntoView({ behavior: 'smooth' });
      $('runningForm').requestSubmit();
    }
  }

  $('betweenResults').addEventListener('click', event => {
    const button = event.target.closest('button[data-train]');
    if (!button) return;
    const trainNo = button.dataset.train;
    if (button.dataset.action === 'schedule') selectTrainAndNavigate(trainNo, 'schedule');
    if (button.dataset.action === 'running') selectTrainAndNavigate(trainNo, 'running');
    if (button.dataset.action === 'fare') {
      fields.fareTrain.value = trainNo;
      fields.fareFrom.value = fields.betweenFrom.value;
      fields.fareTo.value = fields.betweenTo.value;
      fields.fareDate.value = fields.betweenDate.value;
      $('fare').scrollIntoView({ behavior: 'smooth' });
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
        ['fare', 'Fare enquiry'],
      ].forEach(([action, label]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.action = action;
        button.dataset.train = trainNo;
        button.textContent = label;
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
        if (query.length < 2 || !navigator.onLine) return;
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
  suggestions('runningFrom', '/api/stations', 'station');
  suggestions('stationCode', '/api/stations', 'station');
  suggestions('fareFrom', '/api/stations', 'station');
  suggestions('fareTo', '/api/stations', 'station');
  suggestions('scheduleTrain', '/api/trains', 'train');
  suggestions('runningTrain', '/api/trains', 'train');
  suggestions('fareTrain', '/api/trains', 'train');
})();
