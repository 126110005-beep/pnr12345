// requisition.js — builds the NS 871(A) form, fills it from your /api/pnr route,
// and handles the signature (draw, type or upload).

const $ = id => document.getElementById(id);
const form = $('form');
const statusEl = $('status');

const CLASSES = [
  ['SL', 'SL - Sleeper Class'], ['3A', '3A - AC 3-Tier'], ['3E', '3E - AC 3-Tier Economy'], ['2A', '2A - AC 2-Tier'],
  ['1A', '1A - AC First Class'], ['CC', 'CC - AC Chair Car'], ['EC', 'EC - Executive Chair Car'], ['2S', '2S - Second Sitting'],
];

// One entry per row of the Excel sheet. y = yellow (to be filled), opt = optional (prints "-")
const ROWS = [
  { id: 'requestOf', label: 'Request of', y: 1 },
  { id: 'train', label: 'Train number / full name', y: 1 },
  { id: 'date', label: 'Date of journey', type: 'text', max: 10, inputMode: 'text', placeholder: 'DD-MM-YYYY', y: 1 },
  { id: 'berths', label: 'No. of berths', type: 'number', y: 1 },
  { id: 'cls', label: 'Travel class (code / full name)', type: 'select', y: 1 },
  { id: 'from', label: 'From station (code / full name)', up: 1, y: 1 },
  { id: 'to', label: 'To station (code / full name)', up: 1, y: 1 },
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
const REQUIRED = ['requestOf', 'train', 'date', 'berths', 'cls', 'from', 'to', 'pnr', 'passenger', 'mobile'];
// Default signer details: the name is editable; the other details stay preprinted
const SIGNER = {
  signName: 'MANISH GUPTA', designation: 'CMI CT GIM', contactNo: '093-48349',
  signMobile: '9724045398', officeAddress: 'AREA MANAGER OFFICE GANDHIDHAM KUTCH',
};
const LABEL = Object.fromEntries(ROWS.filter(r => r.id).map(r => [r.id, r.label]));
const LEGACY_DRAFT_KEY = 'ns871a-draft';
const SIG_KEY = 'ns871a-signature';
const SIGNER_KEY = 'ns871a-signer';

const RULES = {
  pnr: v => /^\d{10}$/.test(v) || 'PNR must be exactly 10 digits.',
  mobile: v => /^[6-9]\d{9}$/.test(v) || 'Enter a valid 10-digit mobile number.',
  berths: v => (Number.isInteger(Number(v)) && +v >= 1 && +v <= 99) || 'Enter a whole number from 1 to 99.',
  date: v => {
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(v);
    if (!m) return 'Enter the date as DD-MM-YYYY.';
    const day = Number(m[1]), month = Number(m[2]), year = Number(m[3]);
    const parsed = new Date(year, month - 1, day);
    return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
      || 'Enter a valid date.';
  },
  train: v => /^\d{4,6}(?:\s+.+)?$/.test(v) || 'Enter a valid train number, optionally followed by its name.',
  from: v => /^[A-Za-z0-9]{1,6}(?:\s*-\s*[^\r\n]+)?$/.test(v) || 'Use the station code or code and full name.',
  to: v => /^[A-Za-z0-9]{1,6}(?:\s*-\s*[^\r\n]+)?$/.test(v) || 'Use the station code or code and full name.',
};

/* ---------- Build the rows ---------- */
function buildRows() {
  const host = $('rows');
  ROWS.forEach((r, i) => {
    if (r.type === 'bar') {
      const d = document.createElement('div');
      d.className = 'bar'; d.textContent = r.label; host.appendChild(d);
      return;
    }
    const row = document.createElement('div');
    row.className = 'row' + (r.y ? ' y' : '') + (r.up ? ' upper' : '') + (r.type === 'signature' ? ' thick' : '');
    row.dataset.f = r.id || 'signature';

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
      host.appendChild(row);
      return;
    }

    const lab = document.createElement('label');
    lab.htmlFor = r.id; lab.textContent = r.label;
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
    hint.id = `${r.id}Hint`;
    el.setAttribute('aria-describedby', hint.id);

    if (r.fetch) {
      const wrap = document.createElement('div');
      wrap.className = 'with-btn';
      const b = document.createElement('button');
      b.type = 'button'; b.id = 'fetchPnr'; b.className = 'fetch';
      AppIcons.setButton(b, 'search', 'Fetch details');
      wrap.append(el, b);
      cell.append(wrap, hint);
    } else {
      cell.append(el, hint);
    }

    row.append(lab, cell);
    host.appendChild(row);
  });
}

async function loadStations(query) {
  if (!navigator.onLine) {
    say('Station suggestions need internet. Enter the station manually.', true);
    return;
  }
  try {
    const res = await fetch('/api/stations?q=' + encodeURIComponent(query || ''));
    if (!res.ok) {
      say('Station suggestions could not be loaded. Enter the station manually.', true);
      return;
    }
    const stations = await res.json();
    const list = $('stationList');
    list.innerHTML = '';
    stations.forEach(({ code, name }) => {
      const option = document.createElement('option');
      option.value = `${code} - ${name}`;
      list.appendChild(option);
    });
  } catch (e) {
    say('Station suggestions could not be loaded. Enter the station manually.', true);
  }
}

async function loadTrains(query) {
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
    if (!res.ok) {
      say('Train suggestions could not be loaded. Enter the train manually.', true);
      return;
    }
    const trains = await res.json();
    list.innerHTML = '';
    trains.forEach(({ number, name }) => {
      const option = document.createElement('option');
      option.value = `${number} - ${name}`;
      list.appendChild(option);
    });
  } catch (e) {
    say('Train suggestions could not be loaded. Enter the train manually.', true);
  }
}

const rowOf = id => form.querySelector(`.row[data-f="${id}"]`);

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
  const row = rowOf(id);
  row.classList.toggle('bad', !!msg);
  $(id).setAttribute('aria-invalid', String(!!msg));
  row.querySelector('.hint').textContent = msg;
  row.querySelector('.hint').classList.remove('ok');
  return !msg;
}

function validateAll() {
  let first = null;
  REQUIRED.forEach(id => { if (!check(id) && !first) first = id; });
  if (first) { $(first).focus(); say('Please fix the highlighted fields.', true); }
  return !first;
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
function toClassCode(s) {
  const c = String(s || '').toUpperCase().replace(/\s/g, '');
  const map = { '1AC': '1A', '2AC': '2A', '3AC': '3A', '3ECO': '3E', SLEEPER: 'SL' };
  const code = map[c] || c;
  return CLASSES.some(([v]) => v === code) ? code : '';
}
function setVal(id, v) { if (v !== undefined && v !== null && v !== '') $(id).value = v; }
function setApiVal(id, v) { $(id).value = v == null ? '' : String(v); }
function formatStation(code, name) {
  const c = String(code || '').trim().toUpperCase();
  const n = String(name || '').trim().toUpperCase();
  if (!c) return n;
  if (!n || n === c || n.includes(c)) return c;
  return `${c} - ${n}`;
}
// Puts a PNR status result into the form (used by "Fetch details" and by saved PNRs)
function applyApi(d) {
  setApiVal('train', [d.trainNumber, d.trainName].filter(Boolean).join(' - '));
  setApiVal('date', toDisplayDate(d.journeyDate));
  setApiVal('cls', toClassCode(d.travelClass));
  setApiVal('from', formatStation(d.from, d.fromName));
  setApiVal('to', formatStation(d.to, d.toName));
  if (d.passengers && d.passengers.length) setVal('berths', d.passengers.length);
}

function pnrHint(text, ok) {
  const hint = rowOf('pnr').querySelector('.hint');
  hint.textContent = text;
  hint.classList.toggle('ok', !!ok);
}

async function fetchPnr() {
  const pnr = $('pnr').value.trim();
  if (!check('pnr') || !pnr) return;
  const btn = $('fetchPnr');
  btn.disabled = true; AppIcons.setLabel(btn, 'Fetching...');
  try {
    const res = await fetch('/api/pnr/' + pnr);
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || 'Could not fetch this PNR.');

    applyApi(d);
    FIELDS.forEach(id => { if ($(id).value && rowOf(id).classList.contains('bad')) check(id); });

    const { cached, ...api } = d;
    PnrHistory.save(pnr, { api, form: snapshot() });
    showHistory();

    pnrHint(d.mock
      ? 'Filled with sample data because the server is in mock mode (USE_MOCK=true).'
      : 'Filled from PNR status. Add the passenger name and mobile number, then check everything.', true);
  } catch (err) {
    pnrHint(err.message, false);
    rowOf('pnr').classList.add('bad');
  } finally {
    btn.disabled = false; AppIcons.setLabel(btn, 'Fetch details');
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

// Bring back everything saved for a PNR
function loadPnr(pnr) {
  const e = PnrHistory.get(pnr);
  const requestOf = $('requestOf').value;
  const hasSavedForm = !!(e && e.form);
  $('pnr').value = pnr;
  lastPnr = pnr;
  // Restore saved form details, or keep the current requestor for status-only entries.
  PER_PNR.forEach(id => { if (id !== 'pnr') $(id).value = (e && e.form && e.form[id]) || ''; });
  if (!hasSavedForm) $('requestOf').value = requestOf;
  if (e && e.form && e.form.date) $('date').value = toDisplayDate(e.form.date) || e.form.date;
  if (e && e.form) {
    if (e.api) applyApi(e.api);
    pnrHint('Loaded the details you saved for this PNR.', true);
  } else if (e && e.api) {
    applyApi(e.api);
    pnrHint('Filled from your earlier PNR status check. Add the passenger name and mobile number.', true);
  }
  form.querySelectorAll('.row').forEach(r => r.classList.remove('bad'));
  PnrHistory.save(pnr);   // moves it to the top
  showHistory();
}

// Save the current form under its PNR (only when the PNR is a valid 10 digits)
function rememberNow() {
  const pnr = $('pnr').value.trim();
  if (!/^\d{10}$/.test(pnr)) return;
  PnrHistory.save(pnr, { form: snapshot() });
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
  if (id === 'date') { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? `${m[3]}-${MONTHS[+m[2] - 1]}-${m[1]}` : v; }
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

  const H = HEAD + LOGO + ROWS.reduce((n, r) => n + (r.type === 'bar' ? BAR : r.type === 'signature' ? SIG : ROW), 0);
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
  const logo = await loadImage('irlogo.png?v=865ca9d');
  if (logo) { const h = 170, w = logo.width * h / logo.height; x.drawImage(logo, (W - w) / 2, HEAD + (LOGO - h) / 2, w, h); }
  let y = HEAD + LOGO;

  const fit = (text, max, size, weight) => {
    let f = size; x.font = `${weight} ${f}px ${SANS}`;
    while (x.measureText(text).width > max && f > 13) { f--; x.font = `${weight} ${f}px ${SANS}`; }
  };
  const line = (yy, w, col) => { x.fillStyle = col; x.fillRect(0, yy, W, w); };

  const sigImg = $('sigImg').querySelector('img');
  for (const r of ROWS) {
    if (r.type === 'bar') {
      x.fillStyle = NAVY_BG; x.fillRect(0, y, W, BAR);
      x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = `600 19px ${SERIF}`;
      x.fillText(r.label.toUpperCase(), W / 2, y + BAR / 2 + 1);
      y += BAR; continue;
    }
    const h = r.type === 'signature' ? SIG : ROW;
    x.fillStyle = LABEL_BG; x.fillRect(0, y, LW, h);
    x.fillStyle = r.y ? YELLOW : '#fff'; x.fillRect(LW, y, W - LW, h);
    line(y, 1, RULE);
    if (r.type === 'signature') line(y, 3, NAVY_BG);
    x.fillStyle = '#b8924a'; x.fillRect(LW, y, 1, h);

    x.textAlign = 'left'; x.fillStyle = NAVY_BG; x.font = `700 15px ${SANS}`;
    x.fillText(r.label.toUpperCase(), 22, y + h / 2 + 1);

    if (r.type === 'signature') {
      if (sigImg && sigImg.naturalWidth) {
        const k = Math.min((SIG - 24) / sigImg.naturalHeight, (W - LW - 60) / sigImg.naturalWidth);
        const width = sigImg.naturalWidth * k;
        x.drawImage(sigImg, LW + (W - LW - width) / 2, y + (SIG - sigImg.naturalHeight * k) / 2, width, sigImg.naturalHeight * k);
      }
    } else {
      x.fillStyle = '#1b2438'; fit(shown(r.id), W - LW - 44, 22, 500);
      x.textAlign = 'center';
      x.fillText(shown(r.id), LW + (W - LW) / 2, y + h / 2 + 1);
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
      say('Image sharing is not supported in this browser; image downloaded instead.');
      return;
    }

    await navigator.share({ files: [image], title: 'NS 871(A) Emergency Quota Requisition' });
    say('Image shared.');
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return;
    if (blob) {
      try {
        downloadImage(blob, name);
        say('Could not open sharing; the image was downloaded instead.');
      } catch (downloadError) {
        say(downloadError.message || 'Could not share or download the image.', true);
      }
    } else {
      say(error.message || 'Could not create the image. Please try again.', true);
    }
  }
}

async function submitToOfficer() {
  if (!validateAll()) return;
  const submitButton = $('submitOfficer');
  submitButton.disabled = true;
  AppIcons.setLabel(submitButton, 'Submitting...');
  try {
    const payload = {
      pnr: $('pnr').value.trim(),
      requestOf: $('requestOf').value.trim(),
      train: $('train').value.trim(),
      date: $('date').value.trim(),
      berths: $('berths').value.trim(),
      cls: $('cls').value.trim(),
      from: $('from').value.trim(),
      to: $('to').value.trim(),
      passenger: $('passenger').value.trim(),
      mobile: $('mobile').value.trim(),
      signName: $('signName').value.trim(),
      designation: $('designation').value.trim(),
      signMobile: $('signMobile').value.trim(),
      officeAddress: $('officeAddress').value.trim(),
    };
    const response = await fetch('/api/requisitions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not submit the requisition.');
    rememberNow();
    say(`Submitted. Reference: ${result.reference}`);
  } catch (error) {
    say(error.message || 'Could not submit the requisition.', true);
  } finally {
    submitButton.disabled = false;
    AppIcons.setLabel(submitButton, 'Submit to officer');
  }
}

form.addEventListener('submit', e => { e.preventDefault(); shareImage(); });
$('submitOfficer').addEventListener('click', submitToOfficer);

$('reset').addEventListener('click', () => {
  FIELDS.forEach(id => {
    if (SIGNER[id] === undefined) $(id).value = '';
    $(id).removeAttribute('aria-invalid');
  });
  form.querySelectorAll('.row').forEach(r => { r.classList.remove('bad'); const h = r.querySelector('.hint'); if (h) { h.textContent = ''; h.classList.remove('ok'); } });
  lastPnr = '';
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
['from', 'to'].forEach(id => $(id).setAttribute('list', 'stationList'));
$('train').setAttribute('list', 'trainList');
loadStations();
try { const s = localStorage.getItem(SIG_KEY); if (s) setSignature(s); } catch (e) {}

$('pnr').setAttribute('list', 'pnrList');
lastPnr = $('pnr').value.trim();
showHistory();

['mobile', 'signMobile'].forEach(id => $(id).addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, ''); }));

// Typing (or picking from the dropdown) a PNR you used before brings its saved details back.
// A new PNR is saved straight away.
$('pnr').addEventListener('input', e => {
  const v = e.target.value = e.target.value.replace(/\D/g, '');
  if (v.length < 10) { lastPnr = ''; return; }
  if (v === lastPnr) return;
  lastPnr = v;
  if (PnrHistory.get(v)) loadPnr(v);
  else { PnrHistory.save(v, { form: snapshot() }); showHistory(); }
});
let stationTimer;
['from', 'to'].forEach(id => $(id).addEventListener('input', e => {
  e.target.value = e.target.value.toUpperCase();
  clearTimeout(stationTimer);
  stationTimer = setTimeout(() => {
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
  el.addEventListener('blur', () => { if (REQUIRED.includes(id) && el.value.trim()) check(id); });
});
$('fetchPnr').addEventListener('click', fetchPnr);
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
