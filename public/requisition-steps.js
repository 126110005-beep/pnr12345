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

  function go(index) {
    current = Math.max(0, Math.min(REVIEW, index));
    document.body.dataset.step = STEPS[current].key;
    rows.forEach(row => { row.classList.toggle('step-hidden', current !== REVIEW && Number(row.dataset.step) !== current); });
    dots.forEach((button, i) => {
      button.parentElement.className = i < current ? 'done' : i === current ? 'now' : '';
      if (i === current) button.setAttribute('aria-current', 'step'); else button.removeAttribute('aria-current');
    });
    // Show ticks for fields that already hold valid values (e.g. filled from the PNR lookup).
    requiredIn(current).forEach(id => { if (document.getElementById(id).value.trim()) check(id); });
    title.textContent = `Step ${current + 1} of ${STEPS.length}: ${STEPS[current].title}`;
    back.hidden = current === 0;
    next.hidden = current === REVIEW;
    next.textContent = current === REVIEW - 1 ? 'Review' : 'Next';
    stepper.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /* ---------- Hooks into the existing form ---------- */
  // Jump to the journey step once a PNR lookup has filled the form.
  const originalHint = pnrHint;
  pnrHint = (text, ok) => {
    originalHint(text, ok);
    if (current === 0 && /^Filled/.test(text)) setTimeout(() => go(1), 500);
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
    if (row) row.classList.toggle('good', ok && !!document.getElementById(id).value.trim());
    return ok;
  };
  document.getElementById('form').addEventListener('input', event => {
    const id = event.target && event.target.id;
    if (id && REQUIRED.includes(id) && event.target.value.trim()) {
      const row = rowOf(id);
      if (row && row.classList.contains('good')) row.classList.remove('good');
    }
  });

  go(0);
})();
