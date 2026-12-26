// extras.js — shared client logic for the free Rail Journey features:
// device tokens, Web Push, saved-PNR monitoring, favourites, journey
// progress, exceptions, berth maps, and freshness display.

const RailExtras = (() => {
  const TOKEN_KEY = 'rail-device-token';

  function getToken() {
    try {
      let token = localStorage.getItem(TOKEN_KEY);
      if (!token) {
        token = 'tok-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
        localStorage.setItem(TOKEN_KEY, token);
      }
      return token;
    } catch (error) {
      return 'anon-' + Math.random().toString(36).slice(2);
    }
  }

  function token() { return getToken(); }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, { ...options, headers });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(text || `Request failed with HTTP ${response.status}.`);
    }
    return response.json();
  }

  // ---------- Web Push ----------

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(base64), char => char.codePointAt(0));
  }

  async function getPushConfig() {
    try {
      return await api('/api/push/config');
    } catch (error) {
      return { supported: false };
    }
  }

  async function subscribePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      return { ok: false, reason: 'unsupported' };
    }
    let permission = Notification.permission;
    if (permission !== 'granted') {
      try {
        permission = await Notification.requestPermission();
      } catch (error) {
        return { ok: false, reason: 'denied' };
      }
      if (permission !== 'granted') return { ok: false, reason: 'denied' };
    }
    const config = await getPushConfig();
    if (!config.supported || !config.publicKey) return { ok: false, reason: 'unconfigured' };
    const registration = await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    if (existing) return { ok: true, subscription: existing };
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.publicKey),
    });
    await api('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ token: token(), subscription }),
    });
    return { ok: true, subscription };
  }

  // ---------- Saved-PNR monitoring ----------

  async function watchPnr(pnr, signature) {
    return api(`/api/pnr/${encodeURIComponent(pnr)}/watch`, {
      method: 'POST',
      body: JSON.stringify({ token: token(), signature }),
    });
  }

  async function unwatchPnr(pnr) {
    return api(`/api/pnr/${encodeURIComponent(pnr)}/watch?token=${encodeURIComponent(token())}`, {
      method: 'DELETE',
    });
  }

  async function getWatchlist() {
    const data = await api(`/api/pnr/watchlist?token=${encodeURIComponent(token())}`);
    return data.data || [];
  }

  // ---------- Favourites ----------

  async function getFavorites() {
    const data = await api(`/api/favorites?token=${encodeURIComponent(token())}`);
    return data.data || [];
  }

  async function addFavorite(item) {
    return api('/api/favorites', {
      method: 'POST',
      body: JSON.stringify({ token: token(), ...item }),
    });
  }

  async function removeFavorite(id) {
    return api(`/api/favorites/${encodeURIComponent(id)}?token=${encodeURIComponent(token())}`, {
      method: 'DELETE',
    });
  }

  // ---------- Journey progress ----------

  async function getProgress(trainNo) {
    return api(`/api/train/${encodeURIComponent(trainNo)}/progress`);
  }

  // ---------- Exceptions ----------

  async function getExceptions({ train, station, date, hours } = {}) {
    const query = new URLSearchParams();
    if (train) query.set('train', train);
    if (station) query.set('station', station);
    if (date) query.set('date', date);
    if (hours) query.set('hours', String(hours));
    return api(`/api/exceptions?${query.toString()}`);
  }

  // ---------- Freshness ----------

  function formatRelative(iso) {
    if (!iso) return '';
    const then = new Date(iso).getTime();
    if (Number.isNaN(then)) return '';
    const minutes = Math.round((Date.now() - then) / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    return `${Math.round(hours / 24)} d ago`;
  }

  function renderFreshness(container, iso, cached) {
    if (!container) return;
    const relative = formatRelative(iso);
    if (!relative) {
      container.hidden = true;
      return;
    }
    container.textContent = cached ? `${I18N.t('cachedData')} · ${relative}` : `${I18N.t('dataUpdated')} ${relative}`;
    container.hidden = false;
  }

  // ---------- Berth map ----------

  function renderBerthMap(container, berth) {
    if (!container) return;
    container.innerHTML = '';
    if (!berth) {
      container.hidden = true;
      return;
    }
    container.hidden = false;

    const title = document.createElement('h3');
    title.textContent = `${I18N.t('berthMapTitle')} · ${berth.label}`;
    container.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'berth-grid';
    (berth.rows || []).forEach(row => {
      const rowEl = document.createElement('div');
      rowEl.className = 'berth-row';
      const label = document.createElement('span');
      label.className = 'berth-row-label';
      label.textContent = row.label;
      rowEl.appendChild(label);
      const seats = document.createElement('div');
      seats.className = 'berth-seats';
      (row.berths || []).forEach(seat => {
        const seatEl = document.createElement('span');
        seatEl.className = 'berth-seat';
        seatEl.textContent = seat;
        seats.appendChild(seatEl);
      });
      rowEl.appendChild(seats);
      grid.appendChild(rowEl);
    });
    container.appendChild(grid);

    const note = document.createElement('p');
    note.className = 'berth-note';
    note.textContent = berth.note || I18N.t('berthNote');
    container.appendChild(note);
  }

  // ---------- Prediction ----------

  function renderPrediction(container, prediction) {
    if (!container) return;
    container.innerHTML = '';
    if (!prediction || !prediction.available) {
      container.hidden = true;
      return;
    }
    container.hidden = false;

    const title = document.createElement('h3');
    title.textContent = I18N.t('predictionTitle');
    container.appendChild(title);

    const list = document.createElement('ul');
    list.className = 'prediction-list';
    prediction.passengers.forEach(passenger => {
      const item = document.createElement('li');
      item.className = 'prediction-item';

      const head = document.createElement('div');
      head.className = 'prediction-head';
      const passengerLabel = document.createElement('strong');
      passengerLabel.textContent = `${I18N.t('predictionFor')} ${passenger.number} · ${passenger.currentStatus || passenger.bookingStatus || '—'}`;
      const chance = document.createElement('span');
      chance.className = `prediction-chance ${passenger.estimate.band.tone}`;
      chance.textContent = `${Math.round(passenger.estimate.probability * 100)}% · ${passenger.estimate.band.label}`;
      head.append(passengerLabel, chance);
      item.appendChild(head);

      const basis = document.createElement('p');
      basis.className = 'prediction-basis';
      basis.textContent = passenger.estimate.basis;
      item.appendChild(basis);
      list.appendChild(item);
    });
    container.appendChild(list);

    const note = document.createElement('p');
    note.className = 'prediction-note';
    note.textContent = prediction.disclaimer || I18N.t('notGuaranteed');
    container.appendChild(note);
  }

  // ---------- Chart estimate ----------

  function renderChartEstimate(container, chart) {
    if (!container) return;
    container.innerHTML = '';
    if (!chart) {
      container.hidden = true;
      return;
    }
    container.hidden = false;
    const title = document.createElement('h3');
    title.textContent = I18N.t('chartEstimateTitle');
    container.appendChild(title);
    const message = document.createElement('p');
    message.textContent = chart.status === 'prepared'
      ? I18N.t('chartPrepared')
      : chart.message || I18N.t('chartEstimated');
    container.appendChild(message);
    if (chart.status === 'estimated' && chart.estimatedLabel) {
      const at = document.createElement('p');
      at.className = 'chart-estimate-at';
      at.textContent = `${I18N.t('estimatedAt')}: ${chart.estimatedLabel}`;
      container.appendChild(at);
    }
  }

  // ---------- Progress view ----------

  function renderProgress(container, progress) {
    if (!container) return;
    container.innerHTML = '';
    if (!progress || !progress.progress) {
      container.hidden = true;
      return;
    }
    container.hidden = false;

    const title = document.createElement('h3');
    title.textContent = I18N.t('progressTitle');
    container.appendChild(title);

    const meta = document.createElement('p');
    meta.className = 'progress-meta';
    meta.textContent = `${progress.progress.currentStation || '—'} · ${progress.progress.percent}% · ${progress.progress.totalStations} stations`;
    container.appendChild(meta);

    const bar = document.createElement('div');
    bar.className = 'progress-bar';
    const fill = document.createElement('div');
    fill.className = 'progress-fill';
    fill.style.width = `${Math.max(0, Math.min(100, progress.progress.percent))}%`;
    bar.appendChild(fill);
    container.appendChild(bar);

    const list = document.createElement('ol');
    list.className = 'progress-stations';
    (progress.stations || []).forEach(station => {
      const item = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = `${station.stationName} (${station.stationCode})`;
      const times = document.createElement('span');
      times.textContent = [station.std, station.eta].filter(Boolean).join(' → ');
      const delay = document.createElement('span');
      delay.className = station.expectedDelayMin === null ? 'muted' : (station.expectedDelayMin > 0 ? 'warn' : 'ok');
      delay.textContent = station.expectedDelayMin === null
        ? I18N.t('noForecast')
        : `±${station.expectedDelayMin} min`;
      item.append(name, times, delay);
      list.appendChild(item);
    });
    container.appendChild(list);

    if (progress.forecast) {
      const note = document.createElement('p');
      note.className = 'progress-note';
      note.textContent = progress.forecast.note || I18N.t('forecastNote');
      container.appendChild(note);
    }
  }

  // ---------- Exceptions view ----------

  function renderExceptions(container, exceptions, context) {
    if (!container) return;
    container.innerHTML = '';
    const title = document.createElement('h3');
    title.textContent = I18N.t('exceptionsTitle');
    container.appendChild(title);

    if (!exceptions || !exceptions.length) {
      const empty = document.createElement('p');
      empty.className = 'exceptions-empty';
      empty.textContent = I18N.t('noExceptions');
      container.appendChild(empty);
      container.hidden = false;
      return;
    }

    const list = document.createElement('ul');
    list.className = 'exceptions-list';
    exceptions.forEach(item => {
      const li = document.createElement('li');
      li.className = 'exceptions-item';
      const head = document.createElement('div');
      head.className = 'exceptions-head';
      const train = document.createElement('strong');
      train.textContent = item.TrainNumber || item.train || '—';
      const note = document.createElement('span');
      note.className = 'exceptions-note';
      note.textContent = item.note || item.exception || '';
      head.append(train, note);
      li.appendChild(head);
      if (item.STA || item.ETA || item.STD || item.ETD) {
        const times = document.createElement('p');
        times.textContent = [item.STA, item.ETA, item.STD, item.ETD, item.Platform].filter(Boolean).join(' · ');
        li.appendChild(times);
      }
      list.appendChild(li);
    });
    container.appendChild(list);
    container.hidden = false;
  }

  // ---------- Favourites view ----------

  async function renderFavorites(container, onOpen) {
    if (!container) return;
    container.innerHTML = '';
    const title = document.createElement('h3');
    title.textContent = I18N.t('favoritesTitle');
    container.appendChild(title);

    let items = [];
    try {
      items = await getFavorites();
    } catch (error) {
      items = [];
    }
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'favorites-empty';
      empty.textContent = I18N.t('favoritesHint');
      container.appendChild(empty);
      container.hidden = false;
      return;
    }

    const list = document.createElement('ul');
    list.className = 'favorites-list';
    items.forEach(item => {
      const li = document.createElement('li');
      li.className = 'favorites-item';
      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'favorites-pick';
      label.textContent = item.label || (item.kind === 'route'
        ? `${item.fromCode} → ${item.toCode}`
        : `Train ${item.trainNo}`);
      label.addEventListener('click', () => onOpen(item));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'favorites-del';
      del.setAttribute('data-icon-only', '');
      del.setAttribute('aria-label', 'Remove');
      if (typeof AppIcons !== 'undefined') AppIcons.setButton(del, 'x', '');
      del.addEventListener('click', async () => {
        try { await removeFavorite(item.id); await renderFavorites(container, onOpen); }
        catch (error) { /* ignore */ }
      });
      li.append(label, del);
      list.appendChild(li);
    });
    container.appendChild(list);
    container.hidden = false;
  }

  return {
    token,
    subscribePush,
    watchPnr,
    unwatchPnr,
    getWatchlist,
    getFavorites,
    addFavorite,
    removeFavorite,
    getProgress,
    getExceptions,
    renderFreshness,
    renderBerthMap,
    renderPrediction,
    renderChartEstimate,
    renderProgress,
    renderExceptions,
    renderFavorites,
    formatRelative,
  };
})();
