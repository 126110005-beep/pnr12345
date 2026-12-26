// status.js — PNR status page. Calls your /api/pnr/:pnr route and shows the result.

const $ = id => document.getElementById(id);
let lastResult = null;

function setMsg(text, bad) {
  $('msg').textContent = text || '';
  $('msg').className = 'msg' + (bad ? ' err' : '');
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
      ...(snapshot.passengers || []).map(p => `Passenger ${p.number}: ${p.currentStatus || p.bookingStatus || 'Unknown'}`),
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
  ];
  const match = explanations.find(([pattern]) => pattern.test(status));
  return match ? match[1] : '';
}

function renderStatusCell(cell, value) {
  const text = value || '-';
  const status = document.createElement('span');
  status.textContent = text;
  cell.appendChild(status);
  const explanation = statusExplanation(text);
  if (explanation) {
    const help = document.createElement('small');
    help.className = 'status-explanation';
    help.textContent = explanation;
    cell.appendChild(help);
  }
}

function shareText(d, passengerName, mobileNumber) {
  const display = value => String(value || '').trim();
  const stationDetailsText = details => {
    if (!details) return '';
    const namedCode = (name, code) => name
      ? `${name}${code ? ` (${code})` : ''}`
      : code || '';
    return [
      namedCode(details.zoneName, details.zoneCode) && `Zone: ${namedCode(details.zoneName, details.zoneCode)}`,
      namedCode(details.divisionName, details.divisionCode) && `Division: ${namedCode(details.divisionName, details.divisionCode)}`,
    ].filter(Boolean).join(' | ');
  };
  const stationDetailsLine = (label, details) => {
    const text = stationDetailsText(details);
    return text ? `_${label ? `${label}: ` : ''}${text}_` : '';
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
  const originStation = display(d.fromName || d.from);
  const boardingStation = display(d.boardingName || d.boarding || d.fromName || d.from);
  const originTime = display(d.originatingTime);
  const boardingTime = display(d.boardingTime);
  const originStationDetails = stationDetailsText(d.fromStationDetails);
  const boardingStationDetails = stationDetailsText(d.boardingStationDetails);
  const toStationDetails = stationDetailsText(d.toStationDetails);
  const sameValue = (first, second) =>
    !!first && !!second && first.trim().toUpperCase() === second.trim().toUpperCase();
  const sameDate = sameValue(originDate, boardingDate);
  const sameStation = sameValue(originStation, boardingStation);
  const sameTime = sameValue(originTime, boardingTime);
  const pairedDetail = (label, origin, boarding) => {
    if (!origin && !boarding) return '';
    if (!origin) return `*Boarding ${label}:* ${boarding}`;
    if (!boarding) return `*Originating ${label}:* ${origin}`;
    return `*${label}:* ${sameValue(origin, boarding) ? origin : `Originating ${origin} / Boarding ${boarding}`}`;
  };
  const stopLine = (label, date, station, time) => {
    const details = [
      date && `*Date:* ${date}`,
      station && `*Station:* ${station}`,
      time && `*Time:* ${time}`,
    ].filter(Boolean);
    return details.length ? `*${label}:* ${details.join(' | ')}` : '';
  };
  const originBoarding = sameDate || sameStation || sameTime
    ? [
      pairedDetail('Date', originDate, boardingDate),
      pairedDetail('Station', originStation, boardingStation),
      pairedDetail('Time', originTime, boardingTime),
    ].filter(Boolean).join(' | ')
    : '';
  const passengers = Array.isArray(d.passengers) ? d.passengers : [];
  const berthCount = passengers.length;
  const berthWords = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
  const requiredBerths = berthCount
    ? `${String(berthCount).padStart(2, '0')}${berthWords[berthCount] ? ` (${berthWords[berthCount]})` : ''}`
    : '';
  const classCode = String(d.travelClass || '').trim().toUpperCase().replace(/[\s-]/g, '');
  const classNames = {
    '1A': '1st AC', '1AC': '1st AC',
    '2A': '2nd AC', '2AC': '2nd AC',
    '3A': '3rd AC', '3AC': '3rd AC',
    '3E': '3rd AC Economy', '3ECO': '3rd AC Economy',
    SL: 'Sleeper', SLEEPER: 'Sleeper',
    CC: 'AC Chair Car', EC: 'Executive Chair Car', '2S': 'Second Sitting',
  };
  const originBoardingLines = [];
  if (originBoarding) {
    originBoardingLines.push(`*Originating / Boarding:* ${originBoarding}`);
    if (sameStation && originStationDetails && originStationDetails === boardingStationDetails) {
      originBoardingLines.push(stationDetailsLine('', d.fromStationDetails));
    } else {
      originBoardingLines.push(stationDetailsLine('Originating', d.fromStationDetails));
      originBoardingLines.push(stationDetailsLine('Boarding', d.boardingStationDetails));
    }
  } else {
    const originLine = stopLine('Originating', originDate, originStation, originTime);
    const boardingLine = stopLine('Boarding', boardingDate, boardingStation, boardingTime);
    if (originLine) {
      originBoardingLines.push(originLine);
      if (originStation) originBoardingLines.push(stationDetailsLine('', d.fromStationDetails));
    }
    if (boardingLine) {
      originBoardingLines.push(boardingLine);
      if (boardingStation) originBoardingLines.push(stationDetailsLine('', d.boardingStationDetails));
    }
  }
  const toStation = display(d.toName || d.to);
  const toStationLines = toStation
    ? [`*To Station:* ${toStation}`, stationDetailsLine('', d.toStationDetails)].filter(Boolean)
    : [];
  const tripLines = [
    display(d.pnr) && `*PNR No:* ${display(d.pnr)}`,
    ...originBoardingLines,
    formatDate(d.journeyDate || d.boardingDate) && `*Travelling Date:* ${formatDate(d.journeyDate || d.boardingDate)}`,
    ...toStationLines,
    display(d.trainNumber) && `*Train Number:* ${display(d.trainNumber)}`,
    (classNames[classCode] || display(d.travelClass)) && `*Class:* ${classNames[classCode] || display(d.travelClass)}`,
    requiredBerths && `*Required Berth:* ${requiredBerths}`,
  ].filter(Boolean);
  const passengerLines = [
    display(passengerName) && `*Name:* ${display(passengerName)}`,
    display(mobileNumber) && `*Contact No:* ${display(mobileNumber)}`,
  ].filter(Boolean);
  return [
    '*PNR TRAVEL DETAILS*',
    ...tripLines,
    ...(passengerLines.length ? ['', '*PASSENGER DETAILS*', ...passengerLines] : []),
  ].join('\n');
}

function dateBeforeByDays(value, days) {
  const match = /^(\d{2})[-/.](\d{2})[-/.](\d{4})$/.exec(String(value || '').trim());
  if (!match || !Number.isInteger(days) || days < 0) return '';
  const date = new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]) - days));
  return `${String(date.getUTCDate()).padStart(2, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${date.getUTCFullYear()}`;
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
  const boarding = stops.find(stop => String(stop.StationCode || '').trim().toUpperCase() === boardingCode);
  const boardingDate = d.boardingDate || d.journeyDate;
  const originDay = Number(origin.Day);
  const boardingDay = Number(boarding && boarding.Day);
  const originDate = Number.isInteger(originDay) && Number.isInteger(boardingDay) && boardingDay >= originDay
    ? dateBeforeByDays(boardingDate, boardingDay - originDay)
    : '';

  let originStationDetails = originCode === String(d.from || '').trim().toUpperCase()
    ? d.fromStationDetails
    : null;
  if (!originStationDetails) {
    const stationResponse = await fetch(`/api/stations?q=${encodeURIComponent(originCode)}`);
    if (!stationResponse.ok) throw new Error('Could not load originating station details.');
    const stationMatches = await stationResponse.json();
    originStationDetails = stationMatches.find(station =>
      String(station.code || '').toUpperCase() === originCode) || null;
  }

  return shareText({
    ...d,
    from: originCode,
    fromName: origin.StationName || originCode,
    fromStationDetails: originStationDetails,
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

async function downloadStatusImage() {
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
  context.fillStyle = '#ffffff';
  context.font = '700 34px Manrope, sans-serif';
  context.fillText(d.trainName ? `${d.trainNumber || ''} ${d.trainName}`.trim() : 'Train journey', 48, 92);
  context.textAlign = 'right';
  context.font = '700 24px Manrope, sans-serif';
  context.fillText(`PNR ${d.pnr || ''}`, width - 48, 92);
  context.textAlign = 'left';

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
    context.fillText(passenger.currentStatus || '-', 650, y + 43);
  });

  if (!passengers.length) {
    context.fillStyle = '#1b2438';
    context.font = '16px Manrope, sans-serif';
    context.fillText('Passenger status unavailable', 48, 430);
  }

  try {
    await document.fonts.ready;
  } catch (error) {}

  canvas.toBlob(blob => {
    if (!blob) {
      setMsg('Could not create the status image.', true);
      return;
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
  const pnr = $('pnr').value.trim();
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

function renderJourneyTimeline(d) {
  const passengers = d.passengers || [];
  $('timelineJourney').textContent = d.journeyDate || 'Date unavailable';
  $('timelineBooking').textContent = passengers.map(p => p.bookingStatus).filter(Boolean).join(', ') || 'Status unavailable';
  $('timelineCurrent').textContent = passengers.map(p => p.currentStatus || p.bookingStatus).filter(Boolean).join(', ') || 'Status unavailable';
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

    if (!quota) {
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

function show(d) {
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
  renderJourneyTimeline(d);
  renderQuotaStatus(d.passengers || []);
  renderStatusHistory(d.pnr);
  RailExtras.renderPrediction($('predictionPanel'), d.prediction);
  RailExtras.renderChartEstimate($('chartPanel'), d.chartEstimate);
  RailExtras.renderBerthMap($('berthPanel'), d.berth);
  RailExtras.renderFreshness($('freshnessLine'), d.fetchedAt, d.cached);
  renderWatchPanel(d.pnr);

  const body = $('rRows');
  body.innerHTML = '';
  (d.passengers || []).forEach((p, i) => {
    const tr = document.createElement('tr');
    const number = document.createElement('td');
    number.textContent = p.number || i + 1;
    tr.appendChild(number);
    const booking = document.createElement('td');
    renderStatusCell(booking, p.bookingStatus);
    tr.appendChild(booking);
    const quota = document.createElement('td');
    renderStatusCell(quota, p.quota);
    tr.appendChild(quota);
    const current = document.createElement('td');
    renderStatusCell(current, p.currentStatus);
    tr.appendChild(current);
    body.appendChild(tr);
  });

  $('rNote').textContent = d.mock
    ? 'Sample data: the server is in mock mode (USE_MOCK=true).'
    : d.cached ? 'Shown from a recent check (updates every 10 minutes).' : '';
  $('result').hidden = false;
  $('resultActions').hidden = false;
  $('lastChecked').textContent = d.cached ? 'Checked just now (cached)' : 'Checked just now';
  $('shareSummary').hidden = false;
  $('resultAnnouncement').textContent = `PNR status loaded${d.trainName ? ` for ${d.trainName}` : ''}.`;
}

async function refreshStatus() {
  const pnr = $('pnr').value.trim();
  if (!/^\d{10}$/.test(pnr)) return;
  const btn = $('refresh');
  btn.disabled = true;
  AppIcons.setLabel(btn, I18N.t('refreshing'));
  try {
    await check(pnr, true);
  } finally {
    btn.disabled = false;
    AppIcons.setLabel(btn, I18N.t('refreshStatus'));
  }
}

function statusSignature(d) {
  return JSON.stringify({
    chartStatus: d.chartStatus || '',
    passengers: (d.passengers || []).map(p => `${p.bookingStatus || ''}|${p.currentStatus || ''}`),
  });
}

async function toggleAlerts() {
  if (!('Notification' in window)) {
    setMsg(I18N.t('pushUnsupported'), true);
    return;
  }
  const pnr = $('pnr').value.trim();
  if (!/^\d{10}$/.test(pnr)) return;
  const key = 'pnr-alert-' + pnr;
  const enabled = Boolean(localStorage.getItem(key));
  if (enabled) {
    // Turn off: stop server-side monitoring and local polling.
    localStorage.removeItem(key);
    try { await RailExtras.unwatchPnr(pnr); } catch (error) { /* best effort */ }
    AppIcons.setLabel($('notify'), I18N.t('enableChangeAlerts'));
    setMsg(I18N.t('unwatchPnr'));
    return;
  }

  // Turn on: ask for notification permission, subscribe to push, then
  // register the PNR for server-side monitoring.
  let permission = Notification.permission;
  if (permission !== 'granted') {
    try {
      permission = await Notification.requestPermission();
    } catch (error) {
      console.error('Notification permission request failed:', error instanceof Error ? error.message : String(error));
      setMsg(I18N.t('pushDenied'), true);
      return;
    }
    if (permission !== 'granted') {
      setMsg(I18N.t('pushDenied'), true);
      return;
    }
  }
  try {
    const result = await RailExtras.subscribePush();
    if (!result.ok && result.reason === 'unsupported') {
      setMsg(I18N.t('pushUnsupported'), true);
      return;
    }
    const signature = lastResult ? statusSignature(lastResult) : statusSignature({});
    localStorage.setItem(key, signature);
    await RailExtras.watchPnr(pnr, signature);
    AppIcons.setLabel($('notify'), I18N.t('disableChangeAlerts'));
    setMsg(I18N.t('pushEnabled'));
  } catch (error) {
    console.error('Could not enable PNR monitoring:', error instanceof Error ? error.message : String(error));
    setMsg('Could not enable monitoring. Please try again.', true);
  }
}

function renderWatchPanel(pnr) {
  const panel = $('watchPanel');
  if (!panel) return;
  panel.hidden = false;
  $('watchTitle').textContent = I18N.t('watchlistTitle');
  $('watchNote').textContent = I18N.t('monitorNote');
  const enabled = Boolean(localStorage.getItem('pnr-alert-' + pnr));
  const status = $('watchStatus');
  status.hidden = !enabled;
  if (enabled) {
    status.textContent = '✓ ' + I18N.t('watching');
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
        new Notification(`PNR ${entry.pnr} status changed`, {
          body: (data.passengers || []).map(p => p.currentStatus).filter(Boolean).join(', ') || data.chartStatus || 'Status updated',
        });
        try { await RailExtras.watchPnr(entry.pnr, next); } catch (error) { /* keep local polling if sync fails */ }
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
  if (!/^\d{10}$/.test(pnr)) {
    $('pnr').setAttribute('aria-invalid', 'true');
    $('pnr').focus();
    setMsg('PNR must be exactly 10 digits.', true);
    $('result').hidden = true;
    $('resultActions').hidden = true;
    return;
  }
  $('pnr').removeAttribute('aria-invalid');
  const btn = $('go');
  btn.disabled = true; AppIcons.setLabel(btn, I18N.t('checking'));
  setMsg('');
  $('result').hidden = true;
  $('resultActions').hidden = true;
  try {
    const res = await fetch('/api/pnr/' + pnr + (force ? '?refresh=1' : ''));
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || 'Could not fetch this PNR.');
    show(d);
    const { cached, ...api } = d;
    PnrHistory.saveStatus(pnr, api);
    renderStatusHistory(pnr);
    showHistory();
    const alertKey = 'pnr-alert-' + pnr;
    AppIcons.setLabel($('notify'), localStorage.getItem(alertKey) ? I18N.t('disableChangeAlerts') : I18N.t('enableChangeAlerts'));
  } catch (err) {
    setMsg(err.message, true);
  } finally {
    btn.disabled = false; AppIcons.setLabel(btn, I18N.t('checkStatus'));
  }
}

function showHistory() {
  PnrHistory.render($('history'), pnr => { $('pnr').value = pnr; check(pnr); });
}

function historyUpdated() {
  showHistory();
  const pnr = $('pnr').value.trim();
  if (/^\d{10}$/.test(pnr)) {
    AppIcons.setLabel($('notify'), localStorage.getItem('pnr-alert-' + pnr) ? I18N.t('disableChangeAlerts') : I18N.t('enableChangeAlerts'));
  }
}

$('pnr').addEventListener('input', e => {
  e.target.value = e.target.value.replace(/\D/g, '');
  e.target.removeAttribute('aria-invalid');
});
$('pnrForm').addEventListener('submit', e => { e.preventDefault(); check($('pnr').value.trim()); });
$('refresh').addEventListener('click', refreshStatus);
$('notify').addEventListener('click', toggleAlerts);
$('copySummary').addEventListener('click', copyJourneySummary);
$('shareSummary').addEventListener('click', shareJourneySummary);
$('copyPnrLink').addEventListener('click', copyPnrLink);
$('printStatus').addEventListener('click', downloadStatusImage);
$('shareMobileNumber').addEventListener('input', event => {
  event.target.value = event.target.value.replace(/\D/g, '');
});
window.addEventListener('pnr-history-updated', historyUpdated);
window.addEventListener('pnr-backup-message', e => setMsg(e.detail.message, e.detail.bad));
setInterval(pollSavedPnrs, 5 * 60 * 1000);
showHistory();

// ---- Language + i18n ----
I18N.setLanguage(I18N.detect());
I18N.languageSelect();
I18N.apply();

const initialPnr = new URLSearchParams(window.location.search).get('pnr');
if (initialPnr && /^\d{10}$/.test(initialPnr)) {
  $('pnr').value = initialPnr;
  check(initialPnr);
}
