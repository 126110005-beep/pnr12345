// server.js — the backend.
// It receives a PNR from the browser, calls the railway API (keeping your
// API key secret), and sends back clean, simple data.

require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const { getCached, setCached } = require('./turso-cache');
const store = require('./turso-store');
const { buildPrediction } = require('./prediction');
const { berthLayout, chartTimeEstimate } = require('./journey-extras');
const railEnquiries = require('./rail-enquiries');
// Compact station index from the Datameet Indian Railways dataset (CC0).
const { stationNames, getStationMetadata } = railEnquiries;

// Web Push (VAPID) for server-side PNR alerts. Keys are taken from the
// environment, or generated once and persisted in Turso so subscriptions
// survive restarts.
const webpush = require('web-push');

let vapidKeys = null;
let vapidReady = null;

async function ensureVapidKeys() {
  if (vapidKeys) return vapidKeys;
  if (vapidReady) return vapidReady;
  vapidReady = (async () => {
    const fromEnv = {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    };
    if (fromEnv.publicKey && fromEnv.privateKey) {
      vapidKeys = { publicKey: fromEnv.publicKey, privateKey: fromEnv.privateKey };
      return vapidKeys;
    }
    // Persist generated keys in Turso so push subscriptions stay valid
    // across restarts and redeploys.
    try {
      const saved = await store.getConfig('vapid');
      if (saved && saved.publicKey && saved.privateKey) {
        vapidKeys = { publicKey: saved.publicKey, privateKey: saved.privateKey };
        return vapidKeys;
      }
      const generated = webpush.generateVAPIDKeys();
      await store.setConfig('vapid', generated);
      vapidKeys = generated;
      console.log('Generated and stored new Web Push VAPID keys.');
      return vapidKeys;
    } catch (error) {
      console.error('Could not initialise VAPID keys:', error.message);
      const generated = webpush.generateVAPIDKeys();
      vapidKeys = generated;
      return vapidKeys;
    }
  })();
  return vapidReady;
}

const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: '500kb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
  next();
});

app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && 'body' in error) {
    return res.status(400).json({ error: 'Request body must be valid JSON.' });
  }
  if (error && error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  return next(error);
});

// While USE_MOCK is true, the app returns fake data without calling NTES.
const USE_MOCK = process.env.USE_MOCK !== 'false';

// Serve the frontend files from public/.
app.get('/', (req, res) => {
  res.redirect('/requisition.html');
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', mock: USE_MOCK });
});

// Diagnostic: verifies the Turso cache credentials with a real round-trip.
app.get('/api/cache-status', async (req, res) => {
  try {
    const databaseUrl = process.env.TURSO_DATABASE_URL;
    const authToken = process.env.TURSO_AUTH_TOKEN;
    if (!databaseUrl || !authToken) {
      return res.json({ turso: 'not-configured' });
    }
    const { createClient } = require('@libsql/client');
    const client = createClient({ url: databaseUrl, authToken });
    await client.execute(
      'CREATE TABLE IF NOT EXISTS cache_healthcheck (id TEXT PRIMARY KEY)'
    );
    const key = `hc-${Date.now()}`;
    await client.execute({
      sql: 'INSERT INTO cache_healthcheck (id) VALUES (?)',
      args: [key],
    });
    const result = await client.execute({
      sql: 'SELECT id FROM cache_healthcheck WHERE id = ?',
      args: [key],
    });
    res.json({
      turso: result.rows.length === 1 ? 'connected' : 'unexpected',
      database: databaseUrl.replace(/^libsql:\/\//, ''),
    });
  } catch (err) {
    res
      .status(502)
      .json({ turso: 'error', error: err.message || 'Turso round-trip failed' });
  }
});

// ---------- Web Push configuration ----------

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), char => char.codePointAt(0));
}

app.get('/api/push/config', async (req, res) => {
  try {
    const keys = await ensureVapidKeys();
    res.json({
      supported: true,
      publicKey: keys.publicKey,
      origin: req.headers.origin || '',
    });
  } catch (err) {
    res.status(500).json({ supported: false, error: err.message || 'Push configuration unavailable.' });
  }
});

app.post('/api/push/subscribe', async (req, res) => {
  const { token, subscription } = req.body || {};
  if (!token || !subscription || !subscription.endpoint) {
    return res.status(400).json({ error: 'A device token and a push subscription are required.' });
  }
  try {
    const entry = await store.savePushSubscription({
      token: String(token),
      endpoint: String(subscription.endpoint),
      p256dh: String(subscription.keys?.p256dh || ''),
      auth: String(subscription.keys?.auth || ''),
    });
    res.json({ ok: true, id: entry.id });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Could not save the push subscription.' });
  }
});

app.delete('/api/push/subscription/:id', async (req, res) => {
  await store.deletePushSubscription(String(req.params.id));
  res.json({ ok: true });
});

// ---------- Saved-PNR watchlist (server-side monitoring) ----------

app.get('/api/pnr/watchlist', async (req, res) => {
  const token = String(req.query.token || '').trim();
  if (!token) return res.status(400).json({ error: 'A device token is required.' });
  res.json({ data: await store.listWatchedPnrs(token) });
});

app.post('/api/pnr/:pnr/watch', async (req, res) => {
  const pnr = String(req.params.pnr || '').trim();
  if (!/^\d{10}$/.test(pnr)) return res.status(400).json({ error: 'PNR must be exactly 10 digits.' });
  const { token, signature = '' } = req.body || {};
  if (!token) return res.status(400).json({ error: 'A device token is required.' });
  await store.watchPnr(String(token), pnr, String(signature));
  res.json({ ok: true, pnr });
});

app.delete('/api/pnr/:pnr/watch', async (req, res) => {
  const pnr = String(req.params.pnr || '').trim();
  const token = String(req.query.token || '').trim();
  if (!/^\d{10}$/.test(pnr)) return res.status(400).json({ error: 'PNR must be exactly 10 digits.' });
  if (!token) return res.status(400).json({ error: 'A device token is required.' });
  await store.unwatchPnr(token, pnr);
  res.json({ ok: true, pnr });
});

// Monitoring run: checks every watched PNR and notifies subscribers whose
// status changed. Called by the Vercel cron job (see vercel.json).
app.post('/api/pnr/check-watched', async (req, res) => {
  try {
    const { sendNotification } = require('web-push');
    const keys = await ensureVapidKeys();
    const watched = await store.listAllWatched();
    let changed = 0;
    let notified = 0;

    for (const entry of watched) {
      try {
        const { pnr } = entry;
        const current = USE_MOCK
          ? mockPnr(pnr)
          : await railEnquiries.pnrStatus(pnr);
        const data = USE_MOCK ? current : normalize(pnr, current);
        const signature = JSON.stringify({
          chartStatus: data.chartStatus || '',
          passengers: (data.passengers || []).map(p => `${p.bookingStatus || ''}|${p.currentStatus || ''}`),
        });

        if (entry.signature && entry.signature !== signature) {
          changed += 1;
          const subscriptions = await store.getPushSubscriptions(entry.token);
          const payload = JSON.stringify({
            title: `PNR ${pnr} status changed`,
            body: (data.passengers || []).map(p => p.currentStatus).filter(Boolean).join(', ')
              || data.chartStatus || 'Status updated',
            url: '/index.html?pnr=' + pnr,
          });
          for (const subscription of subscriptions) {
            try {
              await sendNotification(
                {
                  endpoint: subscription.endpoint,
                  keys: { p256dh: subscription.p256dh, auth: subscription.auth },
                },
                payload,
                {
                  vapidDetails: {
                    topic: req.headers.origin || 'https://pnr12345.vercel.app',
                    publicKey: keys.publicKey,
                    privateKey: keys.privateKey,
                  },
                  TTL: 3600,
                }
              );
              notified += 1;
            } catch (pushError) {
              // Invalid/expired subscription: drop it and continue.
              if (/404|410|Failed to|WebPush/i.test(String(pushError.message || pushError))) {
                await store.deletePushSubscription(subscription.id);
              }
            }
          }
          await store.markWatchedNotified(entry.token, pnr);
        }
        await store.setWatchedSignature(entry.token, pnr, signature);
        await store.recordPnrSnapshot(pnr, data.trainNumber, data);
      } catch (error) {
        console.error('Watchlist check failed for PNR', entry.pnr, ':', error.message);
      }
    }

    res.json({ ok: true, watched: watched.length, changed, notified });
  } catch (err) {
    console.error('Watchlist monitoring run failed:', err.message);
    res.status(500).json({ error: err.message || 'Monitoring run failed.' });
  }
});

// ---------- Favourites ----------

app.get('/api/favorites', async (req, res) => {
  const token = String(req.query.token || '').trim();
  if (!token) return res.status(400).json({ error: 'A device token is required.' });
  res.json({ data: await store.listFavorites(token) });
});

app.post('/api/favorites', async (req, res) => {
  const { token } = req.body || {};
  if (!token) return res.status(400).json({ error: 'A device token is required.' });
  const kind = String(req.body.kind || '');
  if (!['route', 'train'].includes(kind)) {
    return res.status(400).json({ error: 'Kind must be route or train.' });
  }
  const entry = await store.saveFavorite(String(token), {
    kind,
    fromCode: String(req.body.fromCode || '').toUpperCase(),
    toCode: String(req.body.toCode || '').toUpperCase(),
    trainNo: String(req.body.trainNo || ''),
    label: String(req.body.label || ''),
  });
  res.json({ ok: true, favorite: entry });
});

app.delete('/api/favorites/:id', async (req, res) => {
  const token = String(req.query.token || '').trim();
  if (!token) return res.status(400).json({ error: 'A device token is required.' });
  await store.deleteFavorite(token, String(req.params.id));
  res.json({ ok: true });
});

// ---------- Journey progress + delay forecast ----------

app.get('/api/train/:trainNo/progress', async (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  try {
    const liveRaw = USE_MOCK
      ? mockLiveStatus({ trainNo, date: '' })
      : await railEnquiries.liveTrainStatus({ trainNo, date: '' });
    const live = liveRaw.data || liveRaw;
    const stations = Array.isArray(live.STNS) ? live.STNS : [];

    // Record observed delays for the forecast feed.
    for (const stop of stations) {
      const delayArr = Number(String(stop.DARR || '').match(/-?\d+/)?.[0] || 0);
      const delayDep = Number(String(stop.DDEP || '').match(/-?\d+/)?.[0] || 0);
      if (delayArr || delayDep) {
        await store.recordDelay(trainNo, stop.SC, Math.max(delayArr, delayDep));
      }
    }

    // Position of the train along the route: index of the last station it has
    // passed, based on the current station (LSTN) and the schedule.
    const currentIndex = stations.findIndex(stop => stop.SC === live.LSTN);
    const progress = stations.length
      ? {
          currentStation: live.LSTN || '',
          currentIndex: currentIndex < 0 ? 0 : currentIndex,
          totalStations: stations.length,
          percent: Math.round(((currentIndex < 0 ? 0 : currentIndex) / stations.length) * 100),
        }
      : null;

    // Delay forecast: average observed delay for this train, per remaining
    // station, plus a simple arrival forecast at the destination.
    const stats = await store.getTrainDelayStats(trainNo);
    const forecast = stations.map(stop => {
      const stat = stats.find(s => s.stationCode === stop.SC);
      return {
        stationCode: stop.SC,
        stationName: stop.SN || mockStationName(stop.SC),
        std: stop.STD || stop.STA || '',
        eta: stop.ETA || '',
        expectedDelayMin: stat ? Math.round(stat.avgDelayMin) : null,
        samples: stat ? stat.samples : 0,
      };
    });

    const last = forecast[forecast.length - 1] || {};
    res.json({
      data: {
        TrainNo: trainNo,
        SourceName: live.SRCN || live.SRC || '',
        DestinationName: live.DSTNN || live.DSTN || '',
        currentPosition: live.CPOS || '',
        lastUpdated: live.LUPDFULL || '',
        progress,
        stations: forecast,
        forecast: {
          method: 'historical average delay per station (Turso)',
          destinationStation: last.stationCode || '',
          destinationStd: last.std || '',
          expectedDelayMin: last.expectedDelayMin,
          note: 'Forecast is an estimate from recorded delay patterns; verify with live status.',
        },
      },
    });
  } catch (error) {
    console.error('Progress endpoint failed:', error.message);
    const status = Number.isInteger(error.statusCode) ? error.statusCode : 502;
    res.status(status).json({ error: error.message || 'Could not load journey progress.' });
  }
});

// ---------- Exceptions (cancelled / diverted / rescheduled) ----------

app.get('/api/exceptions', async (req, res) => {
  const trainNo = String(req.query.train || '').trim();
  const date = String(req.query.date || '');
  try {
    if (trainNo) {
      if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
      const details = USE_MOCK
        ? mockTrainDetails(trainNo)
        : await railEnquiries.trainDetails(trainNo);
      const instances = USE_MOCK ? details.data.vInstanceList : (details.data?.vInstanceList || []);
      const exceptions = instances
        .map((instance, index) => ({
          startDate: instance.startDate || date || '',
          trainPosition: instance.trainPosition || '',
          status: instance.trainStatus,
          exception: String(instance.excpMsg || '').trim(),
        }))
        .filter(item => item.exception);
      res.json({ data: { TrainNo: trainNo, exceptions } });
      return;
    }

    // No train number: scan the live station board for flagged trains.
    const code = String(req.query.station || '').trim().toUpperCase();
    if (!validStationCode(code)) return res.status(400).json({ error: 'Enter a valid station code.' });
    const hours = Number(req.query.hours || 4);
    const board = USE_MOCK
      ? mockStationBoard(code, hours, '')
      : await railEnquiries.stationInfo(code, 'live', hours, '');
    const trains = USE_MOCK ? board.data.TrainsAtStation : (board.data?.TrainsAtStation || []);
    const exceptions = trains
      .map(train => ({
        TrainNumber: train.TrainNumber,
        SourceName: train.SourceName,
        DestinationName: train.DestinationName,
        StartDate: train.StartDate,
        STA: train.STA,
        ETA: train.ETA,
        STD: train.STD,
        ETD: train.ETD,
        Platform: train.Platform,
        cancelled: Number(train.Cancel) === 1,
        diverted: Number(train.Diverted) === 1,
        sourceChanged: Number(train.SrcChange) === 1,
        destinationChanged: Number(train.DstnChange) === 1,
        note: [
          Number(train.Cancel) === 1 ? 'Cancelled' : '',
          Number(train.Diverted) === 1 ? 'Diverted' : '',
          Number(train.SrcChange) === 1 ? 'Source changed' : '',
          Number(train.DstnChange) === 1 ? 'Destination changed' : '',
        ].filter(Boolean).join('; '),
      }))
      .filter(train => train.cancelled || train.diverted || train.sourceChanged || train.destinationChanged);
    res.json({ data: { Station: code, hours, exceptions } });
  } catch (error) {
    console.error('Exceptions endpoint failed:', error.message);
    const status = Number.isInteger(error.statusCode) ? error.statusCode : 502;
    res.status(status).json({ error: error.message || 'Could not load exceptions.' });
  }
});

// ---------- Berth layout ----------

app.get('/api/berth-layout/:travelClass', (req, res) => {
  const travelClass = String(req.params.travelClass || '');
  if (!/^[A-Za-z0-9]{1,3}$/.test(travelClass)) {
    return res.status(400).json({ error: 'Enter a valid travel class.' });
  }
  res.json(berthLayout(travelClass));
});

app.get('/service-worker.js', (req, res, next) => {
  fs.readFile(path.join(__dirname, 'public', 'service-worker.js'), 'utf8', (error, source) => {
    if (error) return next(error);

    const version = (process.env.VERCEL_GIT_COMMIT_SHA
      || process.env.VERCEL_DEPLOYMENT_ID
      || process.env.VERCEL_URL
      || 'dev').replace(/[^A-Za-z0-9_-]/g, '');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.type('application/javascript').send(source.replace('__APP_VERSION__', version || 'dev'));
  });
});

app.get('/.well-known/assetlinks.json', (req, res) => {
  const packageName = process.env.ANDROID_PACKAGE_NAME || '';
  const fingerprints = (process.env.ANDROID_SHA256_CERT_FINGERPRINTS || '')
    .split(',')
    .map(value => value.trim().toUpperCase())
    .filter(Boolean);
  const validPackageName = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName);
  const validFingerprints = fingerprints.length > 0 &&
    fingerprints.every(value => /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(value));

  if (!validPackageName || !validFingerprints) {
    return res.status(503).json({ error: 'Android app-link verification is not configured.' });
  }

  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: packageName,
      sha256_cert_fingerprints: fingerprints,
    },
  }]);
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/stations', (req, res) => {
  // Runs on the bundled data/stations.json: no external API.
  res.setHeader('X-Fetched-At', new Date().toISOString());
  res.json(railEnquiries.searchStations(String(req.query.q || '')));
});

app.get('/api/trains', async (req, res) => {
  const query = String(req.query.q || '').trim();
  res.setHeader('X-Fetched-At', new Date().toISOString());
  if (query.length < 2) return res.json([]);
  try {
    res.json(USE_MOCK ? mockSearchTrains(query) : await railEnquiries.searchTrains(query));
  } catch (err) {
    console.error('Train autocomplete error:', err.message);
    const status = Number.isInteger(err.statusCode) ? err.statusCode : 502;
    res.status(status).json({ error: err.message || 'Train suggestions could not be loaded. Enter the train manually.' });
  }
});

function validStationCode(value) {
  return /^[A-Z0-9]{1,6}$/.test(String(value || '').trim().toUpperCase());
}

function validTrainNumber(value) {
  return /^\d{4,6}$/.test(String(value || '').trim());
}

async function sendRailResult(res, operation) {
  try {
    const result = await operation();
    return res.json({ ...result, fetchedAt: new Date().toISOString() });
  } catch (error) {
    const status = Number.isInteger(error.statusCode) ? error.statusCode : 502;
    console.error('Rail enquiry failed:', error.message);
    return res.status(status).json({ error: error.message || 'Train enquiry failed.' });
  }
}

app.get('/api/trains-between', (req, res) => {
  const from = String(req.query.from || '').trim().toUpperCase();
  const to = String(req.query.to || '').trim().toUpperCase();
  if (!validStationCode(from) || !validStationCode(to) || from === to) {
    return res.status(400).json({ error: 'Enter two different valid station codes.' });
  }
  if (!req.query.date) return res.status(400).json({ error: 'Journey date is required.' });
  return sendRailResult(res, () => (USE_MOCK
    ? mockTrainsBetween(from, to)
    : railEnquiries.trainsBetween(from, to, String(req.query.date))));
});

app.get('/api/train/:trainNo/schedule', (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  return sendRailResult(res, () => (USE_MOCK ? mockSchedule(trainNo) : railEnquiries.trainSchedule(trainNo)));
});

app.get('/api/train/:trainNo/coach-position', (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  return sendRailResult(res, () => (USE_MOCK ? mockCoachPosition(trainNo) : railEnquiries.coachPosition(trainNo)));
});

app.get('/api/train/:trainNo/details', (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  return sendRailResult(res, () => (USE_MOCK ? mockTrainDetails(trainNo) : railEnquiries.trainDetails(trainNo)));
});

app.get('/api/train/:trainNo/live', (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  const mode = String(req.query.mode || 'status');
  if (!['status', 'stations'].includes(mode)) return res.status(400).json({ error: 'Mode must be status or stations.' });
  const date = String(req.query.date || '');
  if (mode === 'status' && !date) return res.status(400).json({ error: 'Journey date is required for running status.' });
  if (mode === 'stations') {
    return sendRailResult(res, () => (USE_MOCK ? mockLiveStations(trainNo) : railEnquiries.liveTrainStations(trainNo)));
  }
  return sendRailResult(res, () => (USE_MOCK
    ? mockLiveStatus({ trainNo, date })
    : railEnquiries.liveTrainStatus({ trainNo, date })));
});

app.get('/api/station/:code', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const mode = String(req.query.mode || 'details');
  const hours = Number(req.query.hours || 4);
  const toStation = String(req.query.to || '').trim().toUpperCase();
  if (!validStationCode(code)) return res.status(400).json({ error: 'Enter a valid station code.' });
  if (!['details', 'live'].includes(mode)) {
    return res.status(400).json({ error: 'Station mode must be details or live.' });
  }
  if (mode === 'live' && (![2, 4, 8].includes(hours))) {
    return res.status(400).json({ error: 'Live station hours must be 2, 4 or 8.' });
  }
  if (toStation && (!validStationCode(toStation) || toStation === code)) {
    return res.status(400).json({ error: 'Enter a valid destination station different from the selected station.' });
  }
  return sendRailResult(res, () => (USE_MOCK
    ? (mode === 'live' ? mockStationBoard(code, hours, toStation) : railEnquiries.stationInfo(code, mode, hours, toStation))
    : railEnquiries.stationInfo(code, mode, hours, toStation)));
});

// Simple in-memory cache: the same PNR checked again within 10 minutes
// is answered from memory instead of calling the API again.
const cache = new Map();
const CACHE_MS = 10 * 60 * 1000;

// ---------- Fake data for development ----------
function mockPnr(pnr) {
  return {
    mock: true, // lets the pages say "sample data" when mock mode is on
    pnr,
    trainNumber: '12046',
    trainName: 'CDG NDLS SHATABDI',
    from: 'CDG',
    to: 'NDLS',
    boarding: 'CDG',
    fromName: 'CHANDIGARH',
    toName: 'NEW DELHI',
    boardingName: 'CHANDIGARH',
    fromStationDetails: getStationMetadata('CDG'),
    toStationDetails: getStationMetadata('NDLS'),
    boardingStationDetails: getStationMetadata('CDG'),
    journeyDate: '05-12-2026',
    originatingDate: '05-12-2026',
    boardingDate: '05-12-2026',
    originatingTime: '06:15',
    boardingTime: '06:15',
    travelClass: 'CC',
    chartStatus: 'Chart Not Prepared',
    passengers: [
      { number: 1, bookingStatus: 'WL/12', currentStatus: 'CNF/C3/41' },
      { number: 2, bookingStatus: 'WL/13', currentStatus: 'RAC/2' },
      { number: 3, bookingStatus: 'WL/14', currentStatus: 'WL/4' },
    ],
  };
}

// ---------- Fake data for the other endpoints (mock mode) ----------
// The frontend renderers look up fixed field names, so the mock payloads below
// use the same keys the real NTES answers (or the normalizer) would produce.
const MOCK_TRAINS = [
  { number: '12046', name: 'CDG NDLS SHATABDI', from: 'CDG', to: 'NDLS', src: 'CHANDIGARH', dst: 'NEW DELHI' },
  { number: '12933', name: 'MUMBAI RAJ DURGHONI', from: 'BDTS', to: 'DBD', src: 'MUMBAI BANDRA TERMINUS', dst: 'DURG' },
  { number: '12951', name: 'MUMBAI AGARTALA EXP', from: 'CSMT', to: 'AGC', src: 'MUMBAI CSMT', dst: 'AGARTALA' },
  { number: '12967', name: 'MADGAON JAISALMER EXP', from: 'MAJN', to: 'JSME', src: 'MADGAON', dst: 'JAISALMER' },
  { number: '19031', name: 'MANDURA BARHANI EXP', from: 'PUNE', to: 'BNI', src: 'PUNE JN', dst: 'BARHANI JN' },
  { number: '22105', name: 'PUNE SANGHLI INTERCITY', from: 'PUNE', to: 'SN', src: 'PUNE JN', dst: 'SANGHLI' },
];

function mockSearchTrains(query) {
  const q = query.trim().toUpperCase();
  return MOCK_TRAINS
    .filter(train => train.number.includes(q) || train.name.toUpperCase().includes(q))
    .slice(0, 10)
    .map(({ number, name }) => ({ number, name }));
}

function mockTrainsBetween(from, to) {
  return {
    data: [12933, 12951, 12967].map((number, index) => ({
      TrainNumber: String(number),
      FromStationName: from,
      DepTimeFrom: `${6 + index}:15`,
      ToStationName: to,
      ArrTimeTo: `${14 + index}:45`,
      TravelTime: `${8 + index * 2}h 30m`,
      DayOfRun: 'Daily',
      TrainTypeDesc: 'Superfast',
      ClassOfTravel: '2A,3A,SL,CC',
    })),
  };
}

function mockStationName(code) {
  const name = stationNames[String(code || '').trim().toUpperCase()];
  return name || String(code || '').toUpperCase();
}

function mockSchedule(trainNo) {
  const train = MOCK_TRAINS.find(item => item.number === trainNo) || MOCK_TRAINS[0];
  const codes = ['CDG', 'NNB', 'DEP', 'DDN', 'NDLS'];
  return {
    data: {
      TrainNo: trainNo,
      TrainName: train.name,
      SourceName: train.src,
      DestinationName: train.dst,
      DaysOfRun: 'Daily',
      TravelTime: '3h 45m',
      TrainTypeDesc: 'Shatabdi',
      ClassOfTravel: 'CC,EC,2S',
      ValidFrom: '01-01-2026',
      stations: codes.map((code, index) => ({
        StationCode: code,
        SC: code,
        StationName: mockStationName(code),
        SN: mockStationName(code),
        STA: `${String(6 + index).padStart(2, '0')}:15`,
        STD: index === 0 ? `${String(6).padStart(2, '0')}:15` : `${String(6 + index).padStart(2, '0')}:15`,
        Distance: String(index * 62),
        Day: 1,
        Halt: index === 0 ? '0' : '2m',
      })),
    },
  };
}

function mockCoachPosition(trainNo) {
  const train = MOCK_TRAINS.find(item => item.number === trainNo) || MOCK_TRAINS[0];
  return {
    data: {
      TrainNo: trainNo,
      TrainName: train.name,
      CoachPosition: 'E1-GN-S1-S2-S3-B1-A1-A2-C1-S4-S5-S6-GN',
      CoachClass: 'ENG-GEN-SL-SL-SL-2A-2A-2A-CC-SL-SL-SL-GEN',
    },
  };
}

function mockTrainDetails(trainNo) {
  const train = MOCK_TRAINS.find(item => item.number === trainNo) || MOCK_TRAINS[0];
  return {
    data: {
      TrainNo: trainNo,
      SrcName: train.src,
      DstnName: train.dst,
      vInstanceList: [
        {
          startDate: '05-12-2026',
          trainPosition: `Between ${mockStationName('NNB')} and ${mockStationName('DEP')}`,
          excpMsg: '',
          trainStatus: 1,
        },
      ],
    },
  };
}

function mockLiveStatus({ trainNo, date }) {
  const train = MOCK_TRAINS.find(item => item.number === trainNo) || MOCK_TRAINS[0];
  const codes = ['CDG', 'NNB', 'DEP', 'DDN', 'NDLS'];
  return {
    data: {
    SRCN: train.src,
    SRC: train.from,
    DSTNN: train.dst,
    DSTN: train.to,
    CPOS: `Between ${mockStationName('DEP')} and ${mockStationName('DDN')}`,
    LUPDFULL: `${date || 'today'} 10:30 AM`,
    TTLDIST: '186',
    LSTN: 'DEP',
    STNS: codes.map((code, index) => ({
      SC: code,
      SN: mockStationName(code),
      STA: `${String(6 + index).padStart(2, '0')}:15`,
      STD: `${String(6 + index).padStart(2, '0')}:15`,
      ETA: index <= 2 ? `${String(6 + index).padStart(2, '0')}:15` : `${String(7 + index).padStart(2, '0')}:10`,
      ETD: `${String(6 + index).padStart(2, '0')}:15`,
      DARR: index <= 2 ? '' : 'On time',
      DDEP: index <= 2 ? '' : '5 min late',
      DIST: String(index * 62),
      PF: index === 2 ? '3' : '',
    })),
    },
  };
}

function mockLiveStations(trainNo) {
  const train = MOCK_TRAINS.find(item => item.number === trainNo) || MOCK_TRAINS[0];
  return {
    data: {
      TrainNo: trainNo,
      TrainName: train.name,
      SourceName: train.src,
      DestinationName: train.dst,
      stations: ['CDG', 'NNB', 'DEP', 'DDN', 'NDLS'].map((code, index) => ({
        SC: code,
        SN: mockStationName(code),
        STA: `${String(6 + index).padStart(2, '0')}:15`,
        STD: `${String(6 + index).padStart(2, '0')}:15`,
        Distance: String(index * 62),
        Day: 1,
      })),
    },
  };
}

function mockStationBoard(code, hours, toStation) {
  const destination = toStation || 'NDLS';
  return {
    data: {
      Station: code,
      StationName: mockStationName(code),
    NextHr: String(hours),
    ToStation: destination,
    ToStationName: mockStationName(destination),
    AlertMsg: '',
    TotalTrains: 3,
    TrainsAtStation: [12046, 12933, 12951].map((number, index) => ({
      TrainNumber: String(number),
      SourceName: mockStationName(index === 0 ? 'BDTS' : 'CSMT'),
      DestinationName: mockStationName(destination),
      StartDate: `2026-12-27`,
      STA: `${String(10 + index * 2).padStart(2, '0')}:20`,
      ETA: `${String(10 + index * 2).padStart(2, '0')}:20`,
      STD: `${String(10 + index * 2).padStart(2, '0')}:30`,
      ETD: `${String(10 + index * 2).padStart(2, '0')}:32`,
      DelayArr: '0',
      DelayDep: '2',
      Platform: String(index + 1),
      Cancel: 0,
      Diverted: 0,
      SrcChange: 0,
      DstnChange: 0,
    })),
    },
  };
}

// NTES returns dates like "Nov 27, 2026 8:45:00 PM"; the pages expect DD-MM-YYYY.
function formatJourneyDate(value) {
  const text = String(value || '').trim();
  if (!text || /^\d{1,2}-\d{1,2}-\d{4}$/.test(text)) return text;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${parsed.getFullYear()}`;
}

function formatJourneyTime(value) {
  const text = String(value || '').trim();
  const match = /(?:^|[T\s])(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/i.exec(text);
  if (!match) return '';

  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = (match[3] || '').toUpperCase();
  if (minute > 59 || (meridiem ? hour < 1 || hour > 12 : hour > 23)) return '';
  if (meridiem === 'PM' && hour < 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// ---------- Convert the API's answer into OUR format ----------
// Every API names its fields differently. When you switch to the real API,
// look at the response printed in your terminal and fix the field names here.
function normalize(pnr, raw) {
  const d = raw.data || raw;

  let chartStatus = 'Unknown';
  if (typeof d.ChartPrepared === 'boolean') {
    chartStatus = d.ChartPrepared ? 'Chart Prepared' : 'Chart Not Prepared';
  } else if (typeof d.chartPrepared === 'boolean') {
    chartStatus = d.chartPrepared ? 'Chart Prepared' : 'Chart Not Prepared';
  } else if (d.chartStatus) {
    chartStatus = d.chartStatus;
  }

  const passengerSource = d.PassengerStatus || d.passengerStatus || d.passengerList || d.passengers || [];
  const list = Array.isArray(passengerSource) ? passengerSource : [];
  const from = d.From || d.SourceStation || d.sourceStation || d.fromStation || '';
  const to = d.To || d.DestinationStation || d.destinationStation || d.toStation || '';
  const boarding = d.BoardingPoint || d.boardingPoint || d.boardingStation || '';
  const fullStationName = value => {
    const code = String(value || '').trim().toUpperCase();
    return stationNames[code] || '';
  };
  const fullTrainName = String(d.TrainName || d.trainName || '').replace(/\b(EXP|SF|SPL|PASS)\b\.?/gi, word => ({
    EXP: 'EXPRESS', SF: 'SUPERFAST', SPL: 'SPECIAL', PASS: 'PASSENGER',
  })[word.replace(/\./g, '').toUpperCase()] || word);

  const journeyDateSource = d.Doj || d.DOJ || d.dateOfJourney || d.journeyDate || '';
  const originatingDateSource = d.TrainStartDate || d.trainStartDate || d.OriginatingDate || d.originatingDate
    || d.OriginDate || d.originDate || d.DateOfOrigin || d.dateOfOrigin || '';
  const boardingDateSource = d.BoardingDate || d.boardingDate || d.BoardingDoj || d.boardingDoj
    || d.BoardingDateOfJourney || d.boardingDateOfJourney || '';
  const journeyDate = formatJourneyDate(journeyDateSource);
  const originatingDate = formatJourneyDate(originatingDateSource);
  const boardingDate = formatJourneyDate(boardingDateSource);
  const originatingTime = formatJourneyTime(
    d.TrainStartTime || d.trainStartTime || d.OriginatingTime || d.originatingTime || originatingDateSource
  );
  const boardingTime = formatJourneyTime(
    d.BoardingTime || d.boardingTime || d.BoardingPointTime || d.boardingPointTime
  ) || formatJourneyTime(boardingDateSource) || formatJourneyTime(journeyDateSource);

  return {
    pnr,
    trainNumber: d.TrainNo || d.trainNo || d.trainNumber || d.TrainNumber || '',
    trainName: fullTrainName,
    from,
    to,
    boarding,
    fromName: d.FromName || d.SourceStationName || d.sourceStationName || d.FromStationName || fullStationName(from),
    toName: d.ToName || d.DestinationStationName || d.destinationStationName || d.ToStationName || fullStationName(to),
    boardingName: d.BoardingPointName || d.BoardingStationName || d.boardingPointName || d.boardingStationName || fullStationName(boarding),
    fromStationDetails: getStationMetadata(from),
    toStationDetails: getStationMetadata(to),
    boardingStationDetails: getStationMetadata(boarding || from),
    journeyDate,
    originatingDate,
    boardingDate,
    originatingTime,
    boardingTime,
    travelClass: d.Class || d.class || d.journeyClass || d.travelClass || '',
    chartStatus,
    passengers: list.map((p, i) => ({
      number: p.Number || p.PassengerNumber || p.passengerSerialNumber || p.number || i + 1,
      quota: p.PassengerQuota || p.passengerQuota || p.Quota || p.quota || '',
      bookingStatus: p.BookingStatus || p.bookingStatusDetails || p.bookingStatus || '',
      currentStatus: p.CurrentStatus || p.currentStatusDetails || p.currentStatus || '',
    })),
  };
}

// ---------- The API route the frontend calls ----------
app.get('/api/pnr/:pnr', async (req, res) => {
  const { pnr } = req.params;
  if (!/^\d{10}$/.test(pnr)) {
    return res.status(400).json({ error: 'PNR must be exactly 10 digits.' });
  }
  if (req.query.refresh === '1') cache.delete(pnr);

  // 2. Check the cache first
  const hit = cache.get(pnr);
  if (hit && Date.now() - hit.time < CACHE_MS) {
    return res.json(await enrichPnr(pnr, hit.data, true));
  }
  if (hit) cache.delete(pnr);

  if (req.query.refresh !== '1') {
    const tursoHit = await getCached(`pnr:${pnr}`);
    if (tursoHit) {
      cache.set(pnr, { data: tursoHit, time: Date.now() });
      return res.json(await enrichPnr(pnr, tursoHit, true));
    }
  }

  try {
    let data;

    if (USE_MOCK) {
      data = mockPnr(pnr);
    } else {
      // 3. Ask the free NTES service (ntes_service/app.py)
      const raw = await railEnquiries.pnrStatus(pnr);
      data = normalize(pnr, raw);
    }

    // 4. Save to cache and send to the browser
    cache.set(pnr, { data, time: Date.now() });
    await setCached(`pnr:${pnr}`, data, CACHE_MS);
    await store.recordPnrSnapshot(pnr, data.trainNumber, data);
    res.json(await enrichPnr(pnr, data, false));
  } catch (err) {
    console.error('Error:', err.message);
    if (err.statusCode === 404) {
      return res.status(404).json({ error: err.message });
    }
    if ([503, 504].includes(err.statusCode)) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    res
      .status(502)
      .json({ error: 'Could not fetch PNR status right now. Please try again later.' });
  }
});

// Attaches the free extras to a PNR result: waitlist prediction, chart-time
// estimate, berth layout, and data-freshness metadata.
async function enrichPnr(pnr, data, cached) {
  const snapshots = await store.getPnrSnapshots(pnr, 50);
  const prediction = buildPrediction(data, snapshots).prediction;
  const chart = chartTimeEstimate(data.journeyDate, data.boardingTime, data.chartStatus);
  const berth = berthLayout(data.travelClass);
  return {
    ...data,
    cached: Boolean(cached),
    fetchedAt: new Date().toISOString(),
    prediction,
    chartEstimate: chart,
    berth,
  };
}

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

let activePort = Number(PORT) || 3000;

function startServer() {
  const server = app.listen(activePort);

  server.once('listening', () => {
    console.log(`PNR app running at http://localhost:${activePort}  (mock mode: ${USE_MOCK})`);
  });

  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`Port ${activePort} is already in use. Trying port ${activePort + 1}...`);
      activePort += 1;
      startServer();
      return;
    }
    throw err;
  });
}

if (require.main === module) {
  startServer();
}

module.exports = app;
module.exports.startServer = startServer;
module.exports.normalizePnrStatus = normalize;
