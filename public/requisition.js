// requisition.js — builds the NS 871(A) form, fills it from your /api/pnr route,
// and handles the signature (draw, type or upload).

const $ = id => document.getElementById(id);
const form = $('form');
const statusEl = $('status');
const fitTextContext = document.createElement('canvas').getContext('2d');
const stationTimers = Object.create(null);

function fitInputText(input) {
  if (!input || !input.getClientRects().length) return;
  input.style.removeProperty('font-size');
  const style = getComputedStyle(input);
  const baseSize = parseFloat(style.fontSize);
  const available = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2;
  if (!fitTextContext || !Number.isFinite(baseSize) || available <= 0) return;

  const value = input instanceof HTMLSelectElement
    ? (input.selectedOptions[0] ? input.selectedOptions[0].textContent : input.value)
    : input.value;
  if (!value) return;
  const text = style.textTransform === 'uppercase' ? value.toLocaleUpperCase() : value;
  fitTextContext.font = `${style.fontStyle} ${style.fontWeight} ${baseSize}px ${style.fontFamily}`;
  const letterSpacing = parseFloat(style.letterSpacing);
  const spacing = Number.isFinite(letterSpacing) ? letterSpacing * Math.max(0, text.length - 1) : 0;
  const textWidth = fitTextContext.measureText(text).width + spacing;
  const size = textWidth > available ? Math.max(1, baseSize * available / textWidth) : baseSize;
  input.style.setProperty('font-size', `${size}px`, 'important');
}

function fitAllInputText() {
  form.querySelectorAll('.cell input, .cell select').forEach(fitInputText);
}

const CLASSES = [
  ['SL', 'SL - Sleeper Class'], ['3A', '3A - AC 3-Tier'], ['3E', '3E - AC 3-Tier Economy'], ['2A', '2A - AC 2-Tier'],
  ['1A', '1A - AC First Class'], ['CC', 'CC - AC Chair Car'], ['EC', 'EC - Executive Chair Car'], ['2S', '2S - Second Sitting'],
];

// One entry per row of the Excel sheet. y = yellow (to be filled), opt = optional (prints "-")
const ROWS = [
  { id: 'requestOf', label: 'Request of', y: 1 },
  { id: 'train', label: 'Train number / full name', y: 1 },
  { id: 'originDate', label: 'Originating date', type: 'text', max: 10, inputMode: 'text', placeholder: 'DD-MM-YYYY', y: 1 },
  { id: 'boardingDate', label: 'Boarding date', type: 'text', max: 10, inputMode: 'text', placeholder: 'DD-MM-YYYY', y: 1 },
  { id: 'originFrom', label: 'Originating station', up: 1, y: 1 },
  { id: 'from', label: 'Boarding station', up: 1, y: 1 },
  { id: 'to', label: 'To station (code / full name)', up: 1, y: 1 },
  { id: 'berths', label: 'No. of berths', type: 'number', y: 1 },
  { id: 'cls', label: 'Travel class (code / full name)', type: 'select', y: 1 },
  { id: 'pnr', label: 'PNR (Passenger Name Record)', type: 'tel', max: 10, fetch: 1, y: 1 },
  { id: 'passenger', label: 'Name of passenger', y: 1 },
  { id: 'mobile', label: 'Mobile number of passenger', type: 'tel', max: 10, y: 1 },
  { type: 'signature', label: 'Signature' },
  { id: 'signName', label: 'Name', y: 1 },
  { id: 'designation', label: 'Designation' },
  { id: 'contactNo', label: 'Contact number (auto-off)' },
  { id: 'signMobile', label: 'Mobile number', type: 'tel', max: 10 },
  { id: 'officeAddress', label: 'Office address' },
];

const FIELDS = ROWS.filter(r => r.id).map(r => r.id);
const PAIRED_FIELDS = [
  { first: 'originDate', second: 'boardingDate', sharedLabel: 'Originating & boarding date' },
  { first: 'originFrom', second: 'from', sharedLabel: 'Originating & boarding station' },
];
const REQUIRED = ['requestOf', 'train', 'originDate', 'boardingDate', 'berths', 'originFrom', 'from', 'to', 'cls', 'pnr', 'passenger', 'mobile'];
// Default signer details: the name is editable; the other details stay preprinted
const SIGNER = {
  signName: 'MANISH GUPTA', designation: 'CMI CT GIM', contactNo: '093-48349',
  signMobile: '9724045398', officeAddress: 'AREA MANAGER OFFICE GANDHIDHAM KUTCH',
};
const LEGACY_DRAFT_KEY = 'ns871a-draft';
const SIG_KEY = 'ns871a-signature';
const SIGNER_KEY = 'ns871a-signer';

const dateRule = v => {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(v);
  if (!m) return 'Enter the date as DD-MM-YYYY.';
  const day = Number(m[1]), month = Number(m[2]), year = Number(m[3]);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
    || 'Enter a valid date.';
};
const RULES = {
  pnr: v => /^\d{10}$/.test(v) || 'PNR must be exactly 10 digits.',
  mobile: v => /^[6-9]\d{9}$/.test(v) || 'Enter a valid 10-digit mobile number.',
  berths: v => (Number.isInteger(Number(v)) && +v >= 1 && +v <= 99) || 'Enter a whole number from 1 to 99.',
  originDate: dateRule,
  boardingDate: dateRule,
  train: v => /^\d{4,6}(?:\s+.+)?$/.test(v) || 'Enter a valid train number, optionally followed by its name.',
  originFrom: v => /^[A-Za-z0-9]{1,6}(?:\s*-\s*[^\r\n]+)?$/.test(v) || 'Use the station code or code and full name.',
  from: v => /^[A-Za-z0-9]{1,6}(?:\s*-\s*[^\r\n]+)?$/.test(v) || 'Use the station code or code and full name.',
  to: v => /^[A-Za-z0-9]{1,6}(?:\s*-\s*[^\r\n]+)?$/.test(v) || 'Use the station code or code and full name.',
};

// The two journey dates are DD-MM-YYYY. A wrong order is an error and stops the form. A journey
// date that has passed is only a warning: forms are sometimes made or re-sent after travel.
const dayOf = value => { const [d, m, y] = value.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
function dateProblem(id, originDate, boardingDate) {
  if (id !== 'boardingDate' || dateRule(boardingDate) !== true || dateRule(originDate) !== true) return '';
  return dayOf(boardingDate) < dayOf(originDate) ? 'The boarding date cannot be before the originating date.' : '';
}
// A train may have started days ago. Warn about past dates only once boarding
// has also passed, and show the warning beside each past date.
function dateWarning(id, originDate, boardingDate, today = new Date()) {
  if ((id !== 'originDate' && id !== 'boardingDate') || dateRule(boardingDate) !== true) return '';
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (dayOf(boardingDate) >= startOfToday) return '';
  if (id === 'boardingDate' || originDate === boardingDate) return 'This journey date has already passed.';
  return dateRule(originDate) === true && dayOf(originDate) <= dayOf(boardingDate) && dayOf(originDate) < startOfToday
    ? 'The originating date has already passed.' : '';
}

// The screen labels can be translated while the official printed sheet stays English.
function setFormLabel(element, text) {
  if (element.dataset.formLabel === text) return;
  element.dataset.formLabel = text;
  let screen = element.querySelector('.form-screen-label');
  let print = element.querySelector('.form-print-label');
  if (!screen || !print) {
    screen = document.createElement('span');
    screen.className = 'form-screen-label';
    screen.dataset.i18nUi = '';
    print = document.createElement('span');
    print.className = 'form-print-label';
    element.replaceChildren(screen, print);
  }
  screen.textContent = text;
  print.textContent = text;
}

/* ---------- Build the rows ---------- */
function buildRows() {
  const host = $('rows');
  ROWS.forEach((r, i) => {
    if (r.id === 'boardingDate' || r.id === 'from') return;
    if (r.type === 'bar') {
      const d = document.createElement('div');
      d.className = 'bar'; d.textContent = r.label; host.appendChild(d);
      return;
    }
    const row = document.createElement('div');
    row.className = 'row' + (r.y ? ' y' : '') + (r.up ? ' upper' : '') + (r.type === 'signature' ? ' thick' : '');
    const dateGroup = r.id === 'originDate';
    const stationGroup = r.id === 'originFrom';
    const pairedGroup = dateGroup || stationGroup;
    row.dataset.f = dateGroup ? 'originDate boardingDate'
      : stationGroup ? 'originFrom from' : r.id || 'signature';

    if (r.type === 'signature') {
      row.innerHTML = `
        <div class="lab">${r.label}</div>
        <div class="cell sig-cell">
          <div class="sig-img" id="sigImg"><span class="sig-empty">No signature added</span></div>
          <div class="sig-btns no-print">
            <button class="btn small" type="button" id="sigOpen" data-icon="pen">Add signature</button>
            <button class="btn small" type="button" id="sigRemove" data-icon="trash" hidden>Remove</button>
          </div>
        </div>`;
      const signatureButtons = row.querySelectorAll('[data-icon]');
      signatureButtons.forEach(button => AppIcons.setButton(button, button.dataset.icon, button.textContent.trim()));
      setFormLabel(row.querySelector('.lab'), r.label);
      host.appendChild(row);
      return;
    }

    if (pairedGroup) {
      const lab = document.createElement('div');
      lab.className = 'lab';
      setFormLabel(lab, dateGroup ? 'Journey dates' : 'From station');
      const cell = document.createElement('div');
      cell.className = 'cell field-pair' + (stationGroup ? ' station-pair' : '');
      const fields = dateGroup
        ? [r, ROWS.find(field => field.id === 'boardingDate')]
        : [r, ROWS.find(field => field.id === 'from')];
      fields.forEach(field => {
        const group = document.createElement('div');
        group.className = 'paired-field';
        group.dataset.label = field.label;
        group.dataset.sharedLabel = dateGroup
          ? 'Originating & boarding date'
          : 'Originating & boarding station';
        const label = document.createElement('label');
        label.htmlFor = field.id;
        setFormLabel(label, field.label);
        const input = document.createElement('input');
        input.type = field.type || 'text';
        input.id = field.id;
        input.name = field.id;
        if (field.max) input.maxLength = field.max;
        if (field.inputMode) input.inputMode = field.inputMode;
        else if (field.max) input.inputMode = 'numeric';
        input.autocomplete = 'off';
        input.placeholder = field.placeholder || '';
        const hint = document.createElement('p');
        hint.className = 'hint';
        hint.dataset.i18nUi = '';
        hint.id = `${field.id}Hint`;
        input.setAttribute('aria-describedby', hint.id);
        input.addEventListener('input', () => refreshPairedField(
          dateGroup ? PAIRED_FIELDS[0] : PAIRED_FIELDS[1], field.id));
        group.append(label, input);
        group.appendChild(hint);
        cell.appendChild(group);
      });
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'pair-toggle no-print';
      toggle.dataset.i18nUi = '';
      const pair = dateGroup ? PAIRED_FIELDS[0] : PAIRED_FIELDS[1];
      toggle.addEventListener('click', () => {
        if (row.classList.contains('paired-equal')) {
          row.classList.add('paired-separate');
        } else {
          $(pair.second).value = $(pair.first).value;
          row.classList.remove('paired-separate');
        }
        refreshPairedField(pair);
        $(pair.second).dispatchEvent(new Event('input', { bubbles: true }));
      });
      cell.appendChild(toggle);
      row.append(lab, cell);
      host.appendChild(row);
      return;
    }

    const lab = document.createElement('label');
    lab.htmlFor = r.id;
    setFormLabel(lab, r.label);
    const cell = document.createElement('div');
    cell.className = 'cell';

    let el;
    if (r.type === 'select') {
      el = document.createElement('select');
      el.innerHTML = '<option value="">Select</option>' +
        (r.opts || CLASSES).map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
    } else {
      el = document.createElement('input');
      el.type = r.type || 'text';
      if (r.max) el.maxLength = r.max;
      if (r.inputMode) el.inputMode = r.inputMode;
      else if (r.max) el.inputMode = 'numeric';
      if (r.type === 'number') { el.min = 1; el.max = 99; el.inputMode = 'numeric'; }
      el.autocomplete = 'off';
      if (r.placeholder) el.placeholder = r.placeholder;
    }
    el.id = r.id; el.name = r.id;
    if (SIGNER[r.id] !== undefined && r.id !== 'signName') {
      el.readOnly = true;
      el.title = 'Preprinted office detail';
    }
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.dataset.i18nUi = '';
    hint.id = `${r.id}Hint`;
    el.setAttribute('aria-describedby', hint.id);

    if (r.fetch) {
      const wrap = document.createElement('div');
      wrap.className = 'with-btn';
      const b = document.createElement('button');
      b.type = 'button'; b.id = 'fetchPnr'; b.className = 'fetch';
      AppIcons.setButton(b, 'search', 'Fetch details');
      b.querySelector('.ui-icon-label').dataset.i18nUi = '';
      wrap.append(el, b);
      cell.append(wrap, hint);
    } else {
      cell.append(el);
      cell.appendChild(hint);
    }

    row.append(lab, cell);
    host.appendChild(row);
  });
}

let stationSearchRun = 0, trainSearchRun = 0;
async function loadStations(query) {
  const run = ++stationSearchRun;
  if (!navigator.onLine) {
    say('Station suggestions need internet. Enter the station manually.', true);
    return;
  }
  try {
    const res = await fetch('/api/stations?q=' + encodeURIComponent(query || ''));
    if (run !== stationSearchRun) return;
    if (!res.ok) {
      say('Station suggestions could not be loaded. Enter the station manually.', true);
      return;
    }
    const stations = await res.json();
    if (run !== stationSearchRun) return;
    const list = $('stationList');
    list.innerHTML = '';
    stations.forEach(({ code, name }) => {
      const option = document.createElement('option');
      option.value = `${code} - ${name}`;
      list.appendChild(option);
    });
  } catch (e) {
    if (run === stationSearchRun) say('Station suggestions could not be loaded. Enter the station manually.', true);
  }
}

function loadStationSuggestionsIfPresent(id) {
  const code = $(id).value.trim().split(/\s+-\s*/)[0];
  if (code) loadStations(code);
}

async function loadTrains(query) {
  const run = ++trainSearchRun;
  const list = $('trainList');
  if (!query || query.trim().length < 2) {
    list.innerHTML = '';
    return;
  }
  if (!navigator.onLine) {
    say('Train suggestions need internet. Enter the train manually.', true);
    return;
  }
  try {
    const res = await fetch('/api/trains?q=' + encodeURIComponent(query.trim()));
    if (run !== trainSearchRun) return;
    if (!res.ok) {
      say('Train suggestions could not be loaded. Enter the train manually.', true);
      return;
    }
    const trains = await res.json();
    if (run !== trainSearchRun) return;
    list.innerHTML = '';
    trains.forEach(({ number, name }) => {
      const option = document.createElement('option');
      option.value = `${number} - ${name}`;
      list.appendChild(option);
    });
  } catch (e) {
    if (run === trainSearchRun) say('Train suggestions could not be loaded. Enter the train manually.', true);
  }
}

const rowOf = id => form.querySelector(`.row[data-f~="${id}"]`);

function refreshPairedField(pair, sourceId) {
  const row = rowOf(pair.first);
  if (sourceId && row.classList.contains('paired-equal')) {
    const targetId = sourceId === pair.first ? pair.second : pair.first;
    $(targetId).value = $(sourceId).value;
  }
  const firstValue = $(pair.first).value.trim();
  const secondValue = $(pair.second).value.trim();
  const isEqual = !!firstValue && firstValue.toUpperCase() === secondValue.toUpperCase()
    && !row.classList.contains('paired-separate');
  const fields = row.querySelectorAll('.paired-field');
  row.classList.toggle('paired-equal', isEqual);
  setFormLabel(fields[0].querySelector('label'), isEqual
    ? fields[0].dataset.sharedLabel
    : fields[0].dataset.label);
  fields[1].hidden = isEqual;
  const toggle = row.querySelector('.pair-toggle');
  if (toggle) {
    toggle.hidden = !firstValue && !secondValue;
    toggle.setAttribute('aria-expanded', String(!isEqual));
    const label = isEqual ? 'Edit separately' : 'Use same value';
    if (toggle.dataset.label !== label) { toggle.dataset.label = label; toggle.textContent = label; }
  }
  fields.forEach(field => fitInputText(field.querySelector('input')));
}

function refreshPairedFields() {
  PAIRED_FIELDS.forEach(pair => refreshPairedField(pair));
}

/* ---------- Validation, draft, status ---------- */
function say(msg, bad) {
  statusEl.textContent = msg;
  statusEl.className = 'status no-print' + (bad ? ' err' : '');
  if (msg) setTimeout(() => { if (statusEl.textContent === msg) statusEl.textContent = ''; }, 4000);
}

function check(id) {
  const v = $(id).value.trim();
  let msg = '';
  if (!v && REQUIRED.includes(id)) msg = 'This field is required.';
  else if (v && RULES[id]) { const r = RULES[id](v); if (r !== true) msg = r; }
  let warning = '';
  if (!msg && v) {
    const dates = [$('originDate').value.trim(), $('boardingDate').value.trim()];
    msg = dateProblem(id, ...dates);
    if (!msg) warning = dateWarning(id, ...dates);
  }
  const row = rowOf(id);
  $(id).setAttribute('aria-invalid', String(!!msg));
  // Date and station rows hold two fields: the row stays marked while either one is wrong.
  row.classList.toggle('bad', !!row.querySelector('[aria-invalid="true"]'));
  const hint = $(`${id}Hint`);
  hint.textContent = msg || warning;
  hint.classList.remove('ok');
  hint.classList.toggle('warn', !!warning);
  return !msg;
}

function validateAll() {
  let first = null;
  REQUIRED.forEach(id => { if (!check(id) && !first) first = id; });
  if (first) { $(first).focus(); say('Please fix the highlighted fields.', true); }
  return !first;
}

// A language change reloads the page. Keep this one-use copy in the tab so
// partially filled forms survive the reload.
const LANGUAGE_DRAFT_KEY = 'ns871a-language-draft';
window.saveRailFormForLanguageChange = () => {
  try {
    const values = Object.fromEntries(FIELDS.map(id => [id, $(id).value]));
    sessionStorage.setItem(LANGUAGE_DRAFT_KEY, JSON.stringify({
      values, step: document.body.dataset.step || '', pnr: formPnr,
      separatePairs: PAIRED_FIELDS.filter(pair => rowOf(pair.first).classList.contains('paired-separate')).map(pair => pair.first),
      ticketMetadata: window.captureRailTicketMetadata ? window.captureRailTicketMetadata() : null,
    }));
    return true;
  } catch (error) {
    say('Could not preserve this form for the language change. Your form is still open.', true);
    return false;
  }
};

function restoreLanguageDraft() {
  try {
    const text = sessionStorage.getItem(LANGUAGE_DRAFT_KEY);
    if (!text) return;
    sessionStorage.removeItem(LANGUAGE_DRAFT_KEY);
    const draft = JSON.parse(text);
    FIELDS.forEach(id => {
      if (typeof draft.values?.[id] === 'string') $(id).value = draft.values[id];
    });
    PAIRED_FIELDS.forEach(pair => {
      if (Array.isArray(draft.separatePairs) && draft.separatePairs.includes(pair.first)) {
        rowOf(pair.first).classList.add('paired-separate');
      }
    });
    formPnr = typeof draft.pnr === 'string' ? draft.pnr : '';
    window.railRestoredStep = draft.step;
    window.railRestoredTicketMetadata = draft.ticketMetadata || null;
  } catch (error) {
    say('Could not restore the form after changing language.', true);
  }
}

function initializeForm() {
  let signerName = SIGNER.signName;
  try {
    const saved = localStorage.getItem(SIGNER_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (typeof parsed === 'string') signerName = parsed;
      else if (parsed && typeof parsed.signName === 'string') signerName = parsed.signName;
    }
  } catch (error) {
    say('Could not load the signer name from this browser.', true);
  }
  FIELDS.forEach(id => {
    $(id).value = id === 'signName' ? signerName : SIGNER[id] !== undefined ? SIGNER[id] : '';
  });
  restoreLanguageDraft();
  refreshPairedFields();
  try {
    localStorage.removeItem(LEGACY_DRAFT_KEY);
  } catch (error) {
    say('Could not clear the previous form draft from this browser.', true);
  }
}

function saveSignerName() {
  try {
    localStorage.setItem(SIGNER_KEY, JSON.stringify($('signName').value));
  } catch (error) {
    say('Could not save the signer name in this browser.', true);
  }
}

/* ---------- Fill from the PNR API ---------- */
function toISODate(s) {
  if (!s) return '';
  let m = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  return isNaN(d) ? '' : d.toISOString().slice(0, 10);
}
function toDisplayDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toISODate(s));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}
function shiftDisplayDate(value, offset) {
  const iso = toISODate(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return '';
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) - offset));
  return `${String(date.getUTCDate()).padStart(2, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${date.getUTCFullYear()}`;
}
function toClassCode(s) {
  const c = String(s || '').toUpperCase().replace(/\s/g, '');
  const map = { '1AC': '1A', '2AC': '2A', '3AC': '3A', '3ECO': '3E', SLEEPER: 'SL' };
  const code = map[c] || c;
  return CLASSES.some(([v]) => v === code) ? code : '';
}
function setVal(id, v) { if (v !== undefined && v !== null && v !== '') $(id).value = v; }
function setApiVal(id, v) {
  const input = $(id);
  input.value = v == null ? '' : String(v);
  fitInputText(input);
}
function formatStation(code, name) {
  const c = String(code || '').trim().toUpperCase();
  const n = String(name || '').trim().toUpperCase();
  if (!c) return n;
  if (!n || n === c) return c;
  if (n.startsWith(`${c} -`)) return n; // the name already carries its code
  return `${c} - ${n}`;
}
// The passenger may board after the station the ticket starts from, so the boarding point wins.
function boardingStation(d) {
  const code = String(d.boarding || '').trim().toUpperCase();
  const start = String(d.from || '').trim().toUpperCase();
  return code && code !== start ? formatStation(code, d.boardingName) : formatStation(d.from, d.fromName);
}
// Puts a PNR status result into the form (used by "Fetch details" and by saved PNRs)
function applyApi(d) {
  setApiVal('train', [d.trainNumber, d.trainName].filter(Boolean).join(' - '));
  setApiVal('originDate', toDisplayDate(d.originatingDate));
  setApiVal('boardingDate', toDisplayDate(d.boardingDate || d.journeyDate));
  setApiVal('cls', toClassCode(d.travelClass));
  setApiVal('originFrom', '');
  setApiVal('from', boardingStation(d));
  setApiVal('to', formatStation(d.to, d.toName));
  ['from', 'to'].forEach(loadStationSuggestionsIfPresent);
  showMoved(d);
  // A passenger moved to a new PNR needs no berth on this one.
  const staying = (d.passengers || []).filter(p => !SavedRules.isReleased(p));
  if (staying.length || (d.passengers || []).length) setVal('berths', staying.length || d.passengers.length);
  refreshPairedFields();
  fitAllInputText();
}

// Each fill (lookup, saved PNR, typing another PNR, clearing) gets a number. An answer that
// arrives after a newer one started is dropped, so one PNR's details never land on another's form.
let fillRun = 0;
function resetFetchButton() {
  const btn = $('fetchPnr');
  btn.disabled = false;
  AppIcons.setLabel(btn, 'Fetch details');
}

// The form holds one ticket at a time. When another PNR is entered, the last ticket's details go,
// the passenger's name and mobile number too: they must never be sent with someone else's PNR.
// A form typed by hand, with no ticket behind it, stays, so correcting a wrong digit loses nothing.
let formPnr = '';
function startPnr(pnr) {
  const last = formPnr;
  formPnr = pnr;
  if (!last || last === pnr || !(PnrHistory.get(last) || {}).api) return;
  PER_PNR.forEach(id => { if (id !== 'pnr' && id !== 'requestOf') $(id).value = ''; });
  form.querySelectorAll('.row').forEach(row => row.classList.remove('good', 'bad'));
  refreshPairedFields();
}

async function fillOriginDateFromSchedule(d, isCurrent = () => true) {
  const existingDate = $('originDate').value;
  if (!d.trainNumber) return !!existingDate;
  const boardingDate = d.boardingDate || d.journeyDate;
  const boardingCode = String(d.boarding || d.from || '').trim().toUpperCase();

  const response = await fetch(`/api/train/${encodeURIComponent(d.trainNumber)}/schedule`)
    .catch(() => { throw new Error('Could not connect. Check your internet and try again.'); });
  const schedule = await response.json();
  if (!isCurrent()) return false;
  if (!response.ok) throw new Error(schedule.error || 'Could not load the train schedule.');
  const stations = schedule.data && schedule.data.stations;
  if (!Array.isArray(stations) || !stations.length) return false;

  const originStop = stations[0];
  if (originStop.StationCode) {
    setApiVal('originFrom', formatStation(originStop.StationCode, originStop.StationName));
    await loadStations(originStop.StationCode);
    if (!isCurrent()) return false;
  }
  refreshPairedFields();
  if (!boardingDate || !boardingCode) return !!originStop.StationCode;

  const originDay = Number(originStop.Day);
  const boardingStop = StationMatch.boardingStop(stations, d);
  const boardingDay = Number(boardingStop && boardingStop.Day);
  if (!Number.isInteger(originDay) || !Number.isInteger(boardingDay) || boardingDay < originDay) return false;

  const date = shiftDisplayDate(boardingDate, boardingDay - originDay);
  if (!date) return false;
  setApiVal('originDate', date);
  refreshPairedFields();
  return true;
}

function pnrHint(text, ok) {
  const hint = rowOf('pnr').querySelector('.hint');
  hint.textContent = text;
  hint.classList.toggle('ok', !!ok);
}

// Shown on every step of the form when passengers were moved to a new PNR: where they are now,
// and a way to use that PNR instead. `d` is null when the form is cleared.
function showMoved(d, loadDetails = true) {
  const box = $('movedNote');
  const moved = ((d && d.passengers) || []).filter(SavedRules.isReleased).length;
  const pnrs = (d && d.newPnrs) || [];
  box.hidden = !moved;
  if (!moved) return;
  const add = (tag, text) => {
    const element = document.createElement(tag);
    element.textContent = text;
    box.append(element);
    return element;
  };
  box.replaceChildren();
  const what = pnrs.length ? 'moved to a new PNR' : 'released from this PNR';
  add('strong', moved === 1 ? `1 passenger was ${what}` : `${moved} passengers were ${what}`);
  add('p', moved < d.passengers.length ? 'This form is only for those still on this PNR.'
    : pnrs.length ? 'Nobody is left on this PNR. Use the new PNR for the form.' : 'Nobody is left on this PNR.');
  pnrs.forEach(async pnr => {
    const line = add('p', `PNR ${pnr}`);
    const button = add('button', 'Use the new PNR');
    button.type = 'button';
    button.className = 'share-choice';
    button.addEventListener('click', () => { $('pnr').value = pnr; $('pnr').dispatchEvent(new Event('input', { bubbles: true })); fetchPnr(); });
    if (!loadDetails) return; // restoring a language draft should not trigger another lookup
    try {
      const response = await fetch('/api/pnr/' + pnr);
      if (!response.ok) return;
      const ticket = await response.json();
      line.textContent = [`PNR ${pnr}: ${(ticket.passengers || []).map(p => p.currentStatus).filter(Boolean).join(', ')}`,
        ticket.travelClass && `Class ${ticket.travelClass}`].filter(Boolean).join(' · ');
    } catch (error) {
      console.error('Could not load the new PNR:', error); // its number is still shown
    }
  });
}

async function fetchPnr() {
  const pnr = $('pnr').value.trim();
  if (!check('pnr') || !pnr) return false;
  startPnr(pnr);
  const run = ++fillRun;
  const isCurrent = () => run === fillRun;
  const btn = $('fetchPnr');
  btn.disabled = true; AppIcons.setLabel(btn, 'Fetching...');
  try {
    const res = await fetch('/api/pnr/' + pnr).catch(() => { throw new Error('Could not connect. Check your internet and try again.'); });
    const d = await res.json().catch(() => null);
    if (!isCurrent()) return;
    if (!res.ok || !d) throw new Error((d && d.error) || 'Could not fetch this PNR. The service may be busy, so please try again.');

    applyApi(d);
    let dateWarning = '';
    try {
      if (!await fillOriginDateFromSchedule(d, isCurrent) && !$('originDate').value) {
        dateWarning = ' Could not determine the originating date from the train schedule.';
      }
    } catch (err) {
      dateWarning = ` Could not determine the originating date: ${err.message}`;
    }
    if (!isCurrent()) return;
    FIELDS.forEach(id => { if ($(id).value && rowOf(id).classList.contains('bad')) check(id); });

    const { cached, ...api } = d;
    PnrHistory.save(pnr, { api, form: snapshot(), filled: snapshot() });
    if (typeof PushAlerts !== 'undefined') PushAlerts.watch(pnr);
    showHistory();

    pnrHint((d.mock
      ? 'Filled with sample data because the server is in mock mode (USE_MOCK=true).'
      : 'Filled from PNR status. Add the passenger name and mobile number, then check everything.')
      + dateWarning, !dateWarning);
    return true;
  } catch (err) {
    if (!isCurrent()) return;
    pnrHint(err.message, false);
    rowOf('pnr').classList.add('bad');
    return false;
  } finally {
    if (isCurrent()) resetFetchButton();
  }
}

/* ---------- Saved PNRs: type a PNR once, never again ---------- */
// Everything except the signer block (which is kept separately) belongs to the PNR
const PER_PNR = FIELDS.filter(id => SIGNER[id] === undefined);
const snapshot = () => Object.fromEntries(PER_PNR.map(id => [id, $(id).value]));

function showHistory() {
  PnrHistory.render($('history'), loadPnr);
}
window.addEventListener('pnr-history-updated', showHistory);
window.addEventListener('pnr-backup-message', e => say(e.detail.message, e.detail.bad));

// Puts back what the user changed by hand. `filled` is what the ticket gave at the time, so
// untouched values follow the latest ticket while edited ones are kept.
function restoreEdits(entry, ids = PER_PNR) {
  const { form: saved = {}, filled, api } = entry;
  ids.forEach(id => {
    if (id === 'pnr' || !saved[id]) return;
    const untouched = filled
      ? saved[id] === filled[id]
      // Older entries stored the ticket's first station as the boarding station.
      : id === 'from' && saved.from === formatStation(api.from, api.fromName);
    if (!untouched || !$(id).value) $(id).value = saved[id];
  });
}

// Bring back everything saved for a PNR
async function loadPnr(pnr) {
  const run = ++fillRun;
  resetFetchButton();
  const isCurrent = () => run === fillRun;
  const e = PnrHistory.get(pnr);
  const requestOf = $('requestOf').value;
  const hasSavedForm = !!(e && e.form);
  $('pnr').value = pnr;
  lastPnr = pnr;
  formPnr = pnr;
  // Restore saved form details, or keep the current requestor for status-only entries.
  PER_PNR.forEach(id => { if (id !== 'pnr') $(id).value = (hasSavedForm && e.form[id]) || ''; });
  if (!hasSavedForm) $('requestOf').value = requestOf;
  let dateWarning = '';
  const patch = {};
  if (e && e.api) {
    applyApi(e.api);
    const ticketValues = snapshot();
    restoreEdits(e); // show the user's values straight away; the schedule can take a few seconds
    const shownBefore = snapshot();
    let scheduleValues = {};
    try {
      const found = await fillOriginDateFromSchedule(e.api, isCurrent);
      if (!isCurrent()) return;
      scheduleValues = { originFrom: $('originFrom').value, originDate: $('originDate').value };
      if (!found && !$('originDate').value) {
        dateWarning = ' Could not determine the originating date from the train schedule.';
      }
    } catch (err) {
      if (!isCurrent()) return;
      dateWarning = ` Could not determine the originating date: ${err.message}`;
    }
    patch.filled = { ...ticketValues, ...scheduleValues };
    // Only the origin came from the schedule, so only the origin may need putting back. Other
    // fields are left alone: the user may have been typing in them while it loaded.
    restoreEdits(e, ['originFrom', 'originDate']);
    ['originFrom', 'originDate'].forEach(id => { if (!$(id).value) $(id).value = shownBefore[id]; });
  }
  if (hasSavedForm) {
    const legacyDate = e.form.date;
    if (!$('originDate').value && legacyDate) $('originDate').value = toDisplayDate(legacyDate) || legacyDate;
    if (!$('boardingDate').value && legacyDate) $('boardingDate').value = toDisplayDate(legacyDate) || legacyDate;
    if (!e.api) ['originFrom', 'from', 'to'].forEach(loadStationSuggestionsIfPresent);
    pnrHint('Loaded the details you saved for this PNR.' + dateWarning, !dateWarning);
  } else if (e && e.api) {
    pnrHint('Filled from your earlier PNR status check. Add the passenger name and mobile number.' + dateWarning, !dateWarning);
  }
  form.querySelectorAll('.row').forEach(r => {
    r.classList.remove('bad');
    r.querySelectorAll('[aria-invalid]').forEach(field => field.removeAttribute('aria-invalid'));
  });
  refreshPairedFields();
  fitAllInputText();
  if (patch.filled) patch.form = snapshot();
  PnrHistory.save(pnr, patch);   // moves it to the top
  showHistory();
  form.dispatchEvent(new Event('input')); // refreshes the "From PNR / Edited" labels
}

// Save the current form under its PNR (only when the PNR is a valid 10 digits)
function rememberNow() {
  const pnr = $('pnr').value.trim();
  if (!/^\d{10}$/.test(pnr)) return;
  PnrHistory.save(pnr, { form: snapshot() });
  showHistory();
}
// The form left the page as a picture, a share or a print, so its request counts as made.
function markFormMade() {
  const pnr = $('pnr').value.trim();
  if (!/^\d{10}$/.test(pnr)) return;
  rememberNow();
  PnrHistory.markForm(pnr);
  showHistory();
}
let rememberTimer;
const rememberSoon = () => { clearTimeout(rememberTimer); rememberTimer = setTimeout(rememberNow, 500); };

let lastPnr = '';

/* ---------- Signature ---------- */
const NAVY = '#14284B';
const dlg = $('sigDialog');
const pad = $('pad'), pctx = pad.getContext('2d');
let tab = 'draw', inked = false, drawing = false, upSource = null;
let keyboardPenDown = false, keyboardPoint = null;
const padCursor = $('padCursor');

function setSignature(url) {
  const box = $('sigImg');
  box.innerHTML = '';
  if (url) {
    const img = new Image(); img.src = url; img.alt = 'Signature'; box.appendChild(img);
  } else {
    box.innerHTML = '<span class="sig-empty">No signature added</span>';
  }
  AppIcons.setLabel($('sigOpen'), url ? 'Change' : 'Add signature');
  $('sigRemove').hidden = !url;
  try { url ? localStorage.setItem(SIG_KEY, url) : localStorage.removeItem(SIG_KEY); } catch (e) {}
}

function sizePad() {
  const r = pad.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  pad.width = Math.round(r.width * dpr); pad.height = Math.round(r.height * dpr);
  pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  pctx.lineWidth = 2.6; pctx.lineCap = 'round'; pctx.lineJoin = 'round'; pctx.strokeStyle = NAVY;
  inked = false;
  keyboardPenDown = false;
  keyboardPoint = { x: r.width / 2, y: r.height / 2 };
  updatePadCursor();
}
const pos = e => { const r = pad.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function updatePadCursor() {
  if (!keyboardPoint) return;
  padCursor.style.left = `${keyboardPoint.x}px`;
  padCursor.style.top = `${keyboardPoint.y}px`;
  padCursor.classList.toggle('pen-down', keyboardPenDown);
  padCursor.hidden = document.activeElement !== pad;
}
function moveKeyboardPen(dx, dy) {
  const previous = keyboardPoint;
  const next = {
    x: Math.max(0, Math.min(pad.clientWidth, previous.x + dx)),
    y: Math.max(0, Math.min(pad.clientHeight, previous.y + dy)),
  };
  if (keyboardPenDown && (next.x !== previous.x || next.y !== previous.y)) {
    pctx.beginPath();
    pctx.moveTo(previous.x, previous.y);
    pctx.lineTo(next.x, next.y);
    pctx.stroke();
    inked = true;
  }
  keyboardPoint = next;
  updatePadCursor();
}
pad.addEventListener('focus', updatePadCursor);
pad.addEventListener('blur', () => { padCursor.hidden = true; });
pad.addEventListener('keydown', event => {
  const step = event.shiftKey ? 12 : 4;
  const movement = {
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
  }[event.key];
  if (movement) {
    event.preventDefault();
    moveKeyboardPen(movement[0], movement[1]);
  } else if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
    event.preventDefault();
    keyboardPenDown = !keyboardPenDown;
    if (keyboardPenDown) {
      pctx.beginPath();
      pctx.moveTo(keyboardPoint.x, keyboardPoint.y);
      pctx.lineTo(keyboardPoint.x + 0.01, keyboardPoint.y + 0.01);
      pctx.stroke();
      inked = true;
    }
    $('padState').textContent = keyboardPenDown ? 'Pen down.' : 'Pen up.';
    updatePadCursor();
  }
});
pad.addEventListener('pointerdown', e => {
  keyboardPenDown = false;
  updatePadCursor();
  drawing = true; pad.setPointerCapture(e.pointerId);
  const [x, y] = pos(e); pctx.beginPath(); pctx.moveTo(x, y); pctx.lineTo(x + 0.01, y + 0.01); pctx.stroke(); inked = true;
});
pad.addEventListener('pointermove', e => { if (!drawing) return; const [x, y] = pos(e); pctx.lineTo(x, y); pctx.stroke(); });
['pointerup', 'pointercancel'].forEach(t => pad.addEventListener(t, () => { drawing = false; }));
$('padClear').addEventListener('click', () => {
  sizePad();
  $('padState').textContent = 'Canvas cleared. Pen up.';
});

// Crop empty margins so the signature fits the cell neatly
function trim(canvas) {
  const w = canvas.width, h = canvas.height, data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const p = 10, out = document.createElement('canvas');
  out.width = x1 - x0 + 1 + p * 2; out.height = y1 - y0 + 1 + p * 2;
  out.getContext('2d').drawImage(canvas, x0, y0, x1 - x0 + 1, y1 - y0 + 1, p, p, x1 - x0 + 1, y1 - y0 + 1);
  return out;
}

$('upFile').addEventListener('change', () => {
  const file = $('upFile').files[0];
  if (!file) return;
  const img = new Image();
  img.onload = () => { upSource = img; drawUpload(); URL.revokeObjectURL(img.src); };
  img.src = URL.createObjectURL(file);
});
$('upClean').addEventListener('change', drawUpload);
function drawUpload() {
  if (!upSource) return;
  const c = $('upView'), scale = Math.min(1, 700 / upSource.width);
  c.width = Math.round(upSource.width * scale); c.height = Math.round(upSource.height * scale);
  const x = c.getContext('2d');
  x.clearRect(0, 0, c.width, c.height); x.drawImage(upSource, 0, 0, c.width, c.height);
  if ($('upClean').checked) {
    const im = x.getImageData(0, 0, c.width, c.height), d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (lum > 215) d[i + 3] = 0; else if (lum > 160) d[i + 3] = Math.round(255 * (215 - lum) / 55);
    }
    x.putImageData(im, 0, 0);
  }
  c.hidden = false;
}

function switchTab(t) {
  tab = t;
  document.querySelectorAll('.tab').forEach(b => {
    const selected = b.dataset.tab === t;
    b.classList.toggle('on', selected);
    b.setAttribute('aria-selected', String(selected));
    b.tabIndex = selected ? 0 : -1;
  });
  document.querySelectorAll('.panel').forEach(p => { p.hidden = p.dataset.panel !== t; });
  $('sigMsg').textContent = '';
  if (t === 'draw') sizePad();
}

async function applySignature() {
  const msg = $('sigMsg'); msg.textContent = '';
  let src = null;
  if (tab === 'draw') {
    if (!inked) { msg.textContent = 'Draw your signature first.'; return; }
    src = pad;
  } else {
    if (!upSource) { msg.textContent = 'Choose an image first.'; return; }
    src = $('upView');
  }
  const out = trim(src);
  if (!out) { msg.textContent = 'Nothing to use yet. Try again.'; return; }
  setSignature(out.toDataURL('image/png'));
  dlg.close();
}

/* ---------- Share as image ---------- */
const YELLOW = '#fff176', NAVY_BG = '#14284b', GOLD = '#d9b66a', LABEL_BG = '#f1eadb', RULE = '#d9cdb4';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shown(id) {
  const v = $(id).value.trim();
  if (!v) return '';
  if (id === 'originDate' || id === 'boardingDate') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    return m ? `${m[3]}-${MONTHS[+m[2] - 1]}-${m[1]}` : v;
  }
  if (id === 'cls') return $('cls').selectedOptions[0].textContent;
  return v;
}

function loadImage(src) {
  return new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
}

// Draws the form exactly like the Excel sheet and returns it as a PNG
async function createImageBlob() {
  const W = 900, LW = 320, S = 2, ROW = 56, SIG = 120, BAR = 50, HEAD = 130, LOGO = 210;
  const SANS = `'Manrope', system-ui, sans-serif`, SERIF = `'Fraunces', Georgia, serif`;
  try { await Promise.all([document.fonts.load(`700 18px Manrope`), document.fonts.load(`600 30px Fraunces`)]); } catch (e) {}

  // Two different stations get a line each, so neither is shrunk to fit half a row.
  const twoStations = shown('originFrom').toUpperCase() !== shown('from').toUpperCase();
  const rowHeight = r => {
    if (r.type === 'signature') return SIG;
    if (r.id === 'originFrom' && twoStations) return ROW + 28;
    return ROW;
  };
  const H = HEAD + LOGO + ROWS.reduce((n, r) =>
    n + (r.id === 'boardingDate' || r.id === 'from' ? 0 : r.type === 'bar' ? BAR : rowHeight(r)), 0);
  const c = document.createElement('canvas');
  c.width = W * S; c.height = H * S;
  const x = c.getContext('2d');
  x.scale(S, S);
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);

  // header
  x.fillStyle = NAVY_BG; x.fillRect(0, 0, W, HEAD);
  x.textAlign = 'right'; x.textBaseline = 'middle'; x.fillStyle = GOLD; x.font = `700 16px ${SANS}`;
  x.fillText('NS 871(A)', W - 24, 26);
  x.textAlign = 'center'; x.fillStyle = '#fff'; x.font = `600 31px ${SERIF}`;
  x.fillText('REQUISITION FOR RESERVATION THROUGH', W / 2, 70);
  x.fillStyle = GOLD; x.fillText('EMERGENCY QUOTA', W / 2, 108);

  // logo
  const logo = await loadImage('irlogo.webp');
  if (logo) { const h = 170, w = logo.width * h / logo.height; x.drawImage(logo, (W - w) / 2, HEAD + (LOGO - h) / 2, w, h); }
  let y = HEAD + LOGO;

  const fit = (text, max, size, weight) => {
    x.font = `${weight} ${size}px ${SANS}`;
    const textWidth = x.measureText(text).width;
    if (textWidth > max) x.font = `${weight} ${Math.max(1, size * max / textWidth)}px ${SANS}`;
  };
  const line = (yy, w, col) => { x.fillStyle = col; x.fillRect(0, yy, W, w); };

  const sigImg = $('sigImg').querySelector('img');
  for (const r of ROWS) {
    if (r.id === 'boardingDate' || r.id === 'from') continue;
    if (r.type === 'bar') {
      x.fillStyle = NAVY_BG; x.fillRect(0, y, W, BAR);
      x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = `600 19px ${SERIF}`;
      x.fillText(r.label.toUpperCase(), W / 2, y + BAR / 2 + 1);
      y += BAR; continue;
    }
    const h = rowHeight(r);
    x.fillStyle = LABEL_BG; x.fillRect(0, y, LW, h);
    x.fillStyle = r.y ? YELLOW : '#fff'; x.fillRect(LW, y, W - LW, h);
    line(y, 1, RULE);
    if (r.type === 'signature') line(y, 3, NAVY_BG);
    x.fillStyle = '#b8924a'; x.fillRect(LW, y, 1, h);

    x.textAlign = 'left'; x.fillStyle = NAVY_BG; x.font = `700 15px ${SANS}`;
    x.fillText((r.id === 'originDate' ? 'JOURNEY DATES' : r.id === 'originFrom' ? 'FROM STATION' : r.label).toUpperCase(), 22, y + h / 2 + 1);

    if (r.type === 'signature') {
      if (sigImg && sigImg.naturalWidth) {
        const k = Math.min((SIG - 24) / sigImg.naturalHeight, (W - LW - 60) / sigImg.naturalWidth);
        const width = sigImg.naturalWidth * k;
        x.drawImage(sigImg, LW + (W - LW - width) / 2, y + (SIG - sigImg.naturalHeight * k) / 2, width, sigImg.naturalHeight * k);
      }
    } else if (r.id === 'originDate' || r.id === 'originFrom') {
      const half = (W - LW) / 2;
      const boardingField = r.id === 'originDate' ? 'boardingDate' : 'from';
      const leftLabel = r.id === 'originDate' ? 'ORIGINATING' : 'ORIGINATING STATION';
      const rightLabel = r.id === 'originDate' ? 'BOARDING' : 'BOARDING STATION';
      const firstValue = shown(r.id);
      const secondValue = shown(boardingField);
      x.fillStyle = '#1b2438';
      x.textAlign = 'center';
      const mainY = y + ROW / 2 + 1;
      if (firstValue && firstValue.toUpperCase() === secondValue.toUpperCase()) {
        const text = `${leftLabel} & ${rightLabel}: ${firstValue}`;
        fit(text, W - LW - 44, r.id === 'originDate' ? 18 : 17, 500);
        x.fillText(text, LW + half, mainY, W - LW - 44);
      } else if (r.id === 'originFrom') {
        [[leftLabel, firstValue, y + h / 2 - 17], [rightLabel, secondValue, y + h / 2 + 19]].forEach(([name, value, lineY]) => {
          const text = `${name}: ${value}`;
          fit(text, W - LW - 44, 18, 500);
          x.fillText(text, LW + half, lineY, W - LW - 44);
        });
      } else {
        const leftText = `${leftLabel}: ${firstValue}`;
        const rightText = `${rightLabel}: ${secondValue}`;
        const fieldWidth = half - 28;
        fit(leftText, fieldWidth, 18, 500);
        x.fillText(leftText, LW + half / 2, mainY, fieldWidth);
        fit(rightText, fieldWidth, 18, 500);
        x.fillText(rightText, LW + half + half / 2, mainY, fieldWidth);
      }
    } else {
      const text = shown(r.id);
      const fieldWidth = W - LW - 44;
      x.fillStyle = '#1b2438'; fit(text, fieldWidth, 22, 500);
      x.textAlign = 'center';
      x.fillText(text, LW + (W - LW) / 2, y + ROW / 2 + 1, fieldWidth);
    }
    y += h;
  }

  // frame
  x.strokeStyle = NAVY_BG; x.lineWidth = 3; x.strokeRect(1.5, 1.5, W - 3, H - 3);

  return new Promise((resolve, reject) => {
    c.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('Could not create the image.'));
    }, 'image/png');
  });
}

function downloadImage(blob, name) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

async function shareImage() {
  if (!validateAll()) return;
  rememberNow();

  const name = `NS871A_${$('pnr').value.trim() || 'form'}.png`;
  let blob;
  try {
    blob = await createImageBlob();
    const image = new File([blob], name, { type: 'image/png' });
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function' || !navigator.canShare({ files: [image] })) {
      downloadImage(blob, name);
      markFormMade();
      say('Image sharing is not supported in this browser; image downloaded instead.');
      return;
    }

    await navigator.share({ files: [image], title: 'NS 871(A) Emergency Quota Requisition' });
    markFormMade();
    say('Image shared.');
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return;
    if (blob) {
      try {
        downloadImage(blob, name);
        markFormMade();
        say('Could not open sharing; the image was downloaded instead.');
      } catch (downloadError) {
        say(downloadError.message || 'Could not share or download the image.', true);
      }
    } else {
      say(error.message || 'Could not create the image. Please try again.', true);
    }
  }
}

form.addEventListener('submit', e => { e.preventDefault(); shareImage(); });

$('reset').addEventListener('click', () => {
  const filledIn = FIELDS.some(id => SIGNER[id] === undefined && $(id).value.trim());
  if (filledIn && !confirm('Clear this form? PNRs already saved in this browser stay saved.')) return;
  fillRun += 1; // a lookup still running must not refill the cleared form
  resetFetchButton();
  showMoved(null);
  FIELDS.forEach(id => {
    if (SIGNER[id] === undefined) $(id).value = '';
    $(id).removeAttribute('aria-invalid');
    const hint = $(id + 'Hint');
    if (hint) { hint.textContent = ''; hint.classList.remove('ok', 'warn'); }
  });
  form.querySelectorAll('.row').forEach(r => r.classList.remove('bad', 'good', 'paired-separate'));
  refreshPairedFields();
  fitAllInputText();
  lastPnr = '';
  formPnr = '';
  window.dispatchEvent(new Event('requisition-cleared'));
  say('Form cleared. Signer settings and signature kept.');
});

$('downloadForm').addEventListener('click', async () => {
  if (!validateAll()) return;
  const button = $('downloadForm');
  button.disabled = true;
  AppIcons.setLabel(button, 'Creating image...');
  try {
    rememberNow();
    const name = `NS871A_${$('pnr').value.trim() || 'form'}.png`;
    const blob = await createImageBlob();
    downloadImage(blob, name);
    markFormMade();
    say('Image downloaded.');
  } catch (error) {
    say(error.message || 'Could not create the image. Please try again.', true);
  } finally {
    button.disabled = false;
    AppIcons.setLabel(button, 'Download image');
  }
});

/* ---------- Start ---------- */
buildRows();
initializeForm();
form.addEventListener('input', event => {
  if (event.target instanceof HTMLInputElement) fitInputText(event.target);
});
form.addEventListener('change', event => {
  if (event.target instanceof HTMLSelectElement) fitInputText(event.target);
});
window.addEventListener('resize', fitAllInputText);
window.addEventListener('beforeprint', fitAllInputText);
window.addEventListener('afterprint', fitAllInputText);
['originFrom', 'from', 'to'].forEach(id => $(id).setAttribute('list', 'stationList'));
$('train').setAttribute('list', 'trainList');
loadStations();
['originFrom', 'from', 'to'].forEach(id => {
  const value = $(id).value.trim();
  if (value) loadStations(value.split(/\s+-\s*/)[0]);
});
try { const s = localStorage.getItem(SIG_KEY); if (s) setSignature(s); } catch (e) {}

$('pnr').setAttribute('list', 'pnrList');
lastPnr = $('pnr').value.trim();
showHistory();

['mobile', 'signMobile'].forEach(id => $(id).addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, ''); }));

// Typing (or picking from the dropdown) a PNR you used before brings its saved details back.
// A new PNR is saved straight away.
$('pnr').addEventListener('input', e => {
  const v = e.target.value = e.target.value.replace(/\D/g, '');
  if (v !== lastPnr) {
    fillRun += 1; // a lookup still running belongs to the previous PNR
    resetFetchButton();
    showMoved(null);
  }
  if (v.length < 10) { lastPnr = ''; return; }
  if (v === lastPnr) return;
  lastPnr = v;
  if (PnrHistory.get(v)) loadPnr(v);
  else { startPnr(v); PnrHistory.save(v, { form: snapshot() }); showHistory(); }
});
['originFrom', 'from', 'to'].forEach(id => $(id).addEventListener('input', e => {
  e.target.value = e.target.value.toUpperCase();
  clearTimeout(stationTimers[id]);
  stationTimers[id] = setTimeout(() => {
    const query = e.target.value.replace(/^\s*/, '').split(/\s+-\s*/)[0];
    loadStations(query);
  }, 150);
}));
let trainTimer;
$('train').addEventListener('input', e => {
  clearTimeout(trainTimer);
  trainTimer = setTimeout(() => loadTrains(e.target.value), 200);
});
FIELDS.forEach(id => {
  const el = $(id);
  if (id === 'signName') {
    el.addEventListener('input', saveSignerName);
    el.addEventListener('change', saveSignerName);
  } else if (id !== 'pnr' && SIGNER[id] === undefined) {
    el.addEventListener('input', rememberSoon);
    el.addEventListener('change', rememberSoon);
  }
  el.addEventListener('blur', () => {
    if (!REQUIRED.includes(id) || !el.value.trim()) return;
    check(id);
    if (id === 'originDate' && $('boardingDate').value.trim()) check('boardingDate');
    if (id === 'boardingDate' && $('originDate').value.trim()) check('originDate');
  });
});
$('fetchPnr').addEventListener('click', fetchPnr);

// WhatsApp cannot share message text to other apps, so text arrives by pasting it.
async function useSharedPnr(pnr) {
  $('pnr').value = pnr;
  $('pnr').dispatchEvent(new Event('input', { bubbles: true }));
  return fetchPnr();
}
const pasteBox = $('pasteBox');
$('pasteMessage').addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) throw new Error('empty');
    pasteBox.hidden = true;
    await ShareImport.analyze(text, useSharedPnr);
  } catch (error) {
    pasteBox.hidden = false;
    pasteBox.focus();
    ShareImport.show('Clipboard access was blocked or empty. Paste the message into the box below.');
  }
});
pasteBox.addEventListener('paste', event => {
  const text = (event.clipboardData && event.clipboardData.getData('text')) || '';
  if (!text.trim()) return;
  event.preventDefault();
  pasteBox.value = text;
  ShareImport.analyze(text, useSharedPnr);
});
// Pasting a whole message into the PNR box picks out the PNR instead of mangling the digits.
$('pnr').addEventListener('paste', event => {
  const text = (event.clipboardData && event.clipboardData.getData('text')) || '';
  if (/^\s*\d{10}\s*$/.test(text) || !PnrExtract.extractPnrs(text).length) return;
  event.preventDefault();
  ShareImport.analyze(text, useSharedPnr);
});

// Opened through the share sheet (e.g. WhatsApp -> Rail Journey): find the PNR and fill the form.
(function handleShare() {
  const status = new URLSearchParams(location.search).get('share');
  if (!status) return;
  history.replaceState(null, '', location.pathname);
  if (status !== '1') {
    const box = $('shareImport');
    box.hidden = false;
    box.className = 'share-import no-print bad';
    box.textContent = status === 'unavailable'
      ? 'Sharing needs the installed app. Install Rail Journey from your browser, then share again.'
      : 'The shared content could not be received. Type the PNR manually below.';
    return;
  }
  // An app update must not reload the page now: the shared content can be read only once.
  document.dispatchEvent(new Event('input'));
  ShareImport.run(useSharedPnr);
})();
$('pnr').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); fetchPnr(); } });

$('sigOpen').addEventListener('click', () => { dlg.showModal(); switchTab('draw'); $('tabDraw').focus(); });
$('sigRemove').addEventListener('click', () => setSignature(''));
$('sigClose').addEventListener('click', () => dlg.close());
$('sigCancel').addEventListener('click', () => dlg.close());
dlg.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    dlg.close();
  }
});
$('sigApply').addEventListener('click', applySignature);
document.querySelectorAll('.tab').forEach((button, index, tabs) => {
  button.addEventListener('click', () => switchTab(button.dataset.tab));
  button.addEventListener('keydown', event => {
    const targetIndex = event.key === 'Home' ? 0
      : event.key === 'End' ? tabs.length - 1
        : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (index + 1) % tabs.length
          : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (index - 1 + tabs.length) % tabs.length
            : -1;
    if (targetIndex < 0) return;
    event.preventDefault();
    const next = tabs[targetIndex];
    switchTab(next.dataset.tab);
    next.focus();
  });
});
