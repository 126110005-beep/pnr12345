// The live guide on the "Where to stand" card: follows the phone along the platform to the spot
// where the coach should stop. The position is used here only; it is never sent or saved.
const PlatformGuide = (() => {
  function add(parent, tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  // `journey()` gives what the card knows now: { station, platform, order, coaches, route, near }.
  function create(box, journey) {
    let places = null; // the station's map
    let asked = '';
    let watch = null;
    let position = null;
    let said = '';
    let wakeLock = null;
    let ended = false;
    box.className = 'gps';

    const start = add(box, 'button', 'Guide me with GPS', 'gps-start');
    start.type = 'button';
    start.hidden = true;
    const missing = add(box, 'p', 'There is no map of this platform yet, so GPS cannot guide you here.', 'fine-print');
    missing.hidden = true;
    const panel = add(box, 'div', '', 'gps-panel');
    panel.hidden = true;
    const answer = add(panel, 'p', '', 'gps-answer');
    const strip = add(panel, 'div', '', 'gps-strip');
    strip.setAttribute('aria-hidden', 'true');
    const zone = add(strip, 'span', '', 'gps-zone');
    const dot = add(strip, 'span', '', 'gps-dot');
    const ends = add(panel, 'div', '', 'gps-ends');
    ends.setAttribute('aria-hidden', 'true');
    const notes = add(panel, 'div');
    const stopButton = add(panel, 'button', 'Stop', 'spot-again');
    stopButton.type = 'button';
    // The distance changes every second, so only a change of instruction is spoken.
    const spoken = add(box, 'p', '', 'sr-only');
    spoken.setAttribute('role', 'status');
    const credit = add(box, 'p', '', 'fine-print');
    credit.hidden = true;
    add(credit, 'span', 'Platform map:');
    credit.append(' ');
    const source = add(credit, 'a', '© OpenStreetMap contributors');
    source.href = 'https://www.openstreetmap.org/copyright';
    source.target = '_blank';
    source.rel = 'noopener';

    // Everything about the platform and the train, or null when it cannot be worked out.
    function plan() {
      const { station, platform, order, coaches, route } = journey();
      const vehicles = JourneyRules.fromFront(order);
      const here = (route || []).find(stop => stop.StationCode === station);
      if (!places || !vehicles || !here) return null;
      const layout = PlatformMap.layout(PlatformMap.findPlatform(places.platforms, platform), {
        at: places.at, prev: places.prev, next: places.next, reverses: JourneyRules.reverses(here), vehicles: vehicles.length,
      });
      const coach = coaches.find(name => layout && PlatformMap.coachAt(layout, order, name) !== null);
      const names = PlatformMap.endNames(route, station);
      return coach && names ? { layout, coach, names, target: PlatformMap.coachAt(layout, order, coach) } : null;
    }

    function nameEnd(parent, end) {
      add(parent, 'span', end.towards ? 'towards' : 'away from');
      add(parent, 'strong', end.towards || end.awayFrom);
    }

    function draw() {
      const now = plan();
      if (watch === null) return;
      answer.replaceChildren();
      notes.replaceChildren();
      strip.hidden = true;
      ends.hidden = true;
      if (!now) {
        add(answer, 'span', 'GPS cannot guide you on this platform.');
        return;
      }
      if (!position) {
        add(answer, 'span', 'Finding where you are...');
        return;
      }
      const here = PlatformMap.locate(now.layout, position.point);
      const advice = PlatformMap.advise(now.layout, now.target, here, position.accuracy, said === 'here');
      const platform = journey().platform;
      if (advice.state === 'weak') add(answer, 'span', 'The GPS signal is weak. Move into the open.');
      if (advice.state === 'far') {
        add(answer, 'span', 'You are not at the station yet. Distance to your platform:');
        add(answer, 'strong', advice.metres < 1000 ? `${Math.round(advice.metres / 50) * 50} m` : `${(advice.metres / 1000).toFixed(1)} km`);
      }
      if (advice.state === 'off') {
        add(answer, 'span', 'First go to platform');
        add(answer, 'strong', platform);
      }
      if (advice.state === 'walk') {
        add(answer, 'span', 'Walk');
        add(answer, 'strong', `${advice.metres} m`, 'gps-metres');
        nameEnd(answer, now.names[advice.end]);
      }
      if (advice.state === 'here') {
        add(answer, 'span', now.layout.slack > 60 ? 'Wait around here for coach' : 'Wait here for coach');
        add(answer, 'strong', now.coach, 'gps-metres');
      }
      panel.dataset.state = advice.state;

      if (advice.state === 'walk' || advice.state === 'here') {
        const percent = metres => `${Math.min(98, Math.max(2, metres / now.layout.length * 100))}%`;
        strip.hidden = false;
        ends.hidden = false;
        zone.textContent = now.coach;
        zone.style.left = percent(now.target);
        dot.style.left = percent(here.along);
        ends.replaceChildren();
        nameEnd(add(ends, 'span'), now.names.front);
        nameEnd(add(ends, 'span'), now.names.back);
        if (now.layout.slack > 60) add(notes, 'p', 'This platform is much longer than your train, so where it stops is uncertain. Watch the coach display.', 'gps-warning');
        if (advice.state === 'walk') add(notes, 'p', 'The distance should go down as you walk. If it goes up, turn round.', 'fine-print');
        add(notes, 'p', `Your position is exact to about ${Math.round(position.accuracy)} m. Your train may stop up to about ${Math.max(25, now.layout.slack)} m from this spot.`, 'fine-print');
      }

      const summary = advice.state === 'walk' ? `walk ${advice.end}` : advice.state;
      if (summary !== said) {
        said = summary;
        spoken.textContent = answer.textContent.replace(/(\D)(\d)/, '$1 $2');
        if (advice.state === 'here' && navigator.vibrate) navigator.vibrate([150, 80, 150]);
      }
    }

    function located({ coords, timestamp }) {
      position = PlatformMap.smooth(position, {
        point: [coords.latitude, coords.longitude], accuracy: coords.accuracy, time: timestamp,
      });
      draw();
    }

    function failed(error) {
      if (error.code === 1) {
        stop();
        spoken.textContent = '';
        missing.textContent = "Location is not allowed for this site. Turn it on in your browser's site settings.";
        missing.hidden = false;
        return;
      }
      position = null;
      draw();
      answer.replaceChildren();
      add(answer, 'span', 'Your position could not be found. Turn on location and move into the open.');
    }

    // Keeps the screen on while walking, where the phone allows it.
    async function keepAwake() {
      if (watch === null || document.hidden || !navigator.wakeLock) return;
      try { wakeLock = await navigator.wakeLock.request('screen'); } catch (error) { wakeLock = null; }
      if (watch === null && wakeLock) wakeLock.release();
    }

    function begin() {
      if (watch !== null) return;
      missing.hidden = true;
      said = '';
      position = null;
      start.hidden = true;
      panel.hidden = false;
      watch = navigator.geolocation.watchPosition(located, failed, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
      draw();
      keepAwake();
    }

    function stop() {
      if (watch !== null) navigator.geolocation.clearWatch(watch);
      watch = null;
      position = null;
      if (wakeLock) wakeLock.release();
      wakeLock = null;
      panel.hidden = true;
      start.hidden = ended || !plan();
    }

    // Called whenever the card learns something new, such as a changed platform.
    async function refresh() {
      const { station, platform, near } = journey();
      if (!('geolocation' in navigator) || !platform || !near) return;
      const url = `/api/station/${encodeURIComponent(station)}/platforms?prev=${near.prev.join(',')}&next=${near.next.join(',')}`;
      if (asked !== url) {
        asked = url;
        try {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          places = await response.json();
        } catch (error) {
          asked = ''; // tried again at the next refresh
          console.error('Could not load the platform map:', error);
          return;
        }
      }
      if (ended) return;
      if (watch !== null) return void draw();
      const ready = Boolean(plan());
      start.hidden = !ready;
      credit.hidden = !ready;
      missing.hidden = ready;
    }

    start.addEventListener('click', begin);
    stopButton.addEventListener('click', stop);
    document.addEventListener('visibilitychange', keepAwake);

    return {
      refresh,
      end() {
        ended = true;
        document.removeEventListener('visibilitychange', keepAwake);
        stop();
      },
    };
  }

  return { create };
})();
