// The page behind a pickup link. The station and coach are read from the part of the address
// after #, so the server is asked only for the train and its date.
(() => {
  const $ = id => document.getElementById(id);
  const PARTS = { front: 'Near the front of the train', middle: 'Near the middle of the train', back: 'Near the back of the train' };
  const REFRESH_MS = 60 * 1000;
  let link = null;
  let shown = null; // the last answer, kept when an update fails
  let asked = 0;

  function add(parent, tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }
  const format = (time, options) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options }).format(time);
  const clock = time => format(time, { hour: 'numeric', minute: '2-digit' });

  function message(text) {
    const box = $('arrival');
    box.replaceChildren();
    add(box, 'p', text, 'pickup-message');
  }

  function fact(list, label, value) {
    const row = add(list, 'div');
    add(row, 'dt', label);
    add(row, 'dd', value);
    return row;
  }

  function draw(failed) {
    const { run, readAt } = shown;
    const now = Date.now();
    const said = PickupRules.arrival(run, link, now);
    $('pickupActions').hidden = false;
    if (!said) {
      message(run.STNS && run.STNS.length ? 'This train does not stop at the station in this link.' : 'No live position for this date');
      return;
    }
    const box = $('arrival');
    box.replaceChildren();
    const hero = add(box, 'div', '', 'run-hero pickup-hero');
    hero.dataset.tone = said.state === 'cancelled' ? 'very-late' : said.state === 'waiting' || said.late === null ? 'wait'
      : said.late <= 5 ? 'on-time' : said.late <= 30 ? 'late' : 'very-late';
    add(hero, 'span', `${link.train} ${run.TNM || ''}`.trim(), 'pickup-train');
    const reaches = add(hero, 'p', '', 'pickup-station');
    add(reaches, 'span', said.state === 'arrived' ? 'Reached' : said.state === 'cancelled' ? 'Station' : 'Reaches');
    add(reaches, 'strong', said.station);
    if (said.state !== 'cancelled' && said.time !== null) {
      add(hero, 'strong', clock(said.time), 'pickup-time');
      add(hero, 'span', format(said.time, { weekday: 'short', day: 'numeric', month: 'short' }), 'run-hero-detail');
    }
    add(hero, 'span', said.headline, 'pickup-late');
    if (said.state === 'coming' || said.state === 'waiting') {
      if (said.overdue) add(hero, 'span', 'Its arrival is not reported yet. It may be running later than shown.', 'run-hero-notice');
      else if (said.time !== null) add(hero, 'span', PickupRules.timeLeft(said.time - now), 'run-hero-detail');
    }
    if (said.gone) add(hero, 'span', 'The train has left this station.', 'run-hero-detail');
    if (said.notice) add(hero, 'span', said.notice, 'run-hero-notice');

    const useful = !said.gone && said.state !== 'cancelled'; // where to wait
    if (useful) {
      const facts = add(box, 'dl', '', 'pickup-facts');
      fact(facts, 'Platform', said.platform || 'Not shown yet');
      if (link.coach) fact(facts, 'Coach', link.coach);
    }
    if (useful && said.part) {
      add(box, 'p', PARTS[said.part], 'pickup-part');
      if (said.place) {
        const line = add(box, 'p', '', 'coach-place');
        add(line, 'span', 'Position from the front');
        add(line, 'strong', String(said.place));
      }
      if (said.front) {
        const line = add(box, 'p', '', 'coach-place front-end');
        add(line, 'span', said.front.towards ? 'The front is the end towards' : 'The front is the end away from');
        add(line, 'strong', said.front.towards || said.front.awayFrom);
      }
    }
    if (said.position && said.state === 'coming') add(box, 'p', said.position, 'pickup-position');
    if (failed) add(box, 'p', 'Could not update. Showing the last position.', 'pickup-failed');
    add(box, 'p', `Updated ${clock(readAt)}`, 'fine-print');

    const summary = `${said.headline}. ${said.time === null ? '' : clock(said.time)}`;
    if ($('spoken').textContent !== summary) $('spoken').textContent = summary;
  }

  async function load() {
    const request = ++asked;
    const current = link;
    $('pickupRefresh').disabled = true;
    try {
      const response = await fetch(`/api/train/${link.train}/live?date=${link.date}`);
      const body = await response.json().catch(() => null);
      if (request !== asked || current !== link) return;
      if (!response.ok || !body || !body.data) throw new Error(`HTTP ${response.status}`);
      const readAt = Date.parse(body.fetchedAt) || Date.now();
      shown = { run: body.data, readAt };
      draw(false);
    } catch (error) {
      if (request !== asked || current !== link) return;
      console.error('Could not load the arrival:', error);
      $('pickupActions').hidden = false;
      if (shown) draw(true);
      else message('The train could not be looked up. Check your connection and try again.');
    } finally {
      if (request === asked) $('pickupRefresh').disabled = false;
    }
  }

  function open() {
    link = PickupRules.readLink(location.hash);
    shown = null;
    asked += 1;
    $('pickupActions').hidden = true;
    if (!link) return void message('This link is not complete. Ask for it again.');
    $('pickupTrack').href = `track-train.html?train=${link.train}&date=${link.date}`;
    message("Loading the train's position...");
    load();
  }

  // Nothing changes after the train has arrived or was cancelled, so it is not asked for again.
  function refreshIfDue() {
    if (!link || document.hidden) return;
    const said = shown && PickupRules.arrival(shown.run, link, Date.now());
    if (said && (said.gone || said.state === 'cancelled')) return;
    load();
  }
  setInterval(refreshIfDue, REFRESH_MS);
  document.addEventListener('visibilitychange', refreshIfDue);
  window.addEventListener('hashchange', open);
  $('pickupRefresh').addEventListener('click', load);
  open();
})();
