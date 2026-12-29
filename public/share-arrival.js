// The "Share arrival" box on the PNR result and on Track train. It makes a pickup link, which
// holds the train, its date, the station and, only when ticked, the coach. Never the PNR.
const ShareArrival = (() => {
  function add(parent, tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  // `trip` is { train, name, date, stations: [{ code, name }], coaches: [] }.
  function open(box, trip) {
    box.replaceChildren();
    box.className = 'arrival-share';
    box.hidden = false;
    const title = add(box, 'h2', 'Share arrival');
    title.tabIndex = -1;
    add(box, 'p', 'Send a link that shows when this train arrives. The PNR and names are not in it.');

    const label = add(box, 'label', 'Station where you will be met');
    const select = add(label, 'select');
    trip.stations.forEach(station => {
      add(select, 'option', station.name === station.code ? station.code : `${station.name} (${station.code})`).value = station.code;
    });

    const ticks = trip.coaches.map(coach => {
      const choice = add(box, 'label', '', 'coach-choice');
      const tick = add(choice, 'input');
      tick.type = 'checkbox';
      return { choice, tick, coach };
    });
    ticks.forEach(({ choice, tick, coach }) => {
      add(choice, 'span', 'Include my coach');
      add(choice, 'strong', coach);
      // The link has room for one coach.
      tick.addEventListener('change', () => ticks.forEach(other => { if (other.tick !== tick) other.tick.checked = false; }));
    });

    add(box, 'p', 'Anyone with the link can see which train you are on and where you get off. Send it only to people you trust.');
    const buttons = add(box, 'div', '', 'arrival-share-buttons');
    const send = add(buttons, 'button', 'Send link');
    const copy = add(buttons, 'button', 'Copy link');
    const close = add(buttons, 'button', 'Close');
    [send, copy, close].forEach(button => { button.type = 'button'; });
    const status = add(box, 'p');
    status.setAttribute('role', 'status');

    const link = () => {
      const picked = ticks.find(({ tick }) => tick.checked);
      return PickupRules.makeLink(location.origin, { train: trip.train, date: trip.date, station: select.value, coach: picked ? picked.coach : '' });
    };
    async function copyLink() {
      try {
        await navigator.clipboard.writeText(link());
        status.textContent = 'Link copied.';
      } catch (error) {
        status.textContent = 'Could not copy. Press and hold the link below to copy it.';
        const plain = add(status, 'span', '');
        plain.textContent = ` ${link()}`;
      }
    }
    send.addEventListener('click', async () => {
      if (typeof navigator.share !== 'function') return void copyLink();
      const station = trip.stations.find(item => item.code === select.value);
      try {
        await navigator.share({ title: 'Train arrival', text: `${trip.train} ${trip.name}: see when it reaches ${station.name}`, url: link() });
        status.textContent = '';
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) copyLink();
      }
    });
    copy.addEventListener('click', copyLink);
    close.addEventListener('click', () => { box.hidden = true; });
    title.focus({ preventScroll: true });
    box.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
  }

  return { open };
})();
