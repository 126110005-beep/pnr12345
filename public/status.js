// status.js — PNR status page. Calls your /api/pnr/:pnr route and shows the result.

const $ = id => document.getElementById(id);
let lastResult = null;
let checkRun = 0; // number of the latest lookup, so an older, slower answer is ignored

// The buttons under a result act on the PNR being shown, not on whatever is typed in the box.
function shownPnr() {
  return lastResult && !$('result').hidden ? lastResult.pnr : $('pnr').value.trim();
}

function setMsg(text, bad) {
  $('msg').textContent = text || '';
  $('msg').className = 'msg' + (bad ? ' err' : '');
  // Repeated beside the buttons under the result, where the line at the top is out of view.
  $('actionMsg').textContent = text || '';
  $('actionMsg').className = 'action-msg' + (bad ? ' err' : '');
}

function journeyCountdown(value) {
  const text = String(value || '').trim();
  let year, month, day, match;
  if ((match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(text))) {
    day = Number(match[1]); month = Number(match[2]); year = Number(match[3]);
  } else if ((match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text))) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  } else {
    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return '';
    year = parsed.getFullYear(); month = parsed.getMonth() + 1; day = parsed.getDate();
  }
  const target = new Date(year, month - 1, day);
  if (target.getFullYear() !== year || target.getMonth() !== month - 1 || target.getDate() !== day) return '';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (days > 1) return `Journey in ${days} days`;
  if (days === 1) return 'Journey is tomorrow';
  if (days === 0) return 'Journey is today';
  if (days === -1) return 'Journey was yesterday';
  return `Journey was ${Math.abs(days)} days ago`;
}

function renderStatusHistory(pnr) {
  const snapshots = (PnrHistory.get(pnr) || {}).statusHistory || [];
  const panel = $('statusHistoryPanel');
  const list = $('statusTimeline');
  list.innerHTML = '';
  panel.hidden = snapshots.length === 0;
  snapshots.slice().reverse().forEach(snapshot => {
    const item = document.createElement('li');
    const status = [
      snapshot.chartStatus,
      ...(snapshot.passengers || []).map(p => `Passenger ${p.number}: ${p.currentStatus || p.bookingStatus || 'Unknown'}${SavedRules.isReleased(p) ? ' (released from this PNR)' : ''}`),
    ].filter(Boolean).join(' · ') || 'Status recorded';
    item.appendChild(document.createTextNode(status));
    const time = document.createElement('time');
    time.dateTime = new Date(snapshot.checkedAt).toISOString();
    time.textContent = new Date(snapshot.checkedAt).toLocaleString();
    item.appendChild(time);
    list.appendChild(item);
  });
}

function statusExplanation(value) {
  const status = String(value || '').toUpperCase();
  if (/^\s*(?:CNF|CONFIRMED)\/[A-Z]+\d*\/\d+/.test(status)) return 'Confirmed.'; // the coach and berth are already shown
  const explanations = [
    [/\bCNF\b|\bCONFIRMED\b/, 'Confirmed. Coach and berth details may appear after chart preparation.'],
    [/\bRAC\b/, 'Reservation Against Cancellation. Travel is permitted; berth allocation may change.'],
    [/\bGNWL\b/, 'General Wait List.'],
    [/\bRLWL\b/, 'Remote Location Wait List.'],
    [/\bPQWL\b/, 'Pooled Quota Wait List.'],
    [/\bTQWL\b/, 'Tatkal Quota Wait List.'],
    [/\bRQWL\b/, 'Roadside Quota Wait List.'],
    [/\bDPWL\b/, 'Duty Pass Wait List.'],
    [/\bWL\b|\bWAITLIST(?:ED)?\b/, 'Waitlisted. The ticket is not yet confirmed; check its current status before travel.'],
    [/\bCAN(?:CELLED)?\b|\bMOD\b/, 'Cancelled or modified passenger entry.'],
    [/^\s*REL(?:D|EASED)?\b/, 'Released from this PNR, usually because the passenger was moved to a new one.'],
  ];
  const match = explanations.find(([pattern]) => pattern.test(status));
  return match ? match[1] : '';
}

// Colour group for a ticket status: confirmed, RAC, waitlist or cancelled.
function statusTone(value) {
  const status = String(value || '').toUpperCase();
  if (/\bCNF\b|\bCONFIRMED\b/.test(status)) return 'cnf';
  if (/\bRAC\b/.test(status)) return 'rac';
  if (/WL|WAITLIST/.test(status)) return 'wl';
  if (/\bCAN(?:CELLED)?\b|\bMOD\b/.test(status)) return 'can';
  if (/^\s*REL(?:D|EASED)?\b/.test(status)) return 'rel';
  return '';
}

function renderStatusCell(cell, value, pill) {
  const text = value || '-';
  const status = document.createElement('span');
  status.textContent = text;
  const tone = pill ? statusTone(text) : '';
  if (tone) status.className = 'status-pill tone-' + tone;
  cell.appendChild(status);
  const explanation = statusExplanation(text);
  if (explanation) {
    const help = document.createElement('small');
    help.className = 'status-explanation';
    help.textContent = explanation;
    cell.appendChild(help);
  }
}

// "Coupe E (2 berths)" under a First AC berth, once the railway has given the compartment letter.
function compartmentText(d, passenger) {
  const place = JourneyRules.firstAcCompartment(d, passenger);
  if (!place) return '';
  const kind = berths => (berths === 2 ? 'Coupe' : 'Cabin');
  if (place.berths) return `${kind(place.berths)} ${place.letter} (${place.berths} berths)`;
  return `Compartment ${place.letter}: ${kind(place.newer).toLowerCase()} (${place.newer} berths) in newer coaches, ${kind(place.older).toLowerCase()} (${place.older} berths) in older ones`;
}

function shareText(d, passengerName, mobileNumber) {
  const display = value => String(value || '').trim();
  const stationCodesLine = details => {
    if (!details) return '';
    const codes = [display(details.zoneCode), display(details.divisionCode)].filter(Boolean);
    return codes.length ? `_${codes.join(' | ')}_` : '';
  };
  const formatDate = value => {
    const text = String(value || '').trim();
    let match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(text);
    if (match) return `${match[1].padStart(2, '0')}.${match[2].padStart(2, '0')}.${match[3].slice(-2)}`;
    match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    return match ? `${match[3]}.${match[2]}.${match[1].slice(-2)}` : text;
  };
  const originDate = formatDate(d.originatingDate);
  const boardingDate = formatDate(d.boardingDate || d.journeyDate);
  const travellingDate = formatDate(d.journeyDate);
  const originStation = display(d.fromName || d.from);
  const boardingStation = display(d.boardingName || d.boarding || d.fromName || d.from);
  const originTime = display(d.originatingTime);
  const boardingTime = display(d.boardingTime);
  const sameValue = (first, second) =>
    !!first && !!second && first.trim().toUpperCase() === second.trim().toUpperCase();
  const passengers = Array.isArray(d.passengers) ? d.passengers : [];
  const moved = passengers.filter(SavedRules.isReleased);
  const berthCount = passengers.length - moved.length || passengers.length;
  const classCode = String(d.travelClass || '').trim().toUpperCase().replace(/[\s-]/g, '');
  const classNames = {
    '1A': '1st AC', '1AC': '1st AC',
    '2A': '2nd AC', '2AC': '2nd AC',
    '3A': '3rd AC', '3AC': '3rd AC',
    '3E': '3rd AC Economy', '3ECO': '3rd AC Economy',
    SL: 'Sleeper', SLEEPER: 'Sleeper',
    CC: 'AC Chair Car', EC: 'Executive Chair Car', '2S': 'Second Sitting',
  };
  const className = classNames[classCode] || display(d.travelClass);
  const heading = [
    display(d.pnr) && `*PNR:* ${display(d.pnr)}`,
    display(d.trainNumber) && `*Train:* ${display(d.trainNumber)}`,
    className && `*Class:* ${className}`,
    berthCount && `*No. of berths:* ${berthCount}`,
    display(passengerName) && `*Name:* ${display(passengerName)}`,
  ].filter(Boolean).join('\n');
  const stationLines = [];
  const addStation = (label, station, date, time, details) => {
    if (!station && !date && !time) return;
    stationLines.push(`*${label}:* ${[station, date, time].filter(Boolean).join(' · ')}`);
    const codes = station && stationCodesLine(details);
    if (codes) stationLines.push(codes);
  };
  const sameStop = originStation && boardingStation &&
    sameValue(originStation, boardingStation) &&
    sameValue(originDate, boardingDate) &&
    sameValue(originTime, boardingTime);
  if (sameStop) {
    addStation('Origin/boarding', originStation, originDate, originTime, d.fromStationDetails);
  } else {
    addStation('Origin', originStation, originDate, originTime, d.fromStationDetails);
    addStation('Boarding', boardingStation, boardingDate, boardingTime, d.boardingStationDetails);
  }
  const toStation = display(d.toName || d.to);
  addStation('To', toStation, '', '', d.toStationDetails);
  const travelDateLine = travellingDate && !sameValue(travellingDate, boardingDate)
    ? `*Travel date:* ${travellingDate}`
    : '';
  // Where the passengers went who are no longer on this PNR.
  const movedLines = moved.length ? (d.newPnrs || []).map(pnr => {
    const ticket = (d.newTickets || {})[pnr];
    const statuses = ticket && (ticket.passengers || []).map(p => display(p.currentStatus)).filter(Boolean).join(', ');
    const code = ticket && display(ticket.travelClass).toUpperCase();
    return `*Moved to new PNR (${moved.length}):* ${[pnr, statuses, code && (classNames[code] || code)].filter(Boolean).join(' · ')}`;
  }).join('\n') : '';
  const mobileLine = display(mobileNumber) && `*Mobile:* ${display(mobileNumber)}`;
  return [
    heading,
    stationLines.join('\n'),
    travelDateLine,
    movedLines,
    mobileLine,
  ].filter(Boolean).join('\n\n');
}

function dateBeforeByDays(value, days) {
  const match = /^(\d{2})[-/.](\d{2})[-/.](\d{4})$/.exec(String(value || '').trim());
  if (!match || !Number.isInteger(days) || days < 0) return '';
  const date = new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]) - days));
  return `${String(date.getUTCDate()).padStart(2, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${date.getUTCFullYear()}`;
}

async function fetchStationDetails(code) {
  const stationCode = String(code || '').trim().toUpperCase();
  if (!stationCode) return null;
  const response = await fetch(`/api/stations?q=${encodeURIComponent(stationCode)}`);
  if (!response.ok) throw new Error(`Could not load station codes for ${stationCode}.`);
  const stations = await response.json();
  if (!Array.isArray(stations)) throw new Error('Station code lookup returned an invalid response.');
  return stations.find(station => String(station.code || '').trim().toUpperCase() === stationCode) || null;
}

async function shareTextForJourney(d, passengerName, mobileNumber) {
  if (!d.trainNumber) throw new Error('Train number is required to determine the originating station.');
  const response = await fetch(`/api/train/${encodeURIComponent(d.trainNumber)}/schedule`);
  const schedule = await response.json();
  if (!response.ok) throw new Error(schedule.error || 'Could not load the train schedule for WhatsApp text.');
  const stops = schedule.data && schedule.data.stations;
  if (!Array.isArray(stops) || !stops.length || !stops[0].StationCode) {
    throw new Error('The train schedule does not include an originating station.');
  }

  const origin = stops[0];
  const originCode = String(origin.StationCode).trim().toUpperCase();
  const boardingCode = String(d.boarding || d.from || '').trim().toUpperCase();
  const destinationCode = String(d.to || '').trim().toUpperCase();
  const boarding = StationMatch.boardingStop(stops, d);
  const boardingDate = d.boardingDate || d.journeyDate;
  const originDay = Number(origin.Day);
  const boardingDay = Number(boarding && boarding.Day);
  const originDate = Number.isInteger(originDay) && Number.isInteger(boardingDay) && boardingDay >= originDay
    ? dateBeforeByDays(boardingDate, boardingDay - originDay)
    : '';
  const stationCodes = [...new Set([originCode, boardingCode, destinationCode].filter(Boolean))];
  const stationDetails = new Map(await Promise.all(stationCodes.map(async code =>
    [code, await fetchStationDetails(code)])));

  return shareText({
    ...d,
    from: originCode,
    fromName: origin.StationName || originCode,
    fromStationDetails: stationDetails.get(originCode),
    boardingStationDetails: stationDetails.get(boardingCode),
    toStationDetails: stationDetails.get(destinationCode),
    originatingDate: d.originatingDate || originDate,
    originatingTime: d.originatingTime || origin.STD || origin.STA || '',
    boardingTime: d.boardingTime || (boarding && (boarding.STD || boarding.STA)) || '',
  }, passengerName, mobileNumber);
}

function downloadStatusImageBlob(blob) {
  const pnr = String(lastResult?.pnr || 'status');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `PNR_${pnr}_status.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

async function downloadStatusImage(shareInstead = false) {
  if (!lastResult) {
    setMsg('Check a PNR status before downloading an image.', true);
    return;
  }
  const d = lastResult;
  const passengers = Array.isArray(d.passengers) ? d.passengers : [];
  const scale = 2;
  const width = 1000;
  const height = 420 + passengers.length * 72;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext('2d');
  context.scale(scale, scale);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);

  context.fillStyle = '#14284b';
  context.fillRect(0, 0, width, 150);
  context.fillStyle = '#d9b66a';
  context.font = '700 18px Manrope, sans-serif';
  context.fillText('PNR STATUS', 48, 42);
  // The PNR shares the small top line, so a long train name has the whole width to itself.
  context.fillStyle = '#ffffff';
  context.textAlign = 'right';
  context.font = '700 24px Manrope, sans-serif';
  context.fillText(`PNR ${d.pnr || ''}`, width - 48, 42);
  context.textAlign = 'left';
  const title = d.trainName ? `${d.trainNumber || ''} ${d.trainName}`.trim() : 'Train journey';
  let titleSize = 34;
  context.font = `700 ${titleSize}px Manrope, sans-serif`;
  while (titleSize > 18 && context.measureText(title).width > width - 96) {
    titleSize -= 1;
    context.font = `700 ${titleSize}px Manrope, sans-serif`;
  }
  context.fillText(title, 48, 92, width - 96);

  context.fillStyle = '#1b2438';
  context.font = '700 22px Manrope, sans-serif';
  context.fillText(`${d.fromName || d.from || '-'}  ->  ${d.toName || d.to || '-'}`, 48, 205);
  context.font = '16px Manrope, sans-serif';
  context.fillText(`Journey: ${d.journeyDate || '-'}`, 48, 250);
  context.fillText(`Class: ${d.travelClass || '-'}`, 260, 250);
  context.fillText(`Boarding: ${d.boardingName || d.boarding || '-'}`, 470, 250);
  context.fillText(`Chart: ${d.chartStatus || 'Unknown'}`, 48, 290);

  context.fillStyle = '#14284b';
  context.fillRect(48, 330, width - 96, 54);
  context.fillStyle = '#ffffff';
  context.font = '700 17px Manrope, sans-serif';
  context.fillText('#', 64, 364);
  context.fillText('Booking status', 130, 364);
  context.fillText('Quota', 470, 364);
  context.fillText('Current status', 650, 364);

  passengers.forEach((passenger, index) => {
    const y = 384 + index * 72;
    context.fillStyle = index % 2 === 0 ? '#f7f4ea' : '#ffffff';
    context.fillRect(48, y, width - 96, 72);
    context.fillStyle = '#1b2438';
    context.font = '16px Manrope, sans-serif';
    context.fillText(String(passenger.number || index + 1), 64, y + 43);
    context.fillText(passenger.bookingStatus || '-', 130, y + 43);
    context.fillText(passenger.quota || '-', 470, y + 43);
    // A moved passenger has a second line with the new PNR.
    const isMoved = SavedRules.isReleased(passenger) && (d.newPnrs || []).length > 0;
    context.fillText(isMoved ? SavedRules.currentText(d, passenger) : passenger.currentStatus || '-', 650, y + (isMoved ? 30 : 43), 290);
    if (isMoved) context.fillText(`New PNR ${d.newPnrs.join(', ')}`, 650, y + 55, 290);
  });

  if (!passengers.length) {
    context.fillStyle = '#1b2438';
    context.font = '16px Manrope, sans-serif';
    context.fillText('Passenger status unavailable', 48, 430);
  }

  try {
    await document.fonts.ready;
  } catch (error) {}

  canvas.toBlob(async blob => {
    if (!blob) {
      setMsg('Could not create the status image.', true);
      return;
    }
    if (shareInstead === true) {
      setMsg('');
      const file = new File([blob], `PNR_${d.pnr}_status.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'PNR status' });
          return;
        } catch (error) {
          if (error.name === 'AbortError') return;
        }
      }
    }
    downloadStatusImageBlob(blob);
    setMsg('Status image downloaded.');
  }, 'image/png');
}

async function copyJourneySummary(preparedText) {
  if (!lastResult) return;
  let text = preparedText;
  if (!text) {
    try {
      text = await shareTextForJourney(lastResult, $('sharePassengerName').value, $('shareMobileNumber').value);
    } catch (error) {
      setMsg(error.message || 'Could not prepare the journey summary.', true);
      return;
    }
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const field = document.createElement('textarea');
      const returnFocus = document.activeElement;
      field.value = text;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      let copied;
      try {
        copied = document.execCommand('copy');
      } finally {
        field.remove();
        if (returnFocus && returnFocus.isConnected) returnFocus.focus();
      }
      if (!copied) throw new Error('Clipboard access is unavailable.');
    }
    setMsg('Journey summary copied.');
  } catch (error) {
    setMsg('Could not copy the journey summary. Check clipboard permissions and try again.', true);
  }
}

async function shareJourneySummary() {
  if (!lastResult) return;
  setMsg(''); // an older message must not look like the answer to this tap
  let text;
  try {
    text = await shareTextForJourney(lastResult, $('sharePassengerName').value, $('shareMobileNumber').value);
  } catch (error) {
    setMsg(error.message || 'Could not prepare the journey summary.', true);
    return;
  }
  if (typeof navigator.share !== 'function') {
    await copyJourneySummary(text);
    return;
  }
  try {
    await navigator.share({
      title: 'PNR Travel Details',
      text,
    });
  } catch (error) {
    if (error.name !== 'AbortError') await copyJourneySummary(text);
  }
}

async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  if (!copied) throw new Error('Clipboard access is unavailable.');
}

async function copyPnrLink() {
  const pnr = shownPnr();
  if (!/^\d{10}$/.test(pnr)) return;
  const url = new URL('/index.html', window.location.origin);
  url.searchParams.set('pnr', pnr);
  try {
    await copyText(url.toString());
    setMsg('PNR link copied.');
  } catch (error) {
    setMsg('Could not copy the PNR link. Check clipboard permissions.', true);
  }
}

// Makes a link for whoever meets the train at the ticket's last station.
async function shareArrival() {
  const booking = lastResult;
  if (!booking) return;
  const button = $('shareArrival');
  button.disabled = true;
  try {
    const response = await fetch(`/api/train/${encodeURIComponent(booking.trainNumber)}/schedule`);
    const schedule = await response.json().catch(() => null);
    const stops = response.ok && schedule && schedule.data && schedule.data.stations;
    const trip = stops && JourneyRules.tripTimes(stops, booking);
    const station = stops && stops.find(stop => stop.StationCode === String(booking.to).trim().toUpperCase());
    if (booking !== lastResult) return;
    if (!trip || !station) throw new Error('No timetable for this journey.');
    setMsg('');
    $('arrivalShare').dataset.pnr = booking.pnr; // on this page only, to close the box for another PNR
    ShareArrival.open($('arrivalShare'), {
      train: booking.trainNumber, name: booking.trainName || '', date: trip.originDate,
      stations: [{ code: station.StationCode, name: station.StationName || station.StationCode }],
      coaches: [...new Set(JourneyRules.passengersOf(booking).map(JourneyRules.coachOf).filter(Boolean))],
    });
  } catch (error) {
    console.error('Could not make the arrival link:', error);
    setMsg('Could not make the arrival link. Please try again.', true);
  } finally {
    button.disabled = false;
  }
}

function renderJourneyTimeline(d) {
  const passengers = d.passengers || [];
  $('timelineJourney').textContent = d.journeyDate || 'Date unavailable';
  $('timelineBooking').textContent = passengers.map(p => p.bookingStatus).filter(Boolean).join(', ') || 'Status unavailable';
  $('timelineCurrent').textContent = passengers.map(p => SavedRules.currentText(d, p)).filter(Boolean).join(', ') || 'Status unavailable';
  $('timelineChart').textContent = d.chartStatus || 'Unknown';
}

function renderQuotaStatus(passengers) {
  const list = $('quotaStatus');
  list.innerHTML = '';
  passengers.forEach((passenger, index) => {
    const number = passenger.number || index + 1;
    const quota = String(passenger.quota || '').trim().toUpperCase();
    const currentStatus = String(passenger.currentStatus || '').trim();
    const confirmed = /^\s*(?:CNF|CONFIRMED)(?:\b|\/)/i.test(currentStatus);
    let message;

    if (SavedRules.isReleased(passenger)) {
      message = lastResult && (lastResult.newPnrs || []).length ? `Passenger ${number}: moved to a new PNR` : `Passenger ${number}: released from this PNR`;
    } else if (!quota) {
      message = `Passenger ${number}: quota information unavailable`;
    } else if (quota === 'HO' && confirmed) {
      message = `Passenger ${number}: confirmed in HO quota`;
    } else if (quota === 'HO' && currentStatus) {
      message = `Passenger ${number}: HO quota; current status ${currentStatus} (not confirmed)`;
    } else if (quota === 'HO') {
      message = `Passenger ${number}: HO quota; current status unavailable`;
    } else {
      message = `Passenger ${number}: ${quota} quota (not HO)`;
    }

    const item = document.createElement('li');
    item.textContent = message;
    list.appendChild(item);
  });
  if (!passengers.length) list.textContent = 'Passenger quota information is unavailable.';
}

function renderStatusSummary(passengers) {
  const box = $('statusSummary');
  box.innerHTML = '';
  if (!passengers.length) return;
  const counts = { cnf: 0, rac: 0, wl: 0, can: 0, rel: 0 };
  passengers.forEach(p => {
    const tone = statusTone(p.currentStatus || p.bookingStatus);
    if (tone) counts[tone] += 1;
  });
  const labels = { cnf: 'Confirmed', rac: 'RAC', wl: 'Waitlisted', can: 'Cancelled', rel: 'Released' };
  const add = (text, tone) => {
    const pill = document.createElement('span');
    pill.className = 'status-pill' + (tone ? ' tone-' + tone : '');
    pill.textContent = text;
    box.appendChild(pill);
  };
  add(`${passengers.length} passenger${passengers.length === 1 ? '' : 's'}`);
  Object.keys(counts).forEach(tone => { if (counts[tone]) add(`${counts[tone]} ${labels[tone]}`, tone); });
  const plain = document.createElement('p');
  plain.className = 'plain-summary';
  plain.textContent = plainSummary(passengers, counts, lastResult && lastResult.chartStatus);
  box.appendChild(plain);
}

// One readable sentence above the table, e.g. "2 of 3 passengers are confirmed; 1 is waitlisted (WL 4)."
function plainSummary(passengers, counts, chartStatus) {
  const total = passengers.length;
  const parts = [];
  if (counts.cnf === total) {
    parts.push(total === 1 ? 'Your ticket is confirmed.' : `All ${total} passengers are confirmed.`);
  } else {
    const bits = [];
    if (counts.cnf) bits.push(`${counts.cnf} of ${total} passengers confirmed`);
    if (counts.rac) bits.push(`${counts.rac} ${counts.rac === 1 ? 'is' : 'are'} RAC (you may travel, berth not yet assigned)`);
    if (counts.wl) {
      const positions = passengers
        .map(p => /(?:WL|WAITLIST)\D{0,3}(\d+)/i.exec(String(p.currentStatus || p.bookingStatus || '')))
        .filter(Boolean).map(m => Number(m[1]));
      const lowest = positions.length ? ` (best position ${Math.min(...positions)})` : '';
      bits.push(`${counts.wl} ${counts.wl === 1 ? 'is' : 'are'} waitlisted${lowest}`);
    }
    if (counts.can) bits.push(`${counts.can} ${counts.can === 1 ? 'is' : 'are'} cancelled`);
    if (counts.rel) bits.push(`${counts.rel} ${counts.rel === 1 ? 'is' : 'are'} no longer on this PNR`);
    parts.push(bits.length ? bits.join('; ').replace(/^./, c => c.toUpperCase()) + '.' : '');
  }
  if (/not/i.test(chartStatus || '')) parts.push('The chart is not prepared yet, so status can still change.');
  else if (/prepared/i.test(chartStatus || '')) parts.push('The chart is prepared, so changes are unlikely. Check again before you board.');
  return parts.filter(Boolean).join(' ');
}

// Beside RELD in the passenger table: the new PNR and, once loaded, the berth and class on it.
// With several people on the new PNR all their statuses are listed, as nothing says who is who.
function fillMovedRows(pnr, ticket) {
  document.querySelectorAll(`#rRows .moved-here[data-pnr="${pnr}"]`).forEach(box => {
    box.replaceChildren();
    const add = (tag, text, className) => {
      const element = document.createElement(tag);
      element.textContent = text;
      if (className) element.className = className;
      box.append(element);
    };
    add('strong', `New PNR ${pnr}`);
    if (!ticket) return;
    (ticket.passengers || []).forEach(p => {
      const tone = statusTone(p.currentStatus);
      add('span', p.currentStatus || '-', 'status-pill' + (tone ? ' tone-' + tone : ''));
    });
    if (ticket.travelClass) add('span', `Class ${ticket.travelClass}`, 'moved-trip');
  });
}

// Passengers the railway has moved to a new PNR: shows where they are now, on this page.
function renderMoved(d) {
  const card = $('movedCard');
  const moved = (d.passengers || []).filter(SavedRules.isReleased).length;
  const pnrs = d.newPnrs || [];
  card.hidden = !moved && !pnrs.length;
  card.replaceChildren();
  if (card.hidden) return;
  const add = (box, tag, text, className) => {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    box.append(element);
    return element;
  };
  if (!pnrs.length) {
    add(card, 'h2', moved === 1 ? '1 passenger was released from this PNR' : `${moved} passengers were released from this PNR`);
    add(card, 'p', 'The railway has not given a new PNR for them. Check your SMS messages, or ask at the ticket office or on 139.');
    return;
  }
  if (!moved) add(card, 'h2', 'The railway has given a new PNR for this ticket');
  else add(card, 'h2', moved === 1 ? '1 passenger was moved to a new PNR' : `${moved} passengers were moved to a new PNR`);
  pnrs.forEach(async pnr => {
    const box = add(card, 'div', '', 'moved-ticket');
    add(box, 'strong', `PNR ${pnr}`, 'moved-pnr');
    const details = add(box, 'div', '');
    add(details, 'p', 'Loading its status...');
    const open = add(box, 'button', 'Open this PNR', 'spot-again');
    open.type = 'button';
    open.addEventListener('click', () => { $('pnr').value = pnr; check(pnr); });
    let ticket = null;
    try {
      const response = await fetch('/api/pnr/' + pnr);
      if (response.ok) ticket = await response.json();
    } catch (error) {
      console.error('Could not load the new PNR:', error);
    }
    if (!box.isConnected) return; // another PNR is on screen now
    details.replaceChildren();
    fillMovedRows(pnr, ticket);
    if (ticket) {
      d.newTickets = { ...d.newTickets, [pnr]: ticket }; // for the timeline, WhatsApp text and image
      renderJourneyTimeline(d);
    }
    if (!ticket) return void add(details, 'p', 'Its status could not be loaded now. Open it to try again.');
    (ticket.passengers || []).forEach(p => {
      const line = add(details, 'p', '');
      const tone = statusTone(p.currentStatus);
      add(line, 'span', p.currentStatus || '-', 'status-pill' + (tone ? ' tone-' + tone : ''));
      if (tone === 'cnf') add(line, 'span', String(p.quota).toUpperCase() === 'HO' ? 'Confirmed in HO quota' : 'Confirmed', 'moved-word');
    });
    // Only what differs, because that is what surprises people at the station.
    const differs = (label, before, after) => { if (after && before && after !== before) add(details, 'p', `${label}: ${after} (was ${before})`, 'moved-change'); };
    differs('Class', d.travelClass, ticket.travelClass);
    differs('Train', d.trainNumber, ticket.trainNumber);
    differs('Date', d.journeyDate, ticket.journeyDate);
    differs('Boarding', d.boarding, ticket.boarding);
  });
  add(card, 'p', 'The railway does not give names here, so make sure it is the right passenger. They travel on the new PNR.', 'fine-print');
}

function syncEmptyState() {
  $('emptyState').hidden = !$('result').hidden;
}

function show(d) {
  const changed = lastResult && lastResult.pnr === d.pnr && statusSignature(lastResult) !== statusSignature(d);
  if (!lastResult || lastResult.pnr !== d.pnr) {
    $('sharePassengerName').value = '';
    $('shareMobileNumber').value = '';
  }
  lastResult = d;
  $('rTrain').textContent = [d.trainNumber, d.trainName].filter(Boolean).join(' ') || 'Train details not available';
  $('rPnr').textContent = 'PNR ' + d.pnr;
  $('rChart').textContent = d.chartStatus || 'Unknown';
  $('rChart').className = 'chip' + (/not/i.test(d.chartStatus || '') ? '' : ' ok');
  $('rFrom').textContent = d.from || '-';
  $('rTo').textContent = d.to || '-';
  $('rFromName').textContent = d.fromName && d.fromName !== d.from ? d.fromName : 'From';
  $('rToName').textContent = d.toName && d.toName !== d.to ? d.toName : 'To';
  $('rDate').textContent = d.journeyDate || '-';
  $('rClass').textContent = d.travelClass || '-';
  $('rBoard').textContent = d.boarding || '-';
  const countdown = journeyCountdown(d.journeyDate);
  $('journeyCountdown').textContent = countdown;
  $('journeyCountdown').hidden = !countdown;
  renderMoved(d);
  renderJourneyTimeline(d);
  renderQuotaStatus(d.passengers || []);
  renderStatusSummary(d.passengers || []);
  renderStatusHistory(d.pnr);
  if (typeof JourneyCards !== 'undefined') JourneyCards.show(d);

  const body = $('rRows');
  body.innerHTML = '';
  (d.passengers || []).forEach((p, i) => {
    const tr = document.createElement('tr');
    const number = document.createElement('td');
    number.textContent = p.number || i + 1;
    tr.appendChild(number);
    const booking = document.createElement('td');
    renderStatusCell(booking, p.bookingStatus, true);
    tr.appendChild(booking);
    const quota = document.createElement('td');
    renderStatusCell(quota, p.quota);
    tr.appendChild(quota);
    const current = document.createElement('td');
    const compartment = compartmentText(d, p);
    if (compartment) {
      const line = document.createElement('strong');
      line.className = 'compartment';
      line.textContent = compartment;
      current.appendChild(line);
    }
    renderStatusCell(current, p.currentStatus, true);
    if (SavedRules.isReleased(p)) {
      (d.newPnrs || []).forEach(pnr => {
        const box = document.createElement('div');
        box.className = 'moved-here';
        box.dataset.pnr = pnr;
        current.appendChild(box);
      });
    }
    tr.appendChild(current);
    body.appendChild(tr);
  });

  (d.newPnrs || []).forEach(pnr => fillMovedRows(pnr, null)); // the number at once, the rest when it loads
  $('compartmentNote').hidden = !(d.passengers || []).some(p => compartmentText(d, p));
  $('rNote').textContent = d.mock
    ? 'Sample data: the server is in mock mode (USE_MOCK=true).'
    : d.cached ? 'Shown from a recent check (updates every 10 minutes).' : '';
  $('result').hidden = false;
  $('resultActions').hidden = false;
  $('shareArrival').hidden = !/^\d{5}$/.test(d.trainNumber || '') || !d.to;
  if ($('arrivalShare').dataset.pnr !== String(d.pnr)) $('arrivalShare').hidden = true;
  const clock = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('lastChecked').textContent = `Updated ${clock}${d.cached ? ' (from a recent check)' : ''}`;
  if (changed) {
    $('result').classList.remove('status-changed');
    void $('result').offsetWidth; // restart the pulse animation
    $('result').classList.add('status-changed');
    $('resultAnnouncement').textContent = 'Ticket status has changed.';
    setMsg('Ticket status has changed since the last check.');
  }
  $('shareSummary').hidden = false;
  syncEmptyState();
  if (!changed) $('resultAnnouncement').textContent = `PNR status loaded${d.trainName ? ` for ${d.trainName}` : ''}.`;
}

async function refreshStatus() {
  const pnr = shownPnr();
  if (!/^\d{10}$/.test(pnr)) return;
  const btn = $('refresh');
  btn.disabled = true;
  AppIcons.setLabel(btn, 'Refreshing...');
  try {
    await check(pnr, true);
  } finally {
    btn.disabled = false;
    AppIcons.setLabel(btn, 'Refresh status');
  }
}

function statusSignature(d) {
  return JSON.stringify({
    chartStatus: d.chartStatus || '',
    passengers: (d.passengers || []).map(p => `${p.bookingStatus || ''}|${p.currentStatus || ''}`),
  });
}

// The card that turns on alerts for this phone. Where the phone or server cannot do that, the
// older button for alerts while the page is open is offered instead.
let alertAnswer = null; // what the server said about the PNR on screen
async function renderAlertCard() {
  const card = $('alertCard');
  const available = await PushAlerts.available();
  const ticket = lastResult;
  const day = ticket && SavedRules.journeyDay({ api: ticket });
  const over = !ticket || (day !== null && day < SavedRules.today()) || (alertAnswer && alertAnswer.reason === 'over');
  const on = PushAlerts.isOn();
  $('notify').hidden = available;
  card.hidden = !available || (over && !on);
  if (card.hidden) return;
  card.replaceChildren();
  const add = (tag, text, className) => {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    card.append(element);
    return element;
  };
  add('h2', on ? 'Alerts are on' : 'Get an alert when the status changes');
  if (!on) {
    add('p', 'It reaches this phone even when the app is closed or the phone is locked, usually within 30 minutes of a change.');
  } else if (over) {
    add('p', 'This journey is over, so this PNR is not being watched.');
  } else if (alertAnswer && alertAnswer.reason === 'full') {
    add('p', 'This PNR is not being watched, because the alert list is full.');
  } else {
    add('p', 'Every upcoming PNR you check on this phone is watched, even when the app is closed.');
  }
  add('p', 'The PNR and its status are kept encrypted on our server, without names, and deleted automatically when the journey is over.', 'fine-print');
  const button = add('button', '', 'spot-again');
  button.type = 'button';
  AppIcons.setButton(button, 'bell', on ? 'Turn off alerts' : 'Turn on alerts');
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      if (on) {
        await PushAlerts.turnOff();
        setMsg('Alerts are off, and your PNRs are deleted from the server.');
      } else {
        const { full } = await PushAlerts.turnOn();
        alertAnswer = full ? { reason: 'full' } : null;
        setMsg(full ? 'Alerts are on, but the list is full, so some PNRs are not watched.' : 'Alerts are on for your upcoming PNRs.');
      }
    } catch (error) {
      console.error('Could not change alerts:', error);
      setMsg(error.message || 'Alerts could not be updated. Please try again.', true);
    }
    renderAlertCard();
  });
}

async function watchShownPnr(pnr) {
  alertAnswer = null;
  renderAlertCard();
  const answer = await PushAlerts.watch(pnr);
  if (!answer || !lastResult || lastResult.pnr !== pnr) return;
  alertAnswer = answer;
  renderAlertCard();
}

async function toggleAlerts() {
  if (!('Notification' in window)) {
    setMsg('Browser notifications are not supported here.', true);
    return;
  }
  if (Notification.permission === 'default') {
    let permission;
    try {
      permission = await Notification.requestPermission();
    } catch (error) {
      console.error('Notification permission request failed:', error instanceof Error ? error.message : String(error));
      setMsg('Could not request notification permission. Check your browser settings.', true);
      return;
    }
    if (permission !== 'granted') {
      setMsg('Notification permission was not granted.', true);
      return;
    }
  }
  if (Notification.permission !== 'granted') {
    setMsg('Enable notifications in your browser settings.', true);
    return;
  }
  const pnr = shownPnr();
  if (!/^\d{10}$/.test(pnr)) return;
  const key = 'pnr-alert-' + pnr;
  if (localStorage.getItem(key)) {
    localStorage.removeItem(key);
    AppIcons.setLabel($('notify'), 'Alert me while this page is open');
    setMsg('Change alerts disabled for this PNR.');
  } else {
    const saved = PnrHistory.get(pnr);
    if (saved && saved.api) localStorage.setItem(key, statusSignature(saved.api));
    else localStorage.setItem(key, statusSignature({}));
    AppIcons.setLabel($('notify'), 'Turn off alerts');
    setMsg('Alerts are on. This page checks every 5 minutes, but only while it stays open.');
  }
}

// Chrome on Android only allows notifications through the service worker; `new Notification` throws there.
async function notifyStatusChange(pnr, body) {
  const title = `PNR ${pnr} status changed`;
  const options = { body, icon: '/app-icon-192.png', tag: `pnr-${pnr}`, data: { url: `/index.html?pnr=${pnr}` } };
  try {
    const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (registration && registration.active) await registration.showNotification(title, options);
    else new Notification(title, options);
  } catch (error) {
    console.error('Could not show the status notification:', error instanceof Error ? error.message : String(error));
  }
}

async function pollSavedPnrs() {
  const entries = PnrHistory.list().filter(e => localStorage.getItem('pnr-alert-' + e.pnr));
  for (const entry of entries) {
    try {
      const res = await fetch('/api/pnr/' + entry.pnr);
      const data = await res.json();
      if (!res.ok) throw new Error(`PNR status service returned HTTP ${res.status}.`);
      const key = 'pnr-alert-' + entry.pnr;
      const previous = localStorage.getItem(key);
      const next = statusSignature(data);
      if (previous && previous !== next) {
        const summary = (data.passengers || []).map(p => p.currentStatus).filter(Boolean).join(', ') || data.chartStatus || 'Status updated';
        await notifyStatusChange(entry.pnr, summary);
        setMsg(`PNR ${entry.pnr} status changed: ${summary}`); // still visible if the phone hides notifications
      }
      localStorage.setItem(key, next);
      PnrHistory.saveStatus(entry.pnr, data);
      if ($('pnr').value.trim() === entry.pnr) renderStatusHistory(entry.pnr);
    } catch (error) {
      console.error('Saved PNR alert polling failed:', error instanceof Error ? error.message : String(error));
    }
  }
  if (entries.length) showHistory();
}

async function check(pnr, force) {
  // Even an invalid submission supersedes a lookup still in flight.
  const run = ++checkRun;
  if (!/^\d{10}$/.test(pnr)) {
    $('pnr').setAttribute('aria-invalid', 'true');
    $('pnr').focus();
    setMsg('PNR must be exactly 10 digits.', true);
    $('result').hidden = true;
    $('resultActions').hidden = true;
    $('skeleton').hidden = true;
    $('go').disabled = false;
    AppIcons.setLabel($('go'), 'Check status');
    syncEmptyState();
    return;
  }
  $('pnr').removeAttribute('aria-invalid');
  // Checking the PNR already on screen keeps it there, so a failed refresh loses nothing.
  const refreshing = !!lastResult && lastResult.pnr === pnr && !$('result').hidden;
  const btn = $('go');
  btn.disabled = true; AppIcons.setLabel(btn, 'Checking...');
  setMsg('');
  if (!refreshing) {
    $('result').hidden = true;
    $('resultActions').hidden = true;
    $('skeleton').hidden = false;
    syncEmptyState();
    $('emptyState').hidden = true;
  }
  try {
    const res = await fetch('/api/pnr/' + pnr + (force ? '?refresh=1' : ''))
      .catch(() => { throw new Error('Could not connect. Check your internet and try again.'); });
    const d = await res.json().catch(() => null);
    if (run !== checkRun) return;
    if (!res.ok || !d) throw new Error((d && d.error) || 'Could not fetch this PNR. The service may be busy, so please try again.');
    show(d);
    const { cached, ...api } = d;
    PnrHistory.saveStatus(pnr, api);
    renderStatusHistory(pnr);
    showHistory();
    watchShownPnr(pnr);
    const alertKey = 'pnr-alert-' + pnr;
    AppIcons.setLabel($('notify'), localStorage.getItem(alertKey) ? 'Turn off alerts' : 'Alert me while this page is open');
    // Everything above the result has settled now, so bring a new result into view.
    $('skeleton').hidden = true;
    if (!refreshing) {
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      $('result').scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    }
  } catch (err) {
    if (run !== checkRun) return;
    setMsg(refreshing ? `${err.message} Still showing the last result.` : err.message, true);
  } finally {
    if (run !== checkRun) return;
    btn.disabled = false; AppIcons.setLabel(btn, 'Check status');
    $('skeleton').hidden = true;
    syncEmptyState();
  }
}

// Finds a PNR inside pasted text such as a copied WhatsApp message.
function pnrFromText(text) {
  const candidates = PnrExtract.extractPnrs(text);
  if (!candidates.length) return { error: 'No 10-digit PNR was found in the pasted text.' };
  const pnr = PnrExtract.pickPnr(candidates);
  if (!pnr) return { error: 'Several numbers were found. Copy just the PNR and try again.' };
  return { pnr };
}

function useText(text) {
  const found = pnrFromText(text);
  if (found.error) return setMsg(found.error, true);
  $('pnr').value = found.pnr;
  check(found.pnr);
}

$('pasteBtn').addEventListener('click', async () => {
  try {
    useText(await navigator.clipboard.readText());
  } catch (error) {
    setMsg('Clipboard access was blocked. Paste into the box with a long-press instead.', true);
    $('pnr').focus();
  }
});
$('pnr').addEventListener('paste', event => {
  const text = (event.clipboardData && event.clipboardData.getData('text')) || '';
  if (/^\s*\d{10}\s*$/.test(text) || !/\D/.test(text.trim()) && text.trim().length <= 10) return;
  event.preventDefault();
  useText(text);
});

function showHistory() {
  PnrHistory.render($('history'), pnr => { $('pnr').value = pnr; check(pnr); });
}

function historyUpdated() {
  showHistory();
  const pnr = $('pnr').value.trim();
  if (/^\d{10}$/.test(pnr)) {
    AppIcons.setLabel($('notify'), localStorage.getItem('pnr-alert-' + pnr) ? 'Turn off alerts' : 'Alert me while this page is open');
  }
}

$('pnr').addEventListener('input', e => {
  e.target.value = e.target.value.replace(/\D/g, '');
  e.target.removeAttribute('aria-invalid');
});
// One box for everything: 10 digits is a PNR, 4-6 digits is a train number.
$('pnrForm').addEventListener('submit', e => {
  e.preventDefault();
  const value = $('pnr').value.trim();
  if (/^\d{4,6}$/.test(value)) {
    window.location.href = 'track-train.html?train=' + encodeURIComponent(value);
    return;
  }
  check(value);
});
$('refresh').addEventListener('click', refreshStatus);
$('notify').addEventListener('click', toggleAlerts);
$('copySummary').addEventListener('click', () => copyJourneySummary());
$('shareSummary').addEventListener('click', shareJourneySummary);
$('copyPnrLink').addEventListener('click', copyPnrLink);
$('shareArrival').addEventListener('click', shareArrival);
$('printStatus').addEventListener('click', () => downloadStatusImage());
$('shareCard').addEventListener('click', () => downloadStatusImage(true));
$('shareMobileNumber').addEventListener('input', event => {
  event.target.value = event.target.value.replace(/\D/g, '');
});
window.addEventListener('pnr-history-updated', historyUpdated);
window.addEventListener('pnr-backup-message', e => setMsg(e.detail.message, e.detail.bad));
setInterval(pollSavedPnrs, 5 * 60 * 1000);

// Optional auto-refresh while the page is open, only until the chart is prepared.
const AUTO_KEY = 'pnr-auto-refresh';
$('autoRefresh').checked = localStorage.getItem(AUTO_KEY) === '1';
$('autoRefresh').addEventListener('change', () => {
  try { localStorage.setItem(AUTO_KEY, $('autoRefresh').checked ? '1' : '0'); } catch (error) { /* optional preference */ }
});
setInterval(() => {
  if (!$('autoRefresh').checked || document.visibilityState !== 'visible' || $('result').hidden) return;
  if (lastResult && /prepared/i.test(lastResult.chartStatus || '') && !/not/i.test(lastResult.chartStatus || '')) return;
  refreshStatus();
}, 5 * 60 * 1000);
showHistory();
const initialPnr = new URLSearchParams(window.location.search).get('pnr');
if (initialPnr && /^\d{10}$/.test(initialPnr)) {
  $('pnr').value = initialPnr;
  check(initialPnr);
}

// "PNR status" was chosen for something shared to the app (see share.html).
if (new URLSearchParams(window.location.search).get('share') === '1') {
  history.replaceState(null, '', window.location.pathname);
  // An app update must not reload the page now: the shared content can be read only once.
  document.dispatchEvent(new Event('input'));
  ShareImport.run(async pnr => {
    $('pnr').value = pnr;
    await check(pnr);
    return Boolean(lastResult && lastResult.pnr === pnr && !$('result').hidden);
  }, 'and its status is below.');
}

// Favourite trains saved on the Track train page: one tap tracks them.
(function renderHomeFavourites() {
  const box = $('homeFavs');
  let list = [];
  try { const v = JSON.parse(localStorage.getItem('rail-journey-fav-trains-v1')); list = Array.isArray(v) ? v : []; } catch (error) { list = []; }
  box.hidden = !list.length;
  if (!list.length) return;
  const label = document.createElement('span');
  label.textContent = 'Favourite trains';
  box.appendChild(label);
  list.forEach(item => {
    const link = document.createElement('a');
    link.className = 'chip-btn';
    link.href = 'track-train.html?train=' + encodeURIComponent(item.number);
    link.textContent = `★ ${item.number}`;
    if (item.name) link.title = item.name;
    box.appendChild(link);
  });
})();
