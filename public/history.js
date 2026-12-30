// history.js — remembers PNRs in this browser (localStorage) so you never type them twice.
// Used by both the status page and the requisition form.
// Saved per PNR:  api  = the last PNR status result,  form = the requisition form entries.
// Everything stays in this browser. Nothing is sent to the server.

const PnrHistory = (() => {
  const KEY = 'pnr-history';
  const MAX = 30;     // how many PNRs to remember
  const MAX_SNAPSHOTS = 20;

  function reportStorageError(message, error) {
    console.error(message, error instanceof Error ? error.message : String(error));
    window.dispatchEvent(new CustomEvent('pnr-backup-message', {
      detail: { message, bad: true },
    }));
  }

  const read = () => {
    try {
      const list = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (error) {
      reportStorageError('Could not read saved PNR history from this browser.', error);
      return [];
    }
  };
  const write = list => {
    try {
      localStorage.setItem(KEY, JSON.stringify(SavedRules.trim(list, MAX, SavedRules.today())));
      return true;
    } catch (error) {
      reportStorageError('Could not save PNR history. Browser storage may be full or disabled.', error);
      return false;
    }
  };

  // Short line under each PNR, e.g. "GIMB to KYQ"
  function describe(e) {
    const src = e.api || e.form || {};
    const route = src.from && src.to ? `${String(src.from).toUpperCase()} to ${String(src.to).toUpperCase()}` : '';
    return route || 'Saved';
  }

  // One-line ticket status for a saved PNR card, e.g. "All confirmed" or "2 WL".
  function statusOf(e) {
    const passengers = (e.api && Array.isArray(e.api.passengers) ? e.api.passengers : []).filter(p => !SavedRules.isReleased(p));
    if (!passengers.length) return null;
    const tones = passengers.map(p => {
      const s = String(p.currentStatus || p.bookingStatus || '').toUpperCase();
      if (/\bCNF\b|\bCONFIRMED\b/.test(s)) return 'cnf';
      if (/\bRAC\b/.test(s)) return 'rac';
      if (/WL|WAITLIST/.test(s)) return 'wl';
      if (/\bCAN(?:CELLED)?\b|\bMOD\b/.test(s)) return 'can';
      return '';
    });
    const count = tone => tones.filter(t => t === tone).length;
    if (tones.every(t => t === 'cnf')) return { text: 'All confirmed', tone: 'cnf' };
    if (count('wl')) return { text: `${count('wl')} waitlisted`, tone: 'wl' };
    if (count('rac')) return { text: `${count('rac')} RAC`, tone: 'rac' };
    if (count('can')) return { text: `${count('can')} cancelled`, tone: 'can' };
    return null;
  }

  // "Today" or "Tomorrow" where it applies, then the date.
  function dateLine(e, today) {
    const line = document.createElement('span');
    line.className = 'hist-date';
    const day = SavedRules.journeyDay(e);
    const part = text => { const span = document.createElement('span'); span.textContent = text; line.append(span, ' '); };
    if (day === null) part('Journey date not known');
    else {
      if (day === today) part('Today');
      if (day === today + 1) part('Tomorrow');
      const sameYear = new Date(day * 86400000).getUTCFullYear() === new Date(today * 86400000).getUTCFullYear();
      part(new Intl.DateTimeFormat('en-IN', {
        timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }),
      }).format(day * 86400000));
    }
    return line;
  }

  function formMark(e) {
    const state = SavedRules.formState(e);
    if (!state) return null;
    const mark = document.createElement('span');
    mark.className = 'hist-form';
    const label = document.createElement('span');
    label.textContent = state === 'made' ? 'Quota form made' : 'Quota form filled';
    mark.append(label);
    if (state === 'made') {
      mark.append(` ${new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(e.formMadeAt)}`);
    }
    return mark;
  }

  // Checking every upcoming PNR. It outlives a redraw of the list, so its state is kept here.
  let checking = null; // { label, stop }
  const changed = new Set(); // PNRs whose status changed in the last check
  let pastOpen = false;

  async function checkUpcoming(history) {
    const pnrs = SavedRules.arrange(read(), SavedRules.today()).upcoming.map(e => e.pnr);
    const state = checking = { label: '', stop: false, wake: null };
    changed.clear();
    const redraw = () => window.dispatchEvent(new Event('pnr-history-updated'));
    const result = await SavedRules.checkAll({
      pnrs,
      lookup: async pnr => {
        const response = await fetch('/api/pnr/' + pnr, { signal: AbortSignal.timeout(60000) });
        const { cached, ...api } = await response.json().catch(() => ({}));
        return { status: response.status, api };
      },
      before: pnr => { const e = history.get(pnr); return e ? e.api || null : undefined; },
      keep: (pnr, api, isChanged) => {
        history.saveStatus(pnr, api);
        if (isChanged) changed.add(pnr);
        redraw();
      },
      progress: (at, of) => { state.label = `Stop (${at} of ${of})`; redraw(); },
      stopped: () => state.stop,
      wait: ms => new Promise(resolve => { state.wake = resolve; setTimeout(resolve, ms); }),
    });
    checking = null;
    redraw();
    window.dispatchEvent(new CustomEvent('pnr-backup-message', {
      detail: { message: SavedRules.summary(result), bad: result.failed > 0 || result.limited },
    }));
  }

  function snapshotSignature(snapshot) {
    return JSON.stringify({
      chartStatus: snapshot.chartStatus || '',
      passengers: (Array.isArray(snapshot.passengers) ? snapshot.passengers : []).map(p => [p.bookingStatus || '', p.currentStatus || '']),
    });
  }

  return {
    list: read,
    get: pnr => read().find(e => e.pnr === pnr) || null,

    // Adds the PNR (or updates it), keeps what was already saved, and moves it to the top.
    save(pnr, patch = {}) {
      if (!/^\d{10}$/.test(pnr)) return null;
      const list = read();
      const old = list.find(e => e.pnr === pnr) || {};
      const entry = { ...old, ...patch, pnr, savedAt: Date.now() };
      if (!write([entry, ...list.filter(e => e.pnr !== pnr)])) return null;
      return entry;
    },

    // The quota form was shared, downloaded or printed.
    markForm(pnr) { return this.save(pnr, { formMadeAt: Date.now() }); },

    saveStatus(pnr, api) {
      if (!/^\d{10}$/.test(pnr) || !api) return null;
      const entry = this.save(pnr, { api });
      if (!entry) return null;
      const snapshot = {
        checkedAt: Date.now(),
        chartStatus: api.chartStatus || '',
        passengers: (api.passengers || []).map((p, i) => ({
          number: p.number || i + 1,
          bookingStatus: p.bookingStatus || '',
          currentStatus: p.currentStatus || '',
        })),
      };
      const history = Array.isArray(entry.statusHistory) ? entry.statusHistory : [];
      if (history.length && snapshotSignature(history[history.length - 1]) === snapshotSignature(snapshot)) return entry;
      entry.statusHistory = [...history, snapshot].slice(-MAX_SNAPSHOTS);
      if (!write(read().map(item => item.pnr === pnr ? entry : item))) return null;
      return entry;
    },

    importEntries(entries) {
      if (!Array.isArray(entries)) throw new Error('Backup must contain a list of saved PNRs.');
      const merged = new Map(read().map(entry => [entry.pnr, entry]));
      let imported = 0;
      entries.forEach(source => {
        if (!source || typeof source !== 'object' || typeof source.pnr !== 'string' || !/^\d{10}$/.test(source.pnr)) return;
        const old = merged.get(source.pnr) || {};
        const item = { ...old, pnr: source.pnr, savedAt: Number(source.savedAt) || Date.now() };
        if (source.api && typeof source.api === 'object' && Array.isArray(source.api.passengers)) {
          item.api = { ...source.api, passengers: source.api.passengers.filter(p => p && typeof p === 'object') };
          if ('newPnrs' in item.api && !Array.isArray(item.api.newPnrs)) item.api.newPnrs = [];
        }
        if (source.form && typeof source.form === 'object' && !Array.isArray(source.form)) item.form = source.form;
        if (Number(source.formMadeAt) > 0) item.formMadeAt = Number(source.formMadeAt);
        const snapshots = Array.isArray(source.statusHistory) ? source.statusHistory.filter(s =>
          s && typeof s === 'object' && Number.isFinite(Number(s.checkedAt)) &&
          !Number.isNaN(new Date(Number(s.checkedAt)).getTime())
        ).map(s => ({
          checkedAt: Number(s.checkedAt),
          chartStatus: typeof s.chartStatus === 'string' ? s.chartStatus : '',
          passengers: Array.isArray(s.passengers) ? s.passengers.filter(p => p && typeof p === 'object').map((p, i) => ({
            number: String(p.number || i + 1),
            bookingStatus: typeof p.bookingStatus === 'string' ? p.bookingStatus : '',
            currentStatus: typeof p.currentStatus === 'string' ? p.currentStatus : '',
          })) : [],
        })) : [];
        if (snapshots.length) {
          const unique = new Map([...(old.statusHistory || []), ...snapshots].map(s => [`${s.checkedAt}:${snapshotSignature(s)}`, s]));
          item.statusHistory = [...unique.values()].sort((a, b) => a.checkedAt - b.checkedAt).slice(-MAX_SNAPSHOTS);
        }
        merged.set(source.pnr, item);
        imported++;
      });
      if (!write([...merged.values()].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)))) {
        throw new Error('Could not import PNR history because browser storage is unavailable or full.');
      }
      return imported;
    },

    remove(pnr) {
      if (!write(read().filter(e => e.pnr !== pnr))) return;
      try {
        localStorage.removeItem('pnr-alert-' + pnr);
      } catch (error) {
        reportStorageError('Could not remove the saved PNR alert setting from this browser.', error);
      }
      window.dispatchEvent(new CustomEvent('pnr-removed', { detail: { pnrs: [pnr] } }));
      window.dispatchEvent(new Event('pnr-history-updated'));
    },
    clear() {
      const entries = read();
      if (!write([])) return;
      try {
        entries.forEach(e => localStorage.removeItem('pnr-alert-' + e.pnr));
      } catch (error) {
        reportStorageError('Could not remove saved PNR alert settings from this browser.', error);
      }
      window.dispatchEvent(new CustomEvent('pnr-removed', { detail: { pnrs: entries.map(e => e.pnr) } }));
      window.dispatchEvent(new Event('pnr-history-updated'));
    },

    // Draws the "Saved PNRs" chips into `box`. onPick(pnr) runs when a chip is clicked.
    render(box, onPick) {
      const list = read();

      // also feed the browser's autocomplete (<datalist id="pnrList">) if the page has one
      const dl = document.getElementById('pnrList');
      if (dl) {
        dl.innerHTML = '';
        list.forEach(e => { const o = document.createElement('option'); o.value = e.pnr; dl.appendChild(o); });
      }

      // The list is redrawn while PNRs are being checked: keep the place and the focus.
      const strip = box.querySelector('.hist-list');
      const scrolled = strip ? strip.scrollLeft : 0;
      const wasOnCheck = Boolean(document.activeElement && document.activeElement.classList.contains('hist-check'));

      box.innerHTML = '';
      box.hidden = false;
      const today = SavedRules.today();
      const { upcoming, past } = SavedRules.arrange(list, today);

      const head = document.createElement('div');
      head.className = 'hist-head';
      const title = document.createElement('span');
      title.textContent = 'Saved PNRs';
      const tools = document.createElement('details');
      tools.className = 'hist-menu';
      const toolsSummary = document.createElement('summary');
      toolsSummary.setAttribute('aria-label', 'Saved PNR options');
      toolsSummary.textContent = '\u22ef';
      const toolsPanel = document.createElement('div');
      toolsPanel.className = 'hist-menu-panel';
      tools.addEventListener('click', event => { if (event.target.closest('button')) tools.open = false; });
      const exportButton = document.createElement('button');
      exportButton.type = 'button'; exportButton.className = 'hist-clear';
      AppIcons.setButton(exportButton, 'download', 'Export');
      exportButton.disabled = list.length === 0;
      exportButton.addEventListener('click', () => window.dispatchEvent(new Event('pnr-export')));
      const importButton = document.createElement('button');
      importButton.type = 'button'; importButton.className = 'hist-clear';
      AppIcons.setButton(importButton, 'upload', 'Import');
      importButton.addEventListener('click', () => window.dispatchEvent(new Event('pnr-import')));
      const clear = document.createElement('button');
      clear.type = 'button'; clear.className = 'hist-clear';
      AppIcons.setButton(clear, 'trash', 'Clear all');
      clear.disabled = list.length === 0;
      clear.addEventListener('click', () => {
        if (confirm('Remove all saved PNRs from this browser?')) this.clear();
      });
      toolsPanel.append(exportButton, importButton, clear);
      tools.append(toolsSummary, toolsPanel);
      head.append(title);
      if (checking || upcoming.length > 1) {
        const checkButton = document.createElement('button');
        checkButton.type = 'button'; checkButton.className = 'hist-clear hist-check';
        AppIcons.setButton(checkButton, checking ? 'x' : 'refresh', checking ? checking.label || 'Stop' : 'Check all upcoming');
        checkButton.addEventListener('click', () => {
          if (!checking) return void checkUpcoming(this);
          checking.stop = true;
          if (checking.wake) checking.wake();
        });
        head.append(checkButton);
      }
      head.append(tools);

      const cards = (entries, className) => {
        const wrap = document.createElement('div');
        wrap.className = className;
        entries.forEach(e => {
          const item = document.createElement('div');
          item.className = 'hist-item';

          const pick = document.createElement('button');
          pick.type = 'button'; pick.className = 'hist-pick';
          const num = document.createElement('span'); num.className = 'hist-pnr'; num.textContent = e.pnr;
          const sub = document.createElement('span'); sub.className = 'hist-sub'; sub.textContent = describe(e);
          const src = e.api || e.form || {};
          const trainText = [src.trainNumber, src.trainName].filter(Boolean).join(' ');
          pick.append(dateLine(e, today), num);
          if (trainText) {
            const train = document.createElement('span'); train.className = 'hist-train'; train.textContent = trainText;
            pick.append(train);
          }
          pick.append(sub);
          const state = statusOf(e);
          if (state) {
            const pill = document.createElement('span');
            pill.className = 'status-pill tone-' + state.tone;
            pill.textContent = state.text;
            pick.append(pill);
          }
          const moved = SavedRules.movedText(e);
          if (moved) {
            const line = document.createElement('span');
            line.className = 'hist-form'; line.textContent = moved;
            pick.append(line);
          }
          const ho = SavedRules.hoStatus(e);
          if (ho) {
            const line = document.createElement('span');
            line.className = 'hist-ho'; line.textContent = ho;
            pick.append(line);
          }
          const mark = formMark(e);
          if (mark) pick.append(mark);
          if (changed.has(e.pnr)) {
            const note = document.createElement('span');
            note.className = 'hist-changed'; note.textContent = 'Status changed';
            pick.append(note);
          }
          pick.addEventListener('click', () => onPick(e.pnr));

          const del = document.createElement('button');
          del.type = 'button'; del.className = 'hist-del'; del.setAttribute('data-icon-only', '');
          del.setAttribute('aria-label', `Remove PNR ${e.pnr}`);
          AppIcons.setButton(del, 'x', '');
          del.addEventListener('click', () => this.remove(e.pnr));

          item.append(pick, del);
          wrap.appendChild(item);
        });
        return wrap;
      };

      if (list.length) {
        box.append(head);
        if (upcoming.length) {
          const wrap = cards(upcoming, 'hist-list');
          box.append(wrap);
          wrap.scrollLeft = scrolled;
        }
        if (past.length) {
          const older = document.createElement('details');
          older.className = 'hist-past';
          older.open = pastOpen || !upcoming.length;
          older.addEventListener('toggle', () => { pastOpen = older.open; });
          const summary = document.createElement('summary');
          summary.textContent = `Past journeys (${past.length})`;
          older.append(summary, cards(past, 'hist-list'));
          box.append(older);
        }
        if (wasOnCheck) { const button = box.querySelector('.hist-check'); if (button) button.focus({ preventScroll: true }); }
      } else {
        const empty = document.createElement('p');
        empty.className = 'hist-empty';
        empty.textContent = 'No saved PNRs yet. You can import a backup here.';
        box.append(head, empty);
      }
    },
  };
})();

// Close the saved-PNR options menu when tapping elsewhere.
document.addEventListener('click', event => {
  document.querySelectorAll('details.hist-menu[open]').forEach(menu => {
    if (!menu.contains(event.target)) menu.open = false;
  });
});

const backupInput = document.createElement('input');
backupInput.type = 'file';
backupInput.accept = 'application/json,.json';
backupInput.hidden = true;
document.body.appendChild(backupInput);

function backupMessage(message, bad) {
  window.dispatchEvent(new CustomEvent('pnr-backup-message', { detail: { message, bad: !!bad } }));
}

window.addEventListener('pnr-export', () => {
  try {
    const blob = new Blob([JSON.stringify(PnrHistory.list(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pnr-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    backupMessage('Could not export saved PNRs.', true);
  }
});

window.addEventListener('pnr-import', () => backupInput.click());
backupInput.addEventListener('change', () => {
  const file = backupInput.files[0];
  backupInput.value = '';
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    backupMessage('Backup file is too large (maximum 2 MB).', true);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = PnrHistory.importEntries(JSON.parse(String(reader.result || '')));
      window.dispatchEvent(new Event('pnr-history-updated'));
      backupMessage(`Imported ${imported} saved PNR${imported === 1 ? '' : 's'}.`, false);
    } catch (e) {
      backupMessage(e.message || 'Could not read this backup file.', true);
    }
  };
  reader.onerror = () => backupMessage('Could not read this backup file.', true);
  reader.readAsText(file);
});
