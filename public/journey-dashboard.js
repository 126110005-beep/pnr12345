// Journey tools: overview dashboard, itinerary timeline, expense chart and profile avatars.
// Everything is read from the same browser storage / rendered lists as the main script.
(() => {
  const $ = id => document.getElementById(id);
  const hero = document.querySelector('.hero');
  if (!hero || !$('trips')) return;

  const read = key => {
    try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  };
  const inr = n => 'INR ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  /* ---------- Overview cards ---------- */
  const dash = document.createElement('section');
  dash.className = 'dash';
  dash.setAttribute('aria-label', 'Overview');
  hero.after(dash);

  function card(label, value, note, href) {
    const el = document.createElement(href ? 'a' : 'div');
    el.className = 'dash-card';
    if (href) el.href = href;
    const l = document.createElement('span'); l.className = 'dash-label'; l.textContent = label;
    const v = document.createElement('strong'); v.className = 'dash-value'; v.textContent = value;
    const n = document.createElement('small'); n.className = 'dash-note'; n.textContent = note;
    el.append(l, v, n);
    return el;
  }

  function daysUntil(dateText) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateText || ''));
    if (!m) return null;
    const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return Math.round((target - today) / 86400000);
  }

  function renderDash() {
    const trips = read('pnr-journeys-v1');
    const profiles = read('pnr-passenger-profiles-v1');
    const upcoming = trips.map(t => ({ t, d: daysUntil(t.date) })).filter(x => x.d !== null && x.d >= 0).sort((a, b) => a.d - b.d)[0];
    const spent = trips.reduce((sum, t) => sum + (Array.isArray(t.expenses) ? t.expenses : []).reduce((s, e) => s + Number(e.amount || 0), 0), 0);
    dash.replaceChildren(
      upcoming
        ? card('Next journey', upcoming.t.train || 'Train journey', `${upcoming.t.from} to ${upcoming.t.to} · ${upcoming.d === 0 ? 'today' : upcoming.d === 1 ? 'tomorrow' : `in ${upcoming.d} days`}`, '#plan')
        : card('Next journey', 'None planned', 'Save a journey to see it here', '#plan'),
      card('Saved journeys', String(trips.length), trips.length === 1 ? '1 itinerary on this device' : `${trips.length} itineraries on this device`, '#plan'),
      card('Total spent', inr(spent), 'Across all journeys', '#plan'),
      card('Passenger profiles', String(profiles.length), 'Saved on this device', '#profiles'),
    );
  }

  /* ---------- Itinerary timeline ---------- */
  function renderTimeline() {
    const summary = $('tripSummary');
    if (!summary) return;
    const items = Object.fromEntries([...summary.querySelectorAll('.summary-item')].map(item => [
      item.querySelector('strong') && item.querySelector('strong').textContent,
      item.querySelector('span') && item.querySelector('span').textContent,
    ]));
    summary.querySelectorAll('.trip-timeline').forEach(n => n.remove());
    if (!items.Route) return;
    const [from, to] = items.Route.split(' to ');
    const time = v => (v && v !== 'Not specified' ? v : '--:--');
    const tl = document.createElement('div');
    tl.className = 'trip-timeline';
    tl.innerHTML = '<div class="tl-end"><strong></strong><span></span></div><div class="tl-line" aria-hidden="true"><i></i></div><div class="tl-end tl-right"><strong></strong><span></span></div>';
    const ends = tl.querySelectorAll('.tl-end');
    ends[0].children[0].textContent = time(items.Departure); ends[0].children[1].textContent = from || '';
    ends[1].children[0].textContent = time(items.Arrival); ends[1].children[1].textContent = to || '';
    const date = document.createElement('p');
    date.className = 'tl-date';
    date.textContent = items['Journey date'] || '';
    tl.appendChild(date);
    summary.prepend(tl);
  }

  /* ---------- Expense chart ---------- */
  const palette = { Travel: '#2f6fd0', Food: '#d0762f', Stay: '#7c4dc8', 'Local transport': '#1f9d77', Other: '#8892a6' };
  function renderChart() {
    const host = $('expenses');
    if (!host) return;
    host.parentElement.querySelectorAll('.exp-chart').forEach(n => n.remove());
    const totals = {};
    host.querySelectorAll('.expense-item').forEach(row => {
      const category = row.querySelector('small') && row.querySelector('small').textContent;
      const amount = parseFloat(((row.querySelector('strong') || {}).textContent || '').replace(/[^\d.]/g, ''));
      if (category && Number.isFinite(amount)) totals[category] = (totals[category] || 0) + amount;
    });
    const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return;
    const sum = entries.reduce((s, [, v]) => s + v, 0);
    const chart = document.createElement('figure');
    chart.className = 'exp-chart';
    const bar = document.createElement('div');
    bar.className = 'exp-bar';
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', 'Spending by category: ' + entries.map(([c, v]) => `${c} ${inr(v)}`).join(', '));
    const legend = document.createElement('ul');
    legend.className = 'exp-legend';
    entries.forEach(([category, value]) => {
      const seg = document.createElement('span');
      seg.style.width = (value / sum * 100) + '%';
      seg.style.background = palette[category] || palette.Other;
      bar.appendChild(seg);
      const li = document.createElement('li');
      li.innerHTML = '<i></i><span></span><b></b>';
      li.querySelector('i').style.background = palette[category] || palette.Other;
      li.children[1].textContent = category;
      li.children[2].textContent = `${inr(value)} · ${Math.round(value / sum * 100)}%`;
      legend.appendChild(li);
    });
    chart.append(bar, legend);
    host.before(chart);
  }

  /* ---------- Profile avatars ---------- */
  function renderAvatars() {
    document.querySelectorAll('#profilesList .profile-item').forEach(item => {
      if (item.querySelector('.avatar')) return;
      const name = (item.querySelector('span') ? item.querySelector('span').textContent : '').split(' \u00b7 ')[0].trim();
      if (!name) return;
      const avatar = document.createElement('span');
      avatar.className = 'avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = name.split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
      item.prepend(avatar);
    });
  }

  /* ---------- Keep everything in sync ---------- */
  function refreshAll() { renderDash(); renderTimeline(); renderChart(); renderAvatars(); }
  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; refreshAll(); });
  };
  // Only watch the lists the main script rebuilds; our own additions live outside childList changes of these nodes.
  [$('trips'), $('profilesList'), $('expenses'), $('tripSummary')].forEach(node => {
    if (node) new MutationObserver(records => {
      if (records.every(r => [...r.addedNodes, ...r.removedNodes].every(n => n.nodeType === 1 && /trip-timeline|exp-chart|avatar/.test(n.className)))) return;
      queue();
    }).observe(node, { childList: true });
  });
  refreshAll();
})();
