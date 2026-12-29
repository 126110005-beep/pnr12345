// The live guide on the "Where to stand" card: follows the phone along the platform to the spot
// where the coach should stop. The position is used here only; it is never sent or saved.
// Where the platform is not mapped, the passenger stands beside a coach of a parked train and taps
// its name, and the spot is measured from there.
const PlatformGuide = (() => {
  function add(parent, tag, text, className) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  const weakText = accuracy => (PlatformMap.isRough(accuracy)
    ? 'Only a rough location is coming through. If this stays, allow the precise location for this site in your phone settings.'
    : 'The GPS signal is weak. Move into the open.');

  // `journey()` gives what the card knows now: { station, platform, order, coaches, route, near,
  // standing }. `standing` is a train at the platform now: { number, name, order, opposite }.
  function create(box, journey) {
    let places = null; // the station's map
    let asked = '';
    let watch = null;
    let position = null;
    let said = '';
    let wakeLock = null;
    let ended = false;
    let usableSince = null; // when the signal became good enough to measure from
    let settleTimer;
    let anchor = null; // the coach tapped: { point, beside, platform, order, opposite }
    box.className = 'gps';

    const start = add(box, 'button', 'Guide me with GPS', 'gps-start');
    start.type = 'button';
    start.hidden = true;
    const missing = add(box, 'p', '', 'fine-print');
    missing.hidden = true;
    const panel = add(box, 'div', '', 'gps-panel');
    panel.hidden = true;
    const answer = add(panel, 'p', '', 'gps-answer');
    const picker = add(panel, 'div', '', 'gps-picker');
    picker.hidden = true;
    const strip = add(panel, 'div', '', 'gps-strip');
    strip.setAttribute('aria-hidden', 'true');
    const zone = add(strip, 'span', '', 'gps-zone');
    const dot = add(strip, 'span', '', 'gps-dot');
    const ends = add(panel, 'div', '', 'gps-ends');
    ends.setAttribute('aria-hidden', 'true');
    const notes = add(panel, 'div');
    const again = add(panel, 'button', 'Choose the coach again', 'spot-again');
    again.type = 'button';
    again.hidden = true;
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

    // What both ways of guiding need, or null.
    function basis() {
      const { station, order, coaches, route } = journey();
      const vehicles = JourneyRules.fromFront(order);
      const stop = (route || []).find(item => item.StationCode === station);
      const names = PlatformMap.endNames(route, station);
      if (!places || !vehicles || !stop || !names) return null;
      return {
        names,
        vehicles: vehicles.length,
        coach: coaches.find(name => vehicles.includes(name)),
        around: { at: places.at, prev: places.prev, next: places.next, reverses: JourneyRules.reverses(stop) },
      };
    }

    // Where to go on a mapped platform, or null when it cannot be worked out.
    function mapped() {
      const known = basis();
      const { platform, order } = journey();
      const layout = known && PlatformMap.layout(PlatformMap.findPlatform(places.platforms, platform), { ...known.around, vehicles: known.vehicles });
      if (!layout || !known.coach) return null;
      return {
        ...known, slack: layout.slack, from: 0, to: layout.length,
        target: PlatformMap.coachAt(layout, order, known.coach),
        locate: point => PlatformMap.locate(layout, point),
      };
    }

    // The coaches that can be tapped when there is no map, or an empty list.
    function choices() {
      const known = basis();
      const { standing } = journey();
      return known && known.coach && standing && PlatformMap.heading(known.around) ? PlatformMap.landmarks(standing.order) : [];
    }

    // Where to go, measured from the coach that was tapped.
    function measured() {
      const known = anchor && basis();
      const travel = known && PlatformMap.heading(known.around);
      const spot = travel && PlatformMap.fromTrain(journey().order, anchor.order, known.coach, anchor.beside, anchor.opposite);
      if (!spot) return null;
      return {
        ...known, ...spot, measured: true, from: Math.min(0, spot.target) - 60, to: Math.max(0, spot.target) + 60,
        locate: point => PlatformMap.locateFrom(anchor.point, travel, point),
      };
    }

    const plan = () => measured() || mapped();

    // Position updates come every second, so the buttons are only rebuilt for another train.
    function drawPicker(coaches) {
      const { standing } = journey();
      const key = `${standing.number} ${standing.order}`;
      if (picker.dataset.key !== key) {
        picker.dataset.key = key;
        picker.replaceChildren();
        const text = add(picker, 'p', 'Stand beside any coach of this train, then tap its name:');
        text.id = 'gpsPick';
        add(picker, 'p', `${standing.number} ${standing.name}`.trim(), 'spot-train');
        const list = add(picker, 'div', '', 'gps-coaches');
        list.setAttribute('role', 'group');
        list.setAttribute('aria-labelledby', text.id);
        coaches.forEach(name => {
          const button = add(list, 'button', name);
          button.type = 'button';
          button.addEventListener('click', () => {
            const { platform, standing: train } = journey();
            if (!position || !train) return;
            anchor = { point: position.point, beside: name, platform, order: train.order, opposite: train.opposite };
            draw();
          });
        });
      }
      // The whole walk is measured from this reading, so it has to be a good one.
      const usable = Boolean(position) && PlatformMap.isUsable(position.accuracy);
      const good = usable && PlatformMap.isSettled(position.accuracy, Date.now() - usableSince);
      if (good) usableSince = 0; // stays ready through small dips in the signal
      picker.querySelectorAll('button').forEach(button => { button.disabled = !good; });
      if (!good) {
        add(answer, 'span', usable ? 'Getting an exact position. This takes a few seconds...'
          : position ? weakText(position.accuracy) : 'Finding where you are...');
      }
      return good;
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
      again.hidden = !anchor;
      const coaches = now ? [] : choices();
      picker.hidden = !coaches.length;
      if (!now) {
        delete panel.dataset.state;
        const summary = coaches.length && drawPicker(coaches) ? 'pick' : '';
        if (!coaches.length) add(answer, 'span', reason());
        if (summary && summary !== said) spoken.textContent = 'Stand beside any coach of this train, then tap its name:';
        said = summary;
        return;
      }
      if (!position) {
        add(answer, 'span', 'Finding where you are...');
        return;
      }
      const here = now.locate(position.point);
      const advice = PlatformMap.advise(now, now.target, here, position.accuracy, said === 'here');
      const platform = journey().platform;
      if (['weak', 'rough'].includes(advice.state)) add(answer, 'span', weakText(position.accuracy));
      const strayed = now.measured && ['far', 'off'].includes(advice.state);
      if (strayed) add(answer, 'span', 'You have moved away from the platform. Go back, or choose the coach again.');
      if (advice.state === 'far' && !strayed) {
        add(answer, 'span', 'You are not at the station yet. Distance to your platform:');
        add(answer, 'strong', advice.metres < 1000 ? `${Math.round(advice.metres / 50) * 50} m` : `${(advice.metres / 1000).toFixed(1)} km`);
      }
      if (advice.state === 'off' && !strayed) {
        add(answer, 'span', 'First go to platform');
        add(answer, 'strong', platform);
      }
      if (advice.state === 'walk') {
        add(answer, 'span', 'Walk');
        add(answer, 'strong', `${advice.metres} m`, 'gps-metres');
        nameEnd(answer, now.names[advice.end]);
      }
      if (advice.state === 'here') {
        add(answer, 'span', now.slack > 60 ? 'Wait around here for coach' : 'Wait here for coach');
        add(answer, 'strong', now.coach, 'gps-metres');
      }
      panel.dataset.state = advice.state;

      if (advice.state === 'walk' || advice.state === 'here') {
        const percent = metres => `${Math.min(98, Math.max(2, (metres - now.from) / (now.to - now.from) * 100))}%`;
        strip.hidden = false;
        ends.hidden = false;
        zone.textContent = now.coach;
        zone.style.left = percent(now.target);
        dot.style.left = percent(here.along);
        ends.replaceChildren();
        nameEnd(add(ends, 'span'), now.names.front);
        nameEnd(add(ends, 'span'), now.names.back);
        if (now.slack > 60) {
          add(notes, 'p', now.measured ? 'The two trains differ in length, so where yours stops is uncertain. Watch the coach display.'
            : 'This platform is much longer than your train, so where it stops is uncertain. Watch the coach display.', 'gps-warning');
        }
        if (advice.state === 'walk') add(notes, 'p', 'The distance should go down as you walk. If it goes up, turn round.', 'fine-print');
        add(notes, 'p', `Your position is exact to about ${Math.round(position.accuracy)} m. Your train may stop up to about ${Math.max(25, now.slack)} m from this spot.`, 'fine-print');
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
      if (!PlatformMap.isUsable(coords.accuracy)) usableSince = null;
      else if (usableSince === null) {
        usableSince = Date.now();
        // Some phones send nothing new while they lie still, so look again when the wait is over.
        clearTimeout(settleTimer);
        settleTimer = setTimeout(draw, PlatformMap.SETTLE_MS + 100);
      }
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
      usableSince = null;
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
      anchor = null;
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
      usableSince = null;
      clearTimeout(settleTimer);
      anchor = null;
      if (wakeLock) wakeLock.release();
      wakeLock = null;
      panel.hidden = true;
      start.hidden = ended || !(mapped() || choices().length);
    }

    // Why there is no guide, and what the passenger can do about it.
    function reason() {
      const { platform, standing, unclear } = journey();
      if (unclear) return 'GPS cannot go by that train, because it is not clear which way it faces.';
      if (standing) return 'GPS cannot guide you on this platform.';
      return platform ? 'There is no map of this platform yet. When a train is standing on it, enter its number below and GPS can guide you.'
        : 'Your platform is not announced yet. If you know it and a train is standing there, enter its number below and GPS can guide you.';
    }

    // Called whenever the card learns something new, such as a changed platform.
    async function refresh() {
      const { station, platform, near } = journey();
      if (!('geolocation' in navigator) || !near) return;
      if (anchor && anchor.platform && platform !== anchor.platform) anchor = null; // moved: measure afresh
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
      const onMap = Boolean(mapped());
      const ready = onMap || choices().length > 0;
      start.hidden = !ready;
      credit.hidden = !onMap;
      missing.hidden = ready;
      missing.textContent = ready ? '' : reason();
    }

    start.addEventListener('click', begin);
    stopButton.addEventListener('click', stop);
    again.addEventListener('click', () => { anchor = null; said = ''; draw(); });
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
