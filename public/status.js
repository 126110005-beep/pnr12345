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
  const route = [d.fromName || d.from, d.toName || d.to].filter(Boolean).join(' to ');
  const passengers = d.passengers || [];
  const quota = passengers.map((p, index) =>
    `Passenger ${p.number || index + 1}: ${String(p.quota || '').trim() || 'Unavailable'}`
  ).join('; ') || 'Unavailable';
  const statuses = passengers.map((p, index) =>
    `Passenger ${p.number || index + 1}: ${p.currentStatus || p.bookingStatus || 'Status unavailable'}`
  );
  return [
    d.trainName ? `${d.trainName}${d.trainNumber ? ` (${d.trainNumber})` : ''}` : d.trainNumber ? `Train ${d.trainNumber}` : 'Train journey',
    route ? `Route: ${route}` : '',
    d.journeyDate ? `Journey date: ${d.journeyDate}` : '',
    d.travelClass ? `Class: ${d.travelClass}` : '',
    `PNR: ${d.pnr || ''}`,
    `Quota: ${quota}`,
    `Passenger name: ${String(passengerName || '').trim()}`,
    `Mobile no: ${String(mobileNumber || '').trim()}`,
    d.chartStatus ? `Chart: ${d.chartStatus}` : '',
    ...statuses,
  ].filter(Boolean).join('\n');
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

async function copyJourneySummary() {
  if (!lastResult) return;
  const text = shareText(lastResult, $('sharePassengerName').value, $('shareMobileNumber').value);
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
  if (typeof navigator.share !== 'function') {
    await copyJourneySummary();
    return;
  }
  try {
    await navigator.share({
      title: 'Train journey status',
      text: shareText(lastResult, $('sharePassengerName').value, $('shareMobileNumber').value),
    });
  } catch (error) {
    if (error.name !== 'AbortError') await copyJourneySummary();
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
  const pnr = $('pnr').value.trim();
  if (!/^\d{10}$/.test(pnr)) return;
  const key = 'pnr-alert-' + pnr;
  if (localStorage.getItem(key)) {
    localStorage.removeItem(key);
    AppIcons.setLabel($('notify'), 'Enable change alerts');
    setMsg('Change alerts disabled for this PNR.');
  } else {
    const saved = PnrHistory.get(pnr);
    if (saved && saved.api) localStorage.setItem(key, statusSignature(saved.api));
    else localStorage.setItem(key, statusSignature({}));
    AppIcons.setLabel($('notify'), 'Disable change alerts');
    setMsg('Change alerts enabled. Keep this page open.');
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
  btn.disabled = true; AppIcons.setLabel(btn, 'Checking...');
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
    AppIcons.setLabel($('notify'), localStorage.getItem(alertKey) ? 'Disable change alerts' : 'Enable change alerts');
  } catch (err) {
    setMsg(err.message, true);
  } finally {
    btn.disabled = false; AppIcons.setLabel(btn, 'Check status');
  }
}

function showHistory() {
  PnrHistory.render($('history'), pnr => { $('pnr').value = pnr; check(pnr); });
}

function historyUpdated() {
  showHistory();
  const pnr = $('pnr').value.trim();
  if (/^\d{10}$/.test(pnr)) {
    AppIcons.setLabel($('notify'), localStorage.getItem('pnr-alert-' + pnr) ? 'Disable change alerts' : 'Enable change alerts');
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
const initialPnr = new URLSearchParams(window.location.search).get('pnr');
if (initialPnr && /^\d{10}$/.test(initialPnr)) {
  $('pnr').value = initialPnr;
  check(initialPnr);
}
