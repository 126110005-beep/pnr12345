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

  async function getData(url, resultId, label) {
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
      renderData(result, payload.data, payload);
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

  function labelFor(key) {
    return String(key)
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, char => char.toUpperCase());
  }

  function displayValue(value) {
    if (value === null || value === undefined || value === '') return '';
    if (typeof value === 'object') {
      const serialized = JSON.stringify(value);
      return serialized.length > 240 ? `${serialized.slice(0, 237)}...` : serialized;
    }
    return String(value);
  }

  function findRows(data) {
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== 'object') return [];
    const names = ['trains', 'results', 'trainList', 'schedule', 'Schedule', 'route', 'stops', 'stations', 'stationList', 'nearbyStations', 'data', 'items'];
    for (const name of names) {
      if (Array.isArray(data[name])) return data[name];
    }
    const values = Object.values(data).filter(Array.isArray);
    const childArray = values.find(value => value.some(item => item && typeof item === 'object')) || values[0];
    if (childArray) return childArray;
    return [data];
  }

  function primaryTitle(row, index) {
    const trainName = row.train_name || row.trainName || row.TrainName || row.name;
    const number = row.train_no || row.trainNo || row.trainNumber || row.TrainNo || row.TrainNumber;
    const station = row.station_name || row.stationName || row.StationName;
    const code = row.station_code || row.stationCode || row.StationCode;
    if (trainName || number) return [number, trainName].filter(Boolean).join(' - ');
    if (station || code) return [code, station].filter(Boolean).join(' - ');
    return `Result ${index + 1}`;
  }

  function appendField(grid, key, value) {
    const formatted = displayValue(value);
    if (!formatted) return;
    const field = document.createElement('div');
    field.className = 'result-field';
    const label = document.createElement('strong');
    label.textContent = labelFor(key);
    const content = document.createElement('span');
    content.textContent = formatted;
    field.append(label, content);
    grid.appendChild(field);
  }

  function renderDataBase(container, data, metadata = {}) {
    container.replaceChildren();
    if (data === null || data === undefined || (Array.isArray(data) && data.length === 0)) {
      const empty = document.createElement('p');
      empty.className = 'empty-result';
      empty.textContent = 'The provider returned no results for this enquiry.';
      container.appendChild(empty);
      return;
    }

    const meta = document.createElement('p');
    meta.className = 'result-meta';
    const checkedAt = metadata.fetchedAt ? `Checked ${new Date(metadata.fetchedAt).toLocaleString()}` : '';
    meta.textContent = `${metadata.cached ? 'Recent cached result' : 'Live provider result'}${checkedAt ? ` · ${checkedAt}` : ''}`;
    container.appendChild(meta);

    const rawRows = findRows(data);
    const rows = rawRows.filter(row => row && typeof row === 'object');
    if (!rows.length) {
      if (rawRows.length === 0 || (Array.isArray(data) && data.length === 0)) {
        const empty = document.createElement('p');
        empty.className = 'empty-result';
        empty.textContent = 'The provider returned no results for this enquiry.';
        container.appendChild(empty);
        return;
      }
      const card = document.createElement('article');
      card.className = 'result-card';
      card.textContent = displayValue(data);
      container.appendChild(card);
      return;
    }

    rows.slice(0, 100).forEach((row, index) => {
      const card = document.createElement('article');
      card.className = 'result-card';
      const heading = document.createElement('h3');
      heading.textContent = primaryTitle(row, index);
      card.appendChild(heading);
      const grid = document.createElement('div');
      grid.className = 'result-grid';
      Object.entries(row).slice(0, 24).forEach(([key, value]) => appendField(grid, key, value));
      if (grid.childElementCount) card.appendChild(grid);
      container.appendChild(card);
    });

    if (rows.length > 100) {
      const more = document.createElement('p');
      more.className = 'result-meta';
      more.textContent = `Showing 100 of ${rows.length} provider results.`;
      container.appendChild(more);
    }

    const topLevel = data && !Array.isArray(data) && typeof data === 'object'
      ? Object.entries(data).filter(([, value]) => !Array.isArray(value) && (value === null || typeof value !== 'object'))
      : [];
    if (topLevel.length) {
      const card = document.createElement('article');
      card.className = 'result-card';
      const heading = document.createElement('h4');
      heading.textContent = 'Enquiry details';
      const grid = document.createElement('div');
      grid.className = 'result-grid';
      topLevel.forEach(([key, value]) => appendField(grid, key, value));
      card.append(heading, grid);
      container.insertBefore(card, container.children[1] || null);
    }
  }

  function attachForm(formId, resultId, label, buildUrl) {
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
      getData(url, resultId, label);
    });
  }

  attachForm('betweenForm', 'betweenResults', 'trains', () => {
    const from = stationCode(fields.betweenFrom.value);
    const to = stationCode(fields.betweenTo.value);
    if (!from || !to || from === to) throw new Error('Choose two different stations from the suggestions or enter valid station codes.');
    const query = new URLSearchParams({ from, to, date: fields.betweenDate.value });
    return `/api/trains-between?${query}`;
  });

  attachForm('scheduleForm', 'scheduleResults', 'train schedule', () => {
    const trainNo = trainNumber(fields.scheduleTrain.value);
    if (!trainNo) throw new Error('Enter a valid train number of 4 to 6 digits.');
    return `/api/train/${encodeURIComponent(trainNo)}/schedule`;
  });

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
    getData(`/api/train/${encodeURIComponent(trainNo)}/coach-position`, 'scheduleResults', 'coach position');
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
    getData(`/api/train/${encodeURIComponent(trainNo)}/live?${query}`, 'runningResults', 'train route');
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
  });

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
  });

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

  function renderData(container, data, metadata = {}) {
    renderDataBase(container, data, metadata);
    if (container.id !== 'betweenResults') return;
    const cards = Array.from(container.querySelectorAll('.result-card')).filter(card => card.querySelector('h3'));
    const rows = findRows(data);
    rows.slice(0, cards.length).forEach((row, index) => {
      const trainNo = trainNumber(row.train_no || row.trainNo || row.trainNumber || '');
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
