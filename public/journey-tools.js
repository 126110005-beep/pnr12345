(() => {
  const $ = id => document.getElementById(id);
  const TRIPS_KEY = 'pnr-journeys-v1';
  const PROFILES_KEY = 'pnr-passenger-profiles-v1';
  const PREFERENCES_KEY = 'pnr-journey-tools-preferences-v1';
  const classes = ['1A', '2A', '3A', '3E', 'SL', 'CC', 'EC', '2S'];
  let trips = readList(TRIPS_KEY);
  let profiles = readList(PROFILES_KEY);
  let activeTripId = '';
  let editingTripId = '';

  function readList(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || '[]');
      if (!Array.isArray(value)) throw new Error('Stored data is not a list.');
      return value;
    } catch (error) {
      report(`Could not read saved information (${key}). Clear this site's storage or export any available data before continuing.`, true);
      return [];
    }
  }

  function writeList(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      report('Could not save this information. Browser storage may be full or disabled.', true);
      return false;
    }
  }

  function report(message, isError) {
    $('message').textContent = message || '';
    $('message').classList.toggle('error', !!isError);
  }

  function text(value, fallback = 'Not specified') {
    return String(value || '').trim() || fallback;
  }

  function formatTripShareSummary(trip, origin, destination) {
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(trip.date || '').trim());
    const date = dateMatch
      ? `${dateMatch[3]}.${dateMatch[2]}.${dateMatch[1].slice(-2)}`
      : String(trip.date || '').trim();
    const originParts = [
      origin.name,
      date,
      trip.departure && `Dep ${trip.departure}`,
    ].filter(Boolean);
    const destinationParts = [
      destination.name,
      trip.arrival && `Arr ${trip.arrival}`,
    ].filter(Boolean);
    const travelDetails = [
      trip.travelClass && `Class ${trip.travelClass}`,
      trip.quota && `Quota ${trip.quota}`,
      trip.coachBerth && `Coach/berth ${trip.coachBerth}`,
    ].filter(Boolean).join(' · ');
    return [
      `*${String(trip.train || '').trim() || 'Train journey'}*`,
      originParts.length && `*Origin:* ${originParts.join(' · ')}`,
      origin.codes.length && origin.codes.map(code => `_${code}_`).join('\n'),
      destinationParts.length && `*To:* ${destinationParts.join(' · ')}`,
      destination.codes.length && destination.codes.map(code => `_${code}_`).join('\n'),
      travelDetails,
      'PNR/contact omitted for privacy.',
    ].filter(Boolean).join('\n');
  }

  async function resolveShareStation(value) {
    const input = String(value || '').trim();
    if (!input) return { name: '', codes: [] };
    const query = input.split(/\s+-\s*/)[0];
    const response = await fetch(`/api/stations?q=${encodeURIComponent(query)}`);
    if (!response.ok) throw new Error(`Could not load station codes for ${query}.`);
    const results = await response.json();
    if (!Array.isArray(results)) throw new Error('Station code lookup returned an invalid response.');
    const normalizedQuery = query.toUpperCase();
    const station = results.find(item =>
      String(item.code || '').toUpperCase() === normalizedQuery ||
      String(item.name || '').toUpperCase() === normalizedQuery);
    const name = station && station.name
      ? station.name
      : (input.includes(' - ') ? input.slice(input.indexOf(' - ') + 3).trim() : input);
    const codes = station
      ? [station.zoneCode, station.divisionCode].map(code => String(code || '').trim()).filter(Boolean)
      : [];
    return { name, codes };
  }

  function makeId() {
    return typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function localDateValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function escapeCsv(value) {
    let safe = String(value == null ? '' : value);
    if (/^[\s]*[=+\-@]/.test(safe)) safe = `'${safe}`;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  function renderTrips() {
    const list = $('trips');
    list.replaceChildren();
    if (!trips.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No saved journeys yet. Add one above; its details remain in this browser.';
      list.appendChild(empty);
      return;
    }
    trips.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach(trip => {
      const row = document.createElement('div');
      row.className = 'trip-item';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'trip-open';
      const title = document.createElement('strong');
      title.textContent = trip.train || 'Train journey';
      const route = document.createElement('span');
      route.textContent = `${trip.from} to ${trip.to} · ${trip.date}`;
      open.append(title, route);
      open.addEventListener('click', () => showTrip(trip.id));

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'small-button';
      AppIcons.setButton(edit, 'route', 'Open');
      edit.setAttribute('aria-label', `Open ${trip.train || 'journey'} on ${trip.date}`);
      edit.addEventListener('click', () => showTrip(trip.id));

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'small-button danger';
      AppIcons.setButton(remove, 'trash', 'Delete');
      remove.addEventListener('click', () => deleteTrip(trip.id));
      row.append(open, edit, remove);
      list.appendChild(row);
    });
  }

  function addSummaryItem(container, title, value) {
    const item = document.createElement('div');
    item.className = 'summary-item';
    const heading = document.createElement('strong');
    heading.textContent = title;
    const detail = document.createElement('span');
    detail.textContent = value;
    item.append(heading, detail);
    container.appendChild(item);
  }

  function showTrip(id) {
    const trip = trips.find(item => item.id === id);
    if (!trip) return;
    activeTripId = id;
    $('detailTitle').textContent = trip.train || 'Train journey';
    const summary = $('tripSummary');
    summary.replaceChildren();
    addSummaryItem(summary, 'Route', `${trip.from} to ${trip.to}`);
    addSummaryItem(summary, 'Journey date', trip.date);
    addSummaryItem(summary, 'Departure', trip.departure || 'Not specified');
    addSummaryItem(summary, 'Arrival', trip.arrival || 'Not specified');
    addSummaryItem(summary, 'Class / quota', [trip.travelClass, trip.quota].filter(Boolean).join(' / ') || 'Not specified');
    addSummaryItem(summary, 'Passenger', trip.traveler || 'Not specified');
    addSummaryItem(summary, 'Coach / berth', trip.coachBerth || 'Not specified');
    addSummaryItem(summary, 'Notes', trip.notes || 'None');
    const checkPnr = $('checkPnr');
    checkPnr.hidden = !/^\d{10}$/.test(trip.pnr || '');
    if (!checkPnr.hidden) checkPnr.href = `index.html?pnr=${encodeURIComponent(trip.pnr)}`;
    $('connectArrival').value = trip.arrival || '';
    renderExpenses(trip);
    $('tripDetail').hidden = false;
    $('tripDetail').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function tripFromForm() {
    const pnr = $('pnr').value.trim();
    const date = $('date').value;
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    const dateValue = dateMatch ? new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3])) : null;
    if (!dateValue || dateValue.getFullYear() !== Number(dateMatch[1]) ||
      dateValue.getMonth() !== Number(dateMatch[2]) - 1 || dateValue.getDate() !== Number(dateMatch[3])) {
      throw new Error('Choose a valid journey date.');
    }
    if (pnr && !/^\d{10}$/.test(pnr)) throw new Error('PNR must be exactly 10 digits.');
    const mobile = $('travelerMobile').value.replace(/\D/g, '');
    if (mobile && !/^[6-9]\d{9}$/.test(mobile)) throw new Error('Enter a valid 10-digit passenger mobile number.');
    const train = $('train').value.trim();
    return {
      train,
      from: $('from').value.trim(),
      to: $('to').value.trim(),
      date,
      departure: $('departure').value,
      arrival: $('arrival').value,
      travelClass: $('travelClass').value,
      quota: $('quota').value,
      pnr,
      traveler: $('traveler').value.trim(),
      travelerMobile: mobile,
      coachBerth: $('coachBerth').value.trim(),
      notes: $('notes').value.trim(),
    };
  }

  function resetForm() {
    $('tripForm').reset();
    $('date').min = localDateValue(new Date());
    editingTripId = '';
    AppIcons.setLabel($('saveTrip'), 'Save journey');
    $('cancelEdit').hidden = true;
  }

  $('tripForm').addEventListener('submit', event => {
    event.preventDefault();
    try {
      const data = tripFromForm();
      if (!data.train || !data.from || !data.to) throw new Error('Enter the train and both stations.');
      const existing = trips.find(item => item.id === editingTripId);
      const trip = {
        ...(existing || {}),
        ...data,
        id: existing ? existing.id : makeId(),
        expenses: existing && Array.isArray(existing.expenses) ? existing.expenses : [],
        createdAt: existing ? existing.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const next = [trip, ...trips.filter(item => item.id !== trip.id)].slice(0, 50);
      if (!writeList(TRIPS_KEY, next)) return;
      trips = next;
      renderTrips();
      resetForm();
      showTrip(trip.id);
      report(existing ? 'Journey updated on this device.' : 'Journey saved on this device.');
    } catch (error) {
      report(error.message || 'Could not save this journey.', true);
    }
  });

  function editTrip() {
    const trip = trips.find(item => item.id === activeTripId);
    if (!trip) return;
    ['train', 'from', 'to', 'date', 'departure', 'arrival', 'pnr', 'traveler', 'travelerMobile', 'coachBerth', 'notes'].forEach(id => {
      $(id).value = trip[id] || '';
    });
    $('travelClass').value = classes.includes(trip.travelClass) ? trip.travelClass : '';
    $('quota').value = trip.quota || '';
    editingTripId = trip.id;
    AppIcons.setLabel($('saveTrip'), 'Save changes');
    $('cancelEdit').hidden = false;
    $('tripForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('train').focus();
  }

  function deleteTrip(id) {
    const trip = trips.find(item => item.id === id);
    if (!trip || !confirm(`Delete the saved journey "${trip.train}"? Its expense entries will also be deleted.`)) return;
    const next = trips.filter(item => item.id !== id);
    if (!writeList(TRIPS_KEY, next)) return;
    trips = next;
    if (activeTripId === id) {
      activeTripId = '';
      $('tripDetail').hidden = true;
    }
    renderTrips();
    report('Journey and its local expense entries deleted.');
  }

  function renderProfiles() {
    const list = $('profilesList');
    list.replaceChildren();
    if (!profiles.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No passenger profiles saved.';
      list.appendChild(empty);
      return;
    }
    profiles.forEach(profile => {
      const row = document.createElement('div');
      row.className = 'profile-item';
      const title = document.createElement('span');
      title.textContent = `${profile.name} · ${profile.mobile}`;
      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'small-button';
      AppIcons.setButton(use, 'user', 'Use in form');
      use.addEventListener('click', () => {
        $('traveler').value = profile.name;
        $('travelerMobile').value = profile.mobile;
        $('tripForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'small-button danger';
      AppIcons.setButton(remove, 'trash', 'Delete');
      remove.addEventListener('click', () => {
        profiles = profiles.filter(item => item.id !== profile.id);
        if (writeList(PROFILES_KEY, profiles)) {
          renderProfiles();
          report('Passenger profile deleted from this device.');
        }
      });
      row.append(title, use, remove);
      list.appendChild(row);
    });
  }

  $('profileForm').addEventListener('submit', event => {
    event.preventDefault();
    const name = $('profileName').value.trim();
    const mobile = $('profileMobile').value.replace(/\D/g, '');
    if (!name || !/^[6-9]\d{9}$/.test(mobile)) {
      report('Enter a name and a valid 10-digit mobile number.', true);
      return;
    }
    const profile = { id: makeId(), name, mobile };
    profiles = [profile, ...profiles.filter(item => item.name !== name || item.mobile !== mobile)].slice(0, 20);
    if (writeList(PROFILES_KEY, profiles)) {
      $('profileForm').reset();
      renderProfiles();
      report('Passenger profile saved only in this browser.');
    }
  });

  function renderExpenses(trip) {
    const list = $('expenses');
    list.replaceChildren();
    const expenses = Array.isArray(trip.expenses) ? trip.expenses : [];
    const total = expenses.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    $('expenseTotal').textContent = `Total: INR ${total.toFixed(2)}`;
    if (!expenses.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No expenses recorded for this journey.';
      list.appendChild(empty);
      return;
    }
    expenses.forEach(expense => {
      const row = document.createElement('div');
      row.className = 'expense-item';
      const name = document.createElement('span');
      name.textContent = expense.name;
      const category = document.createElement('small');
      category.textContent = expense.category;
      const amount = document.createElement('strong');
      amount.textContent = `INR ${Number(expense.amount).toFixed(2)}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'small-button danger';
      AppIcons.setButton(remove, 'trash', 'Remove');
      remove.addEventListener('click', () => {
        const current = trips.find(item => item.id === activeTripId);
        if (!current) return;
        current.expenses = (current.expenses || []).filter(item => item.id !== expense.id);
        current.updatedAt = new Date().toISOString();
        if (writeList(TRIPS_KEY, trips)) renderExpenses(current);
      });
      row.append(name, category, amount, remove);
      list.appendChild(row);
    });
  }

  $('expenseForm').addEventListener('submit', event => {
    event.preventDefault();
    const trip = trips.find(item => item.id === activeTripId);
    if (!trip) return;
    const name = $('expenseName').value.trim();
    const amount = Number($('expenseAmount').value);
    if (!name || !Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      report('Enter an expense description and an amount greater than zero.', true);
      return;
    }
    const expense = {
      id: makeId(),
      name,
      category: $('expenseCategory').value,
      amount: Math.round(amount * 100) / 100,
      createdAt: new Date().toISOString(),
    };
    trip.expenses = [...(trip.expenses || []), expense];
    trip.updatedAt = new Date().toISOString();
    if (writeList(TRIPS_KEY, trips)) {
      $('expenseForm').reset();
      $('expenseCategory').value = 'Travel';
      renderExpenses(trip);
      report('Expense added to this device.');
    }
  });

  $('exportExpenses').addEventListener('click', () => {
    const trip = trips.find(item => item.id === activeTripId);
    if (!trip) return;
    const rows = [
      ['Journey', trip.train],
      ['Route', `${trip.from} to ${trip.to}`],
      ['Date', trip.date],
      [],
      ['Item', 'Category', 'Amount INR', 'Recorded at'],
      ...(trip.expenses || []).map(item => [item.name, item.category, Number(item.amount).toFixed(2), item.createdAt]),
    ];
    downloadFile(rows.map(row => row.map(escapeCsv).join(',')).join('\r\n'), `journey-expenses-${trip.date}.csv`, 'text/csv;charset=utf-8');
    report('Expense CSV exported. Keep the file private.');
  });

  function downloadFile(content, filename, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function icsEscape(value) {
    return String(value || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  }

  $('calendar').addEventListener('click', () => {
    const trip = trips.find(item => item.id === activeTripId);
    if (!trip) return;
    const time = trip.departure || '09:00';
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trip.date);
    const timeMatch = /^(\d{2}):(\d{2})/.exec(time);
    if (!dateMatch || !timeMatch) {
      report('Could not create a calendar event. Check the journey date and departure time.', true);
      return;
    }
    const startMinutes = Number(timeMatch[1]) * 60 + Number(timeMatch[2]);
    let endMinutes = startMinutes + 30;
    let endDay = 0;
    if (/^(\d{2}):(\d{2})/.test(trip.arrival || '') && trip.arrival) {
      const arrivalMatch = /^(\d{2}):(\d{2})/.exec(trip.arrival);
      const arrivalMinutes = Number(arrivalMatch[1]) * 60 + Number(arrivalMatch[2]);
      endMinutes = arrivalMinutes;
      if (endMinutes < startMinutes) endDay = 1;
    } else if (endMinutes >= 24 * 60) {
      endMinutes -= 24 * 60;
      endDay = 1;
    }
    const wallStamp = (dayOffset, minutes) => {
      const base = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]) + dayOffset);
      const yyyy = base.getFullYear();
      const mm = String(base.getMonth() + 1).padStart(2, '0');
      const dd = String(base.getDate()).padStart(2, '0');
      const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
      const min = String(minutes % 60).padStart(2, '0');
      return `${yyyy}${mm}${dd}T${hh}${min}00`;
    };
    const stamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const summary = [trip.train, `${trip.from} to ${trip.to}`].filter(Boolean).join(' - ');
    const description = [`Journey: ${trip.date}`, `Class: ${trip.travelClass || 'Not specified'}`, 'PNR excluded for privacy.'].join('\n');
    const calendar = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//PNR App//Journey Reminder//EN',
      'BEGIN:VEVENT',
      `UID:${icsEscape(makeId())}@pnr-app`,
      `DTSTAMP:${stamp(new Date())}`,
      `DTSTART:${wallStamp(0, startMinutes)}`,
      `DTEND:${wallStamp(endDay, endMinutes)}`,
      `SUMMARY:${icsEscape(summary)}`,
      `DESCRIPTION:${icsEscape(description)}`,
      'BEGIN:VALARM',
      'TRIGGER:-PT1H',
      'ACTION:DISPLAY',
      'DESCRIPTION:Train journey reminder',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    downloadFile(calendar, `journey-${trip.date}.ics`, 'text/calendar;charset=utf-8');
    report('Calendar reminder downloaded with a one-hour alert. Calendar support varies by device.');
  });

  $('shareTrip').addEventListener('click', async () => {
    const trip = trips.find(item => item.id === activeTripId);
    if (!trip) return;
    let summary;
    try {
      const [origin, destination] = await Promise.all([
        resolveShareStation(trip.from),
        resolveShareStation(trip.to),
      ]);
      summary = formatTripShareSummary(trip, origin, destination);
    } catch (error) {
      report(error.message || 'Could not prepare the journey summary.', true);
      return;
    }
    try {
      if (navigator.share) await navigator.share({ title: 'Journey summary', text: summary });
      else if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(summary);
        report('Journey summary copied. PNR and contact details were excluded.');
      } else {
        downloadFile(summary, `journey-summary-${trip.date}.txt`, 'text/plain;charset=utf-8');
        report('Journey summary downloaded. PNR and contact details were excluded.');
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(summary);
          report('Sharing is unavailable here. Journey summary copied instead.');
        } else {
          downloadFile(summary, `journey-summary-${trip.date}.txt`, 'text/plain;charset=utf-8');
          report('Sharing is unavailable here. Journey summary downloaded instead.');
        }
      } catch (fallbackError) {
        downloadFile(summary, `journey-summary-${trip.date}.txt`, 'text/plain;charset=utf-8');
        report('Sharing is unavailable here. Journey summary downloaded instead.');
      }
    }
  });

  $('connectionForm').addEventListener('submit', event => {
    event.preventDefault();
    const arrival = $('connectArrival').value;
    const departure = $('connectDeparture').value;
    const buffer = Number($('buffer').value);
    if (!arrival || !departure || !Number.isInteger(buffer) || buffer < 0 || buffer > 1440) {
      $('connectionResult').textContent = 'Enter both times and a buffer from 0 to 1440 minutes.';
      return;
    }
    const [ah, am] = arrival.split(':').map(Number);
    const [dh, dm] = departure.split(':').map(Number);
    let minutes = (dh * 60 + dm) - (ah * 60 + am);
    if (minutes < 0) minutes += 24 * 60;
    const hours = Math.floor(minutes / 60);
    const remaining = minutes % 60;
    $('connectionResult').textContent = `Scheduled gap: ${hours ? `${hours}h ` : ''}${remaining}m. ${
      minutes >= buffer ? 'This meets your chosen buffer.' : 'This is below your chosen buffer.'
    } Delays and platform changes are not included.`;
  });

  function suggest(inputId, endpoint, kind) {
    let timer;
    $(inputId).addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const query = $(inputId).value.trim().split(/\s+-\s*/)[0];
        if (!query || (kind === 'train' && query.length < 2) || !navigator.onLine) return;
        try {
          const response = await fetch(`${endpoint}?q=${encodeURIComponent(query)}`);
          if (!response.ok) return;
          const results = await response.json();
          const list = $(`${kind}List`);
          list.replaceChildren();
          results.forEach(result => {
            const option = document.createElement('option');
            option.value = kind === 'station' ? `${result.code} - ${result.name}` : `${result.number} - ${result.name}`;
            list.appendChild(option);
          });
        } catch (error) {
          report('Suggestions are temporarily unavailable. You can enter the details manually.');
        }
      }, 250);
    });
  }

  $('editTrip').addEventListener('click', editTrip);
  $('cancelEdit').addEventListener('click', resetForm);
  $('pnr').addEventListener('input', event => { event.target.value = event.target.value.replace(/\D/g, ''); });
  $('travelerMobile').addEventListener('input', event => { event.target.value = event.target.value.replace(/\D/g, ''); });
  $('profileMobile').addEventListener('input', event => { event.target.value = event.target.value.replace(/\D/g, ''); });
  $('date').min = localDateValue(new Date());

  function loadPreferences() {
    let preferences = {};
    try {
      preferences = JSON.parse(localStorage.getItem(PREFERENCES_KEY) || '{}');
    } catch (error) {
      report('Accessibility preferences could not be loaded.', true);
    }
    document.body.classList.toggle('large-text', !!preferences.largeText);
    document.body.classList.toggle('high-contrast', !!preferences.highContrast);
    $('textSize').setAttribute('aria-pressed', String(!!preferences.largeText));
    $('contrast').setAttribute('aria-pressed', String(!!preferences.highContrast));
    AppIcons.setLabel($('textSize'), preferences.largeText ? 'Standard text' : 'Larger text');
    AppIcons.setLabel($('contrast'), preferences.highContrast ? 'Standard contrast' : 'High contrast');
  }

  function savePreference(name, value) {
    let preferences = {};
    try {
      preferences = JSON.parse(localStorage.getItem(PREFERENCES_KEY) || '{}');
      preferences[name] = value;
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
      loadPreferences();
    } catch (error) {
      report('Could not save this accessibility preference.', true);
    }
  }

  $('textSize').addEventListener('click', () => {
    savePreference('largeText', !$('textSize').getAttribute('aria-pressed').includes('true'));
  });
  $('contrast').addEventListener('click', () => {
    savePreference('highContrast', !$('contrast').getAttribute('aria-pressed').includes('true'));
  });

  suggest('from', '/api/stations', 'station');
  suggest('to', '/api/stations', 'station');
  suggest('train', '/api/trains', 'train');
  loadPreferences();
  renderTrips();
  renderProfiles();
})();
