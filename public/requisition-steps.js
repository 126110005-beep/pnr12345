// Requisition form: guided steps on screen. The sheet itself is unchanged, so printing
// and the shared/downloaded image still contain every row.
(() => {
  if (typeof ROWS === 'undefined' || !document.getElementById('rows')) return;
  const STEPS = [
    { key: 'pnr', label: 'PNR', title: 'Start with the PNR', fields: ['pnr'] },
    { key: 'journey', label: 'Journey', title: 'Check the journey', fields: ['train', 'originDate', 'boardingDate', 'originFrom', 'from', 'to', 'berths', 'cls'] },
    { key: 'passenger', label: 'Passenger', title: 'Passenger details', fields: ['requestOf', 'passenger', 'mobile'] },
    { key: 'sign', label: 'Signature', title: 'Sign the request', fields: ['signature', 'signName', 'designation', 'contactNo', 'signMobile', 'officeAddress'] },
    { key: 'review', label: 'Review', title: 'Review and share', fields: [] },
  ];
  const REVIEW = STEPS.length - 1;
  const rows = Array.from(document.querySelectorAll('#rows > .row'));
  const stepOfRow = row => {
    const first = (row.dataset.f || '').split(' ')[0];
    const index = STEPS.findIndex(step => step.fields.includes(first));
    return index < 0 ? 1 : index;
  };
  rows.forEach(row => { row.dataset.step = String(stepOfRow(row)); });

  /* ---------- UI ---------- */
  const form = document.getElementById('form');
  const stepper = document.createElement('nav');
  stepper.className = 'stepper no-print';
  stepper.setAttribute('aria-label', 'Form steps');
  const list = document.createElement('ol');
  const dots = STEPS.map((step, index) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = `<span class="step-num">${index + 1}</span><span class="step-label">${step.label}</span>`;
    button.addEventListener('click', () => go(index));
    item.appendChild(button);
    list.appendChild(item);
    return button;
  });
  stepper.appendChild(list);
  const title = document.createElement('p');
  title.className = 'step-title no-print';
  title.setAttribute('aria-live', 'polite');
  (document.querySelector('.paste-bar') || form).before(stepper, title);

  const nav = document.createElement('div');
  nav.className = 'step-nav no-print';
  const back = document.createElement('button');
  back.type = 'button'; back.className = 'btn'; back.textContent = 'Back';
  const next = document.createElement('button');
  next.type = 'button'; next.className = 'btn primary'; next.textContent = 'Next';
  nav.append(back, next);
  form.after(nav);
  back.addEventListener('click', () => go(current - 1));
  next.addEventListener('click', () => {
    if (!stepIsValid(current)) return;
    go(current + 1);
  });

  let current = 0;
  const requiredIn = index => STEPS[index].fields.filter(id => REQUIRED.includes(id));
  function stepIsValid(index) {
    let first = null;
    requiredIn(index).forEach(id => { if (!check(id) && !first) first = id; });
    if (first) {
      document.getElementById(first).focus();
      say('Please fix the highlighted fields.', true);
    } else {
      say('');
    }
    return !first;
  }

  let go = function go(index) {
    current = Math.max(0, Math.min(REVIEW, index));
    document.body.dataset.step = STEPS[current].key;
    rows.forEach(row => { row.classList.toggle('step-hidden', current !== REVIEW && Number(row.dataset.step) !== current); });
    dots.forEach((button, i) => {
      button.parentElement.className = i < current ? 'done' : i === current ? 'now' : '';
      if (i === current) button.setAttribute('aria-current', 'step'); else button.removeAttribute('aria-current');
    });
    // Show ticks for fields that already hold valid values (e.g. filled from the PNR lookup).
    requiredIn(current).forEach(id => { if (document.getElementById(id).value.trim()) check(id); });
    fitAllInputText(); // a box cannot be measured while its step is hidden
    title.textContent = `Step ${current + 1} of ${STEPS.length}: ${STEPS[current].title}`;
    back.hidden = current === 0;
    next.hidden = current === REVIEW;
    next.textContent = current === REVIEW - 1 ? 'Review' : 'Next';
    stepper.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  /* ---------- Hooks into the existing form ---------- */
  // Jump to the journey step once a PNR lookup has filled the form.
  const originalHint = pnrHint;
  pnrHint = (text, ok) => {
    originalHint(text, ok);
    // The origin is filled from the train schedule after the ticket, and is not an edit.
    if (fetched && /^Filled/.test(text)) {
      ['originFrom', 'originDate'].forEach(id => { fetched[id] = valueOf(id); });
      refreshCues();
    }
    if (current === 0 && /^Filled/.test(text)) {
      setTimeout(() => { if (current === 0 && fetched && valueOf('pnr')) go(1); }, 500);
    }
  };
  // A failed full validation (e.g. Share image) shows the step that holds the problem.
  const originalValidateAll = validateAll;
  validateAll = () => {
    const ok = originalValidateAll();
    if (!ok) {
      const bad = document.querySelector('#rows > .row.bad');
      if (bad && current !== REVIEW) go(Number(bad.dataset.step));
    }
    return ok;
  };
  // Green tick on a row once its value is valid.
  const originalCheck = check;
  check = id => {
    const ok = originalCheck(id);
    const row = rowOf(id);
    // A row with two boxes is ticked only when both are filled (a hidden twin counts as filled).
    const filled = row && [...row.querySelectorAll('input, select')]
      .every(box => !REQUIRED.includes(box.id) || box.value.trim());
    if (row) row.classList.toggle('good', ok && !row.classList.contains('bad') && !row.querySelector('.hint.warn') && !!filled);
    return ok;
  };
  document.getElementById('form').addEventListener('input', event => {
    const id = event.target && event.target.id;
    if (id && REQUIRED.includes(id) && event.target.value.trim()) {
      const row = rowOf(id);
      if (row && row.classList.contains('good')) row.classList.remove('good');
    }
  });


  /* ---------- Live preview ---------- */
  const PREVIEW = [
    ['Train', ['train']], ['Journey date', ['boardingDate']], ['From', ['from']], ['To', ['to']],
    ['Berths', ['berths']], ['Class', ['cls']], ['PNR', ['pnr']], ['Passenger', ['passenger']], ['Mobile', ['mobile']],
  ];
  const preview = document.createElement('aside');
  preview.className = 'live-preview no-print';
  preview.setAttribute('aria-label', 'Live preview of the form');
  const previewTitle = document.createElement('h2');
  previewTitle.textContent = 'Preview';
  const previewList = document.createElement('dl');
  // Ticket status from the PNR lookup: shown here only, never written on the form itself.
  const waiting = document.createElement('div');
  waiting.className = 'waiting-status';
  waiting.hidden = true;
  let ticket = null;
  function waitingRows(passengers, newPnrs = []) {
    return (passengers || []).map((p, i) => ({
      number: String(p.number || i + 1),
      booking: p.bookingStatus || '\u2014',
      current: (p.currentStatus || '\u2014') + (/^\s*REL(D|EASED)?\b/i.test(p.currentStatus || '') && newPnrs.length ? ` \u2192 PNR ${newPnrs.join(', ')}` : ''),
      waitlisted: /WL/i.test(p.currentStatus || ''),
    }));
  }
  function renderWaiting() {
    const rows = ticket && ticket.pnr === valueOf('pnr') ? waitingRows(ticket.passengers, ticket.newPnrs) : [];
    waiting.hidden = !rows.length;
    waiting.replaceChildren();
    if (!rows.length) return;
    const table = document.createElement('table');
    const caption = table.createCaption();
    caption.textContent = 'Waiting status';
    const head = table.createTHead().insertRow();
    ['#', 'Booking status', 'Current status'].forEach(text => {
      const th = document.createElement('th'); th.scope = 'col'; th.textContent = text; head.appendChild(th);
    });
    const body = table.createTBody();
    rows.forEach(row => {
      const tr = body.insertRow();
      if (row.waitlisted) tr.className = 'wl';
      [row.number, row.booking, row.current].forEach(text => { tr.insertCell().textContent = text; });
    });
    waiting.appendChild(table);
  }
  preview.append(previewTitle, previewList, waiting);
  nav.before(preview);
  const valueOf = id => { const el = document.getElementById(id); return el ? (el.value || '').trim() : ''; };
  function renderPreview() {
    const activeFields = current === REVIEW ? [] : STEPS[current].fields;
    preview.hidden = current === REVIEW;
    previewList.replaceChildren();
    PREVIEW.forEach(([label, ids]) => {
      const value = ids.map(valueOf).filter(Boolean).join(' ');
      const row = document.createElement('div');
      if (ids.some(id => activeFields.includes(id))) row.className = 'now';
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd'); dd.textContent = value || '\u2014';
      if (!value) dd.className = 'empty';
      row.append(dt, dd);
      previewList.appendChild(row);
    });
    renderWaiting();
  }

  /* ---------- Source cues: fetched from the PNR or edited by hand ---------- */
  // Only these come from a PNR; the signer's and passenger's details never do.
  const TICKET_FIELDS = ['train', 'originDate', 'boardingDate', 'originFrom', 'from', 'to', 'berths', 'cls', 'pnr'];
  let fetched = null;
  const originalApplyApi = applyApi;
  applyApi = d => {
    originalApplyApi(d);
    ticket = { pnr: valueOf('pnr'), passengers: d.passengers, newPnrs: d.newPnrs };
    renderPreview();
    fetched = {};
    TICKET_FIELDS.forEach(id => { fetched[id] = valueOf(id); });
    refreshCues();
  };
  function refreshCues() {
    document.querySelectorAll('.src-chip').forEach(chip => chip.remove());
    if (!fetched) return;
    FIELDS.forEach(id => {
      if (!fetched[id]) return;
      const hint = document.getElementById(`${id}Hint`);
      if (!hint) return;
      const edited = valueOf(id) !== fetched[id];
      const chip = document.createElement('span');
      chip.className = 'src-chip' + (edited ? ' edited' : '');
      chip.dataset.i18nUi = '';
      chip.textContent = edited ? 'Edited' : 'From PNR';
      if (edited) {
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.textContent = 'Undo';
        reset.setAttribute('aria-label', 'Restore the value fetched from the PNR');
        reset.addEventListener('click', () => {
          const el = document.getElementById(id);
          el.value = fetched[id];
          el.dispatchEvent(new Event('input', { bubbles: true }));
          check(id);
          refreshCues();
          renderPreview();
        });
        chip.appendChild(reset);
      }
      hint.after(chip);
    });
  }

  // Language changes reload the page. Keep only the data needed for source cues
  // and the preview, and never attach it to a different PNR.
  function cleanTicketMetadata(metadata) {
    const pnr = valueOf('pnr');
    if (!/^\d{10}$/.test(pnr) || metadata?.ticket?.pnr !== pnr
      || metadata?.fetched?.pnr !== pnr || !Array.isArray(metadata.ticket.passengers)) return null;
    const source = metadata.fetched;
    const fetchedValues = Object.fromEntries(TICKET_FIELDS
      .filter(id => typeof source[id] === 'string').map(id => [id, source[id]]));
    const passengers = metadata.ticket.passengers.filter(p => p && typeof p === 'object').map(p => ({
      number: String(p.number || ''), bookingStatus: String(p.bookingStatus || ''),
      currentStatus: String(p.currentStatus || ''),
    }));
    const newPnrs = Array.isArray(metadata.ticket.newPnrs)
      ? metadata.ticket.newPnrs.filter(p => typeof p === 'string' && /^\d{10}$/.test(p)) : [];
    return { fetched: fetchedValues, ticket: { pnr, passengers, newPnrs } };
  }
  window.captureRailTicketMetadata = () => cleanTicketMetadata({ fetched, ticket });

  /* ---------- Signature library ---------- */
  const SIGS_KEY = 'ns871a-signature-library';
  const readSigs = () => { try { const v = JSON.parse(localStorage.getItem(SIGS_KEY)); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const writeSigs = list => { try { localStorage.setItem(SIGS_KEY, JSON.stringify(list.slice(0, 5))); } catch (e) { /* optional */ } };
  const library = document.createElement('div');
  library.className = 'sig-library no-print';
  const sigCell = document.querySelector('#rows .sig-cell');
  if (sigCell) sigCell.appendChild(library);
  function renderLibrary() {
    library.replaceChildren();
    const list = readSigs();
    library.hidden = list.length < 2;
    if (list.length < 2) return;
    const label = document.createElement('span');
    label.textContent = 'Saved signatures';
    library.appendChild(label);
    list.forEach(url => {
      const item = document.createElement('span');
      item.className = 'sig-thumb';
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.setAttribute('aria-label', 'Use this saved signature');
      const img = new Image(); img.src = url; img.alt = '';
      pick.appendChild(img);
      pick.addEventListener('click', () => setSignature(url));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'sig-del';
      del.setAttribute('aria-label', 'Delete this saved signature');
      del.textContent = '\u00d7';
      del.addEventListener('click', () => { writeSigs(readSigs().filter(u => u !== url)); renderLibrary(); });
      item.append(pick, del);
      library.appendChild(item);
    });
  }
  const originalSetSignature = setSignature;
  setSignature = url => {
    originalSetSignature(url);
    if (url) writeSigs([url, ...readSigs().filter(u => u !== url)]);
    renderLibrary();
  };
  renderLibrary();

  /* ---------- Save as PDF (uses the browser's print dialog) ---------- */
  const pdfButton = document.getElementById('savePdf');
  if (pdfButton) {
    pdfButton.addEventListener('click', () => {
      if (!validateAll()) return;
      say('In the print dialog choose "Save as PDF".');
      window.print();
      markFormMade();
    });
  }

  document.getElementById('form').addEventListener('input', event => {
    if (event.target?.id === 'pnr' && fetched && valueOf('pnr') !== fetched.pnr) {
      fetched = null;
      ticket = null;
    }
    renderPreview();
    refreshCues();
  });
  document.getElementById('form').addEventListener('change', () => { renderPreview(); refreshCues(); });
  // Programmatic fills (PNR fetch, saved entries) do not fire events, so keep the preview in sync.
  setInterval(() => { if (!document.hidden) renderPreview(); }, 700);
  const goWithPreview = go;
  go = index => { goWithPreview(index); renderPreview(); refreshCues(); };
  window.addEventListener('requisition-cleared', () => {
    fetched = null;
    ticket = null;
    document.querySelectorAll('#rows > .row').forEach(row => row.classList.remove('good', 'bad'));
    go(0);
  });
  const restoredMetadata = cleanTicketMetadata(window.railRestoredTicketMetadata);
  delete window.railRestoredTicketMetadata;
  if (restoredMetadata) {
    fetched = restoredMetadata.fetched;
    ticket = restoredMetadata.ticket;
    showMoved(ticket, false);
  }
  renderPreview();

  const restored = STEPS.findIndex(step => step.key === window.railRestoredStep);
  go(restored < 0 ? 0 : restored);
})();
