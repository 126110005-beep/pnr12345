// pnr-alerts.js — watches PNRs for phones that asked for alerts, and notifies them of changes.
//
// Each row is one PNR on one phone. The PNR, its last status and the phone's push address are
// encrypted, and a row is deleted when its journey ends, so nothing outlives the trip. Names and
// mobile numbers are never stored. One secret (ALERTS_SECRET) gives all the keys.
const crypto = require('crypto');
const JourneyRules = require('./public/journey-rules');
const StationMatch = require('./public/station-match');

const { HOUR } = JourneyRules;
const MINUTE = 60 * 1000;
const MAX_PER_PHONE = 30; // as many as the saved list holds
const MAX_WATCHES = 300; // keeps the timed check from overloading the railway service
const FIRST_CHECK_WITHIN = 24 * HOUR; // a PNR that cannot be read by then is dropped
const RECHECK_AFTER = 10 * MINUTE;
const AFTER_ARRIVAL = 3 * HOUR; // trains run late
const LOOKUPS_AT_ONCE = 3;

// Only the browsers' own push services: the address comes from the visitor, and this server
// must not be made to call anything else.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/,
];

function validSubscription(subscription) {
  const { endpoint, keys } = subscription || {};
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  return url.protocol === 'https:' && !url.port && !url.username && PUSH_HOSTS.some(host => host.test(url.hostname))
    && /^[\w-]{80,100}=*$/.test((keys && keys.p256dh) || '') && /^[\w-]{20,30}=*$/.test((keys && keys.auth) || '');
}

function createKeys(secret) {
  const derive = purpose => Buffer.from(crypto.hkdfSync('sha256', secret, 'rail-journey', purpose, 32));
  const encryptionKey = derive('encrypt');
  const nameKey = derive('names');
  const signer = crypto.createECDH('prime256v1');
  signer.setPrivateKey(derive('push'));
  return {
    publicKey: signer.getPublicKey('base64url'),
    vapid: {
      subject: 'https://railjourney.app',
      publicKey: signer.getPublicKey('base64url'),
      privateKey: signer.getPrivateKey().toString('base64url').padStart(43, 'A'),
    },
    // A keyed hash: a plain one could be undone by trying every 10-digit number.
    name: value => crypto.createHmac('sha256', nameKey).update(String(value)).digest('base64url'),
    lock(value) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
      const text = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64');
    },
    unlock(stored) {
      const data = Buffer.from(String(stored), 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, data.subarray(0, 12));
      decipher.setAuthTag(data.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'));
    },
  };
}

// The parts of a ticket worth an alert. No names, and null where the answer is incomplete.
function snapshot(ticket) {
  const passengers = (ticket && ticket.passengers) || [];
  if (!passengers.length || passengers.some(p => !p.currentStatus)) return null;
  const chart = String(ticket.chartStatus || '');
  return {
    chart: /prepared/i.test(chart) && !/not/i.test(chart),
    passengers: passengers.map(p => [String(p.currentStatus).trim().toUpperCase(), String(p.quota || '').trim().toUpperCase()]),
  };
}

const TEXT = {
  en: {
    confirmed: 'Confirmed', ho: 'Confirmed in HO quota', chart: 'Chart prepared', cancelled: 'Cancelled', rac: 'RAC',
    moved: 'Moved to a new PNR', released: 'Released from this PNR', newEnding: 'New PNR ending', changed: 'Status changed', passenger: 'Passenger', ending: 'PNR ending',
  },
  hi: {
    confirmed: 'कन्फ़र्म', ho: 'HO कोटे में कन्फ़र्म', chart: 'चार्ट बन गया', cancelled: 'रद्द', rac: 'RAC',
    moved: 'नए PNR में भेजा गया', released: 'इस PNR से हटाया गया', newEnding: 'नए PNR के आखिरी अंक', changed: 'स्थिति बदली', passenger: 'यात्री', ending: 'PNR के आखिरी अंक',
  },
};

// What to say about a change, or null when there is none.
function describeChange(before, after, ticket, pnr, lang) {
  if (JSON.stringify(before) === JSON.stringify(after)) return null;
  const text = TEXT[lang] || TEXT.en;
  const isReleased = ([status] = ['']) => /^REL(D|EASED)?\b/.test(status);
  const staying = after.passengers.filter(p => !isReleased(p));
  const all = test => staying.length > 0 && staying.every(test);
  const newPnrs = ticket.newPnrs || [];
  const released = after.passengers.some((p, i) => isReleased(p) && !isReleased(before.passengers[i]));
  const statusChanged = JSON.stringify(before.passengers) !== JSON.stringify(after.passengers);
  let headline = text.changed;
  if (!statusChanged) headline = text.chart;
  else if (released) headline = newPnrs.length ? text.moved : text.released; // the most important news
  else if (all(([status, quota]) => /^(CNF|CONFIRMED)\b/.test(status) && quota === 'HO')) headline = text.ho;
  else if (all(([status]) => /^(CNF|CONFIRMED)\b/.test(status))) headline = text.confirmed;
  else if (all(([status]) => /^CAN/.test(status))) headline = text.cancelled;
  else if (all(([status]) => /^RAC\b/.test(status))) headline = text.rac;
  if (!statusChanged && !after.chart) return null; // the chart going back is railway noise
  const lines = after.passengers.map(([status], i) => {
    const old = (before.passengers[i] || [])[0];
    const line = old && old !== status ? `${old} → ${status}` : status;
    return after.passengers.length > 1 ? `${text.passenger} ${i + 1}: ${line}` : line;
  });
  if (after.chart && !before.chart && statusChanged) lines.push(text.chart);
  if (released) newPnrs.forEach(other => lines.push(`${text.newEnding} ${other.slice(-4)}`));
  lines.push(`${text.ending} ${pnr.slice(-4)}`);
  return {
    title: `${headline} · ${[ticket.trainNumber, String(ticket.journeyDate || '').slice(0, 5)].filter(Boolean).join(' · ')}`,
    body: lines.join('\n'),
    url: `/index.html?pnr=${pnr}`,
  };
}

// When to stop asking the railway, and when to delete. Without a timetable, three days after the
// date of travel covers the longest trains.
function journeyTimes(ticket, stops) {
  const date = ticket.boardingDate || ticket.journeyDate;
  const midnight = JourneyRules.instant(date, '00:00');
  if (midnight === null) return null;
  const late = { stopAt: midnight + 2 * 24 * HOUR, endsAt: midnight + 4 * 24 * HOUR };
  const boarding = StationMatch.boardingStop(stops, ticket);
  if (!boarding) return late;
  const leaves = JourneyRules.instant(date, boarding.STD);
  const to = String(ticket.to || '').trim().toUpperCase();
  const last = stops.find(stop => String(stop.StationCode || '').trim().toUpperCase() === to);
  const days = last ? Number(last.Day) - Number(boarding.Day) : NaN;
  const arrives = days >= 0 ? JourneyRules.instant(JourneyRules.addDays(date, days), last.STA) : null;
  return {
    stopAt: leaves === null ? late.stopAt : leaves + AFTER_ARRIVAL,
    endsAt: arrives === null ? late.endsAt : arrives + AFTER_ARRIVAL,
  };
}

// `database()` returns the shared database or null; `lookup(pnr)` asks the railway for a ticket;
// `stopsOf(train)` gives its timetable.
function createAlerts({ secret, database, lookup, stopsOf, send, now = Date.now }) {
  const keys = secret && secret.length >= 32 ? createKeys(secret) : null;
  const deliver = send || (async (subscription, payload, options) => {
    const webPush = await import('web-push'); // ESM-only, which Vercel cannot require()
    return webPush.sendNotification(subscription, payload, { ...options, vapidDetails: keys.vapid });
  });
  let schema;

  async function run(sql, args = []) {
    const db = database();
    if (!schema) {
      schema = db.execute({ sql: `CREATE TABLE IF NOT EXISTS pnr_alerts (
        phone TEXT NOT NULL,
        ticket TEXT NOT NULL,
        details TEXT NOT NULL,
        last_status TEXT,
        lang TEXT NOT NULL,
        checked_at INTEGER NOT NULL,
        stop_at INTEGER NOT NULL,
        ends_at INTEGER NOT NULL,
        PRIMARY KEY (phone, ticket)
      )`, args: [] }).catch(error => { schema = undefined; throw error; });
    }
    await schema;
    return db.execute({ sql, args });
  }

  const ready = () => Boolean(keys && database());

  // `ticket` is the status the visitor has just seen, when the server still has it.
  async function watch({ subscription, pnr, lang, ticket }) {
    const phone = keys.name(subscription.endpoint);
    const id = keys.name(pnr);
    const time = now();
    const seen = snapshot(ticket);
    const times = ticket ? journeyTimes(ticket, await stopsOf(ticket.trainNumber).catch(() => [])) : null;
    if (times && times.stopAt <= time) return { watching: false, reason: 'over' };
    await deleteFinished();
    const existing = await run('SELECT 1 FROM pnr_alerts WHERE phone = ? AND ticket = ?', [phone, id]);
    if (!existing.rows.length) {
      const counts = (await run('SELECT COUNT(*) AS total, COALESCE(SUM(phone = ?), 0) AS mine FROM pnr_alerts WHERE ends_at > ?', [phone, time])).rows[0];
      if (Number(counts.mine) >= MAX_PER_PHONE || Number(counts.total) >= MAX_WATCHES) return { watching: false, reason: 'full' };
    }
    const until = times || { stopAt: time + FIRST_CHECK_WITHIN, endsAt: time + FIRST_CHECK_WITHIN };
    await run(`INSERT INTO pnr_alerts (phone, ticket, details, last_status, lang, checked_at, stop_at, ends_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(phone, ticket) DO UPDATE SET details = excluded.details, lang = excluded.lang,
        last_status = COALESCE(excluded.last_status, last_status),
        checked_at = CASE WHEN excluded.last_status IS NULL THEN checked_at ELSE excluded.checked_at END,
        stop_at = CASE WHEN excluded.last_status IS NULL THEN stop_at ELSE excluded.stop_at END,
        ends_at = CASE WHEN excluded.last_status IS NULL THEN ends_at ELSE excluded.ends_at END`,
    [phone, id, keys.lock({ pnr, subscription }), seen && keys.lock(seen), lang === 'hi' ? 'hi' : 'en',
      seen ? time : 0, until.stopAt, until.endsAt]);
    return { watching: true };
  }

  const unwatch = (endpoint, pnr) => run('DELETE FROM pnr_alerts WHERE phone = ? AND ticket = ?', [keys.name(endpoint), keys.name(pnr)]);
  const forgetPhone = endpoint => run('DELETE FROM pnr_alerts WHERE phone = ?', [keys.name(endpoint)]);
  const deleteFinished = () => run('DELETE FROM pnr_alerts WHERE ends_at <= ?', [now()]);

  async function tell(row, details, ticket, after, counts) {
    const before = row.last_status ? keys.unlock(row.last_status) : null;
    if (before && JSON.stringify(before) === JSON.stringify(after)) return;
    // Two overlapping runs may both see the change; only the one that records it sends the alert.
    const locked = keys.lock(after);
    const recorded = await run('UPDATE pnr_alerts SET last_status = ? WHERE phone = ? AND ticket = ? AND last_status IS ?',
      [locked, row.phone, row.ticket, row.last_status]);
    const message = before && describeChange(before, after, ticket, details.pnr, row.lang);
    if (!message || !Number(recorded.rowsAffected)) return;
    try {
      await deliver(details.subscription, JSON.stringify({ ...message, tag: `pnr-${details.pnr}` }), {
        TTL: 24 * 60 * 60, urgency: 'high', timeout: 15000, topic: row.ticket.slice(0, 32),
      });
      counts.sent += 1;
    } catch (error) {
      if ([404, 410].includes(error.statusCode)) { // alerts were turned off, or the app was removed
        await run('DELETE FROM pnr_alerts WHERE phone = ?', [row.phone]);
        counts.gone += 1;
        return;
      }
      counts.failed += 1;
      console.error('Could not send a PNR alert:', error.statusCode || error.code || error.name);
      await run('UPDATE pnr_alerts SET last_status = ? WHERE phone = ? AND ticket = ? AND last_status = ?',
        [row.last_status, row.phone, row.ticket, locked]); // so the next run tries again
    }
  }

  async function checkOne(id, counts) {
    const time = now();
    // Claiming the PNR keeps an overlapping run from asking the railway for it too.
    const claimed = await run('UPDATE pnr_alerts SET checked_at = ? WHERE ticket = ? AND checked_at <= ?', [time, id, time - RECHECK_AFTER]);
    if (!Number(claimed.rowsAffected)) return;
    const { rows } = await run('SELECT * FROM pnr_alerts WHERE ticket = ?', [id]);
    const opened = [];
    for (const row of rows) {
      try { opened.push([row, keys.unlock(row.details)]); } catch { // the secret was changed
        await run('DELETE FROM pnr_alerts WHERE phone = ? AND ticket = ?', [row.phone, row.ticket]);
      }
    }
    if (!opened.length) return;
    let ticket;
    try {
      ticket = await lookup(opened[0][1].pnr);
    } catch (error) {
      counts.unread += 1;
      // A number that was never a real PNR is dropped at once.
      if (error.statusCode === 404) await run('DELETE FROM pnr_alerts WHERE ticket = ? AND last_status IS NULL', [id]);
      return;
    }
    counts.checked += 1;
    const after = snapshot(ticket);
    if (!after) return;
    const times = journeyTimes(ticket, await stopsOf(ticket.trainNumber).catch(() => []));
    if (times) await run('UPDATE pnr_alerts SET stop_at = ?, ends_at = ? WHERE ticket = ?', [times.stopAt, times.endsAt, id]);
    for (const [row, details] of opened) await tell(row, details, ticket, after, counts);
  }

  // One timed run: delete finished journeys, then check the PNRs that have waited longest.
  async function checkAll({ budgetMs = 200 * 1000 } = {}) {
    const started = now();
    const counts = { deleted: 0, checked: 0, sent: 0, gone: 0, failed: 0, unread: 0, left: 0 };
    counts.deleted = Number((await deleteFinished()).rowsAffected) || 0;
    const due = (await run('SELECT ticket, MIN(checked_at) AS oldest FROM pnr_alerts WHERE stop_at > ? GROUP BY ticket HAVING oldest <= ? ORDER BY oldest',
      [started, started - RECHECK_AFTER])).rows.map(row => row.ticket);
    const worker = async () => {
      while (due.length && now() - started < budgetMs) {
        try { await checkOne(due.shift(), counts); } catch (error) {
          counts.failed += 1;
          console.error('PNR alert check failed:', error.message);
        }
      }
    };
    await Promise.all(Array.from({ length: LOOKUPS_AT_ONCE }, worker));
    counts.left = due.length;
    counts.deleted += Number((await deleteFinished()).rowsAffected) || 0;
    return counts;
  }

  return { ready, publicKey: keys && keys.publicKey, watch, unwatch, forgetPhone, checkAll };
}

module.exports = { createAlerts, validSubscription, snapshot, describeChange, journeyTimes };
