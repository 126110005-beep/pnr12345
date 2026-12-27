// Train enquiries conveniences: Today/Tomorrow date chips and recent searches.
(() => {
  const $ = id => document.getElementById(id);
  const KEY = 'rail-journey-recent-searches-v1';
  const MAX_RECENT = 4;

  /* ---------- Date shortcuts ---------- */
  function localDate(offset) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  [['runningDate', [['Yesterday', -1], ['Today', 0], ['Tomorrow', 1]]], ['betweenDate', [['Today', 0], ['Tomorrow', 1], ['In 2 days', 2]]]].forEach(([id, options]) => {
    const input = $(id);
    if (!input) return;
    const group = document.createElement('div');
    group.className = 'date-chips';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Quick dates');
    options.forEach(([label, offset]) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip-btn';
      chip.textContent = label;
      chip.addEventListener('click', () => {
        input.value = localDate(offset);
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      group.appendChild(chip);
    });
    input.closest('label').after(group);
  });

  /* ---------- Recent searches ---------- */
  const forms = {
    runningForm: { fields: ['runningTrain'], text: v => v.runningTrain.split(/\s+-\s*/)[0] },
    liveStationForm: { fields: ['liveStationCode'], text: v => v.liveStationCode.split(/\s+-\s*/)[0] },
    betweenForm: { fields: ['betweenFrom', 'betweenTo'], text: v => `${v.betweenFrom.split(/\s+-\s*/)[0]} \u2192 ${v.betweenTo.split(/\s+-\s*/)[0]}` },
    scheduleForm: { fields: ['scheduleTrain'], text: v => v.scheduleTrain.split(/\s+-\s*/)[0] },
    stationForm: { fields: ['stationCode'], text: v => v.stationCode.split(/\s+-\s*/)[0] },
  };

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (error) { return {}; }
  }
  function write(data) {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (error) { /* storage full or blocked: recents are optional */ }
  }

  function render(formId) {
    const form = $(formId);
    let box = form.nextElementSibling;
    if (!box || !box.classList.contains('recent-chips')) {
      box = document.createElement('div');
      box.className = 'recent-chips';
      form.after(box);
    }
    box.replaceChildren();
    const items = read()[formId] || [];
    if (!items.length) return;
    const label = document.createElement('span');
    label.textContent = 'Recent';
    box.appendChild(label);
    items.forEach(item => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip-btn';
      chip.textContent = item.text;
      chip.addEventListener('click', () => {
        Object.entries(item.values).forEach(([id, value]) => { $(id).value = value; });
        form.requestSubmit();
      });
      box.appendChild(chip);
    });
  }

  Object.entries(forms).forEach(([formId, config]) => {
    const form = $(formId);
    if (!form) return;
    form.addEventListener('submit', () => {
      const values = Object.fromEntries(config.fields.map(id => [id, $(id).value.trim()]));
      if (Object.values(values).some(v => !v)) return;
      const data = read();
      const text = config.text(values);
      const items = (data[formId] || []).filter(item => item.text !== text);
      items.unshift({ text, values });
      data[formId] = items.slice(0, MAX_RECENT);
      write(data);
      render(formId);
    });
    render(formId);
  });
})();
