// server.js — the backend.
// It receives a PNR from the browser, calls the railway API (keeping your
// API key secret), and sends back clean, simple data.

require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const { getCached, setCached } = require('./turso-cache');
const railEnquiries = require('./rail-enquiries');
// Compact station index from the Datameet Indian Railways dataset (CC0).
const { stationNames, getStationMetadata } = railEnquiries;

const app = express();
// Vercel and most hosts sit behind one proxy; needed for a correct req.ip.
app.set('trust proxy', 1);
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

// Fake data is opt-in (USE_MOCK=true) so a missing env var in production can
// never serve sample PNR data.
const USE_MOCK = String(process.env.USE_MOCK || '').toLowerCase() === 'true';

// Serve the frontend files from public/.
app.get('/', (req, res) => {
  res.redirect('/requisition.html');
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', mock: USE_MOCK });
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

// Shares only reach the service worker when the app is installed and active. If a share
// arrives here instead, send the user to the form with a hint rather than a 404/405.
app.post('/share-target', (req, res) => {
  res.redirect(303, '/requisition.html?share=unavailable');
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/stations', (req, res) => {
  // Runs on the bundled data/stations.json: no external API.
  res.json(railEnquiries.searchStations(String(req.query.q || '')));
});

app.get('/api/trains', async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (query.length < 3) return res.json([]); // NTES requires 3+ characters
  try {
    res.json(await railEnquiries.searchTrains(query));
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
    return res.json(await operation());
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
  return sendRailResult(res, () => railEnquiries.trainsBetween(from, to, String(req.query.date)));
});

app.get('/api/train/:trainNo/schedule', (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  return sendRailResult(res, () => railEnquiries.trainSchedule(trainNo));
});

app.get('/api/train/:trainNo/coach-position', (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  return sendRailResult(res, () => railEnquiries.coachPosition(trainNo));
});

app.get('/api/train/:trainNo/details', (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  return sendRailResult(res, () => railEnquiries.trainDetails(trainNo));
});

app.get('/api/train/:trainNo/live', (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  const mode = String(req.query.mode || 'status');
  if (!['status', 'stations'].includes(mode)) return res.status(400).json({ error: 'Mode must be status or stations.' });
  const date = String(req.query.date || '');
  if (mode === 'status' && !date) return res.status(400).json({ error: 'Journey date is required for running status.' });
  if (mode === 'stations') return sendRailResult(res, () => railEnquiries.liveTrainStations(trainNo));
  return sendRailResult(res, () => railEnquiries.liveTrainStatus({ trainNo, date }));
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
  return sendRailResult(res, () => railEnquiries.stationInfo(code, mode, hours, toStation));
});

// Simple in-memory cache: the same PNR checked again within 10 minutes
// is answered from memory instead of calling the API again.
const cache = new Map();
const CACHE_MS = 10 * 60 * 1000;
const MAX_PNR_CACHE_ENTRIES = 500;

function rememberPnr(pnr, data) {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.time >= CACHE_MS) cache.delete(key);
  }
  cache.delete(pnr);
  while (cache.size >= MAX_PNR_CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(pnr, { data, time: now });
}

// Basic per-IP rate limit for the expensive PNR lookup (cache misses call NTES).
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 20;
const rateBuckets = new Map();

function pnrRateLimit(req, res, next) {
  const now = Date.now();
  if (rateBuckets.size > 5000) {
    for (const [key, bucket] of rateBuckets) {
      if (now - bucket.start >= RATE_WINDOW_MS) rateBuckets.delete(key);
    }
  }
  const key = req.ip || 'unknown';
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start >= RATE_WINDOW_MS) {
    bucket = { start: now, count: 0 };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count > RATE_MAX_REQUESTS) {
    res.setHeader('Retry-After', String(Math.ceil((bucket.start + RATE_WINDOW_MS - now) / 1000)));
    return res.status(429).json({ error: 'Too many PNR lookups. Please wait a minute and try again.' });
  }
  return next();
}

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
app.get('/api/pnr/:pnr', pnrRateLimit, async (req, res) => {
  const { pnr } = req.params;
  if (!/^\d{10}$/.test(pnr)) {
    return res.status(400).json({ error: 'PNR must be exactly 10 digits.' });
  }
  if (req.query.refresh === '1') cache.delete(pnr);

  // 2. Check the cache first
  const hit = cache.get(pnr);
  if (hit && Date.now() - hit.time < CACHE_MS) {
    return res.json({ ...hit.data, cached: true });
  }
  if (hit) cache.delete(pnr);

  if (req.query.refresh !== '1') {
    const tursoHit = await getCached(`pnr:${pnr}`);
    if (tursoHit) {
      rememberPnr(pnr, tursoHit);
      return res.json({ ...tursoHit, cached: true });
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
    rememberPnr(pnr, data);
    await setCached(`pnr:${pnr}`, data, CACHE_MS);
    res.json(data);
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
