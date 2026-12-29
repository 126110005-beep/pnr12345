// server.js — the backend.
// It receives a PNR from the browser, calls the railway API (keeping your
// API key secret), and sends back clean, simple data.

require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const { getCached, setCached, countUse, clearExpired, getClient } = require('./turso-cache');
const { createAlerts, validSubscription } = require('./pnr-alerts');
const pictureMemory = require('./picture-memory');
const railEnquiries = require('./rail-enquiries');
// Compact station index from the Datameet Indian Railways dataset (CC0).
const { stationNames, getStationMetadata } = railEnquiries;

const app = express();
app.disable('x-powered-by');
// Vercel and most hosts sit behind one proxy; needed for a correct req.ip.
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: '500kb' }));

// Which sources the pages may load from. Keep in step with vercel.json, which sets the same
// headers on the files Vercel serves without this server (a test compares the two).
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",  // wasm, blob workers and data: are for reading shared screenshots
  "worker-src 'self' blob:",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(self), microphone=()');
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

// Basic per-IP rate limiting for routes whose cache misses call the slow NTES service.
const RATE_WINDOW_MS = 60 * 1000;

function createRateLimiter({ max, message }) {
  const buckets = new Map();
  return function rateLimit(req, res, next) {
    const now = Date.now();
    if (buckets.size > 5000) {
      for (const [key, bucket] of buckets) {
        if (now - bucket.start >= RATE_WINDOW_MS) buckets.delete(key);
      }
    }
    const key = req.ip || 'unknown';
    let bucket = buckets.get(key);
    if (!bucket || now - bucket.start >= RATE_WINDOW_MS) {
      bucket = { start: now, count: 0 };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.start + RATE_WINDOW_MS - now) / 1000)));
      return res.status(429).json({ error: message });
    }
    return next();
  };
}

const pnrRateLimit = createRateLimiter({ max: 20, message: 'Too many PNR lookups. Please wait a minute and try again.' });
const trainRateLimit = createRateLimiter({ max: 60, message: 'Too many train requests. Please wait a minute and try again.' });

// Fake data is opt-in (USE_MOCK=true) so a missing env var in production can
// never serve sample PNR data.
const USE_MOCK = String(process.env.USE_MOCK || '').toLowerCase() === 'true';

// Serve the frontend files from public/.
app.get('/', (req, res) => {
  res.redirect(301, '/index.html');
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', mock: USE_MOCK });
});

// The template lives outside public/ on purpose: Vercel serves public/ straight from its CDN,
// which would skip this route and leave the version placeholder unfilled.
app.get('/service-worker.js', (req, res, next) => {
  fs.readFile(path.join(__dirname, 'service-worker.template.js'), 'utf8', (error, source) => {
    if (error) return next(error);

    const version = (process.env.VERCEL_GIT_COMMIT_SHA
      || process.env.VERCEL_DEPLOYMENT_ID
      || process.env.VERCEL_URL
      || 'dev').replace(/[^A-Za-z0-9_-]/g, '');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.type('application/javascript').send(source.replace('__APP_VERSION__', version || 'dev'));
  });
});

// Pictures the first reader in the browser cannot read are passed on to an online reader. The
// keys stay on this server, and neither the picture nor its text is logged or stored.
const ocrRateLimit = createRateLimiter({ max: 20, message: 'Too many pictures. Please wait a minute and try again.' });
const PICTURE_DATA = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

// Thrown when a reader's free allowance is used up: expected, and trying again soon cannot help.
class UsedUp extends Error {}

// OCR.space's free plan allows 500 pictures a day and 25,000 a month (checked 29 Dec 2026). The
// days are counted in UTC, as it does not say when its own day starts.
async function countOcrSpace() {
  const daily = Number(process.env.OCR_SPACE_DAILY_PICTURES) || 450;
  const used = await countUse(`ocrspace-${new Date().toISOString().slice(0, 10)}`);
  if (used > daily) throw new UsedUp('OCR.space limit for today is used up');
}

// Azure's free tier allows 5,000 pictures a month. The share for each day becomes available that
// day and what is not used carries over, so a busy week cannot use up the whole month.
function azureShareSoFar(now = new Date()) {
  const monthly = Number(process.env.AZURE_MONTHLY_PICTURES) || 4900;
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return Math.ceil(monthly * now.getUTCDate() / days);
}

// Azure is the most accurate reader: it read every test document at the first try.
async function readWithAzure(image) {
  const used = await countUse(`azure-${new Date().toISOString().slice(0, 7)}`);
  if (used > azureShareSoFar()) throw new UsedUp('Azure share for today is used up');
  const url = `${process.env.AZURE_VISION_ENDPOINT.trim().replace(/\/+$/, '')}/computervision/imageanalysis:analyze?features=read&api-version=2024-02-01`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': process.env.AZURE_VISION_KEY.trim(), 'Content-Type': 'application/octet-stream' },
    body: Buffer.from(image.slice(image.indexOf(',') + 1), 'base64'),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Azure status ${response.status}`);
  const data = await response.json();
  return ((data.readResult && data.readResult.blocks) || []).flatMap(block => block.lines.map(line => line.text)).join('\n');
}

// OCR.space allows five times as many pictures, but misreads a digit now and then and its free
// servers refuse at times.
async function readWithOcrSpace(image) {
  await countOcrSpace();
  const form = new FormData();
  form.set('base64Image', image);
  // Engine 2 answers in about a second and stays on OCR.space's own servers. Engine 3 took up to
  // 20 seconds, failed often and uses outside cloud partners.
  form.set('OCREngine', '2');
  form.set('detectOrientation', 'true');
  form.set('scale', 'true');
  const response = await fetch('https://api.ocr.space/parse/image', {
    method: 'POST', headers: { apikey: process.env.OCR_SPACE_API_KEY.trim() }, body: form, signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  if (!response.ok || data.IsErroredOnProcessing) throw new Error(`OCR.space status ${response.status}`);
  return (data.ParsedResults || []).map(page => page.ParsedText || '').join('\n');
}

app.post('/api/ocr', ocrRateLimit, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  // OCR.space goes first because it allows far more. Its mistakes are caught by the booking check
  // on the phone, which then asks for a second reading: that one is Azure's.
  const readers = [];
  if (process.env.OCR_SPACE_API_KEY) readers.push(readWithOcrSpace);
  if (process.env.AZURE_VISION_KEY && process.env.AZURE_VISION_ENDPOINT) readers.push(readWithAzure);
  if (!readers.length) return res.status(503).json({ error: 'Online reading is not set up.' });
  const { image, second, file, turn } = req.body || {};
  if (typeof image !== 'string' || !PICTURE_DATA.test(image)) {
    return res.status(400).json({ error: 'A JPEG picture is required.' });
  }
  const known = pictureMemory.isFingerprint(file);
  const earlier = known ? await pictureMemory.recall(file) : [];
  // The first request for a picture that was read before is answered from memory.
  if (earlier.length && turn === 0) return res.json({ text: earlier.join('\n'), readings: earlier.length });

  if (second === true) readers.reverse();
  let usedUp = 0;
  for (const read of readers) {
    try {
      const text = await read(image);
      if (known) await pictureMemory.keep(file, [...earlier, text].slice(-3));
      return res.json({ text });
    } catch (error) {
      if (error instanceof UsedUp) {
        usedUp += 1;
        console.log(error.message);
      } else console.error('Online reading failed:', error.message);
    }
  }
  if (usedUp === readers.length) {
    return res.status(429).json({ error: 'Online reading has reached its limit for today.', usedUp: true });
  }
  return res.status(502).json({ error: 'The online reader could not read the picture.' });
});

// Shares only reach the service worker when the app is installed and active. If a share
// arrives here instead, send the user to the form with a hint rather than a 404/405.
app.post('/share-target', (req, res) => {
  res.redirect(303, '/requisition.html?share=unavailable');
});

// The page was renamed from "Live train" to "Track train"; keep saved links and shortcuts working.
app.get('/train-enquiries.html', (req, res) => {
  const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  res.redirect(301, `/track-train.html${query}`);
});

// Express skips dot folders, and Android reads this one to trust the app.
app.use('/.well-known', express.static(path.join(__dirname, 'public', '.well-known')));
app.use(express.static(path.join(__dirname, 'public')));

// Vercel's network may keep a public answer for a while; browsers always ask again.
function sharedCache(res, seconds) {
  res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${seconds}`);
}

app.get('/api/stations', (req, res) => {
  sharedCache(res, 24 * 60 * 60);
  // Runs on the bundled data/stations.json: no external API.
  res.json(railEnquiries.searchStations(String(req.query.q || '')));
});

app.get('/api/station/:code/board', trainRateLimit, (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z]{1,6}$/.test(code)) return res.status(400).json({ error: 'Enter a valid station code.' });
  return sendRailResult(res, () => railEnquiries.stationBoard(code), 60);
});

// Where a station's platforms run, for the live guide on the platform. `prev` and `next` list the
// stations on either side, nearest first; the first one on the map shows which way the line goes.
app.get('/api/station/:code/platforms', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const lists = ['prev', 'next'].map(key => String(req.query[key] || '').toUpperCase());
  if (!/^[A-Z]{1,6}$/.test(code) || !lists.every(list => /^[A-Z,]{0,90}$/.test(list))) {
    return res.status(400).json({ error: 'Enter a valid station code.' });
  }
  sharedCache(res, 24 * 60 * 60);
  return res.json(railEnquiries.platformMap(code, ...lists.map(list => list.split(','))));
});

app.get('/api/trains', trainRateLimit, async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (query.length < 3) return res.json([]); // NTES requires 3+ characters
  if (query.length > MAX_TRAIN_QUERY) return res.status(400).json({ error: 'Train search text is too long.' });
  try {
    const trains = await railEnquiries.searchTrains(query);
    sharedCache(res, 60 * 60);
    res.json(trains);
  } catch (err) {
    console.error('Train autocomplete error:', err.message);
    const status = Number.isInteger(err.statusCode) ? err.statusCode : 502;
    res.status(status).json({ error: err.message || 'Train suggestions could not be loaded. Enter the train manually.' });
  }
});

const MAX_TRAIN_QUERY = 40;

function validTrainNumber(value) {
  return /^\d{4,6}$/.test(String(value || '').trim());
}

// "Not found" and bad input are ordinary answers. Only real failures are logged as errors, so
// they stand out in the hosting logs.
function logFailure(label, error) {
  const log = [400, 404].includes(error.statusCode) ? console.log : console.error;
  log(label, error.message);
}

async function sendRailResult(res, operation, cacheSeconds) {
  try {
    const result = await operation();
    if (cacheSeconds) sharedCache(res, cacheSeconds); // only successful answers are kept
    return res.json(result);
  } catch (error) {
    const status = Number.isInteger(error.statusCode) ? error.statusCode : 502;
    logFailure('Rail enquiry failed:', error);
    return res.status(status).json({ error: error.message || 'Train enquiry failed.' });
  }
}

app.get('/api/train/:trainNo/schedule', trainRateLimit, (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  return sendRailResult(res, () => railEnquiries.trainSchedule(trainNo), 60 * 60);
});

app.get('/api/train/:trainNo/live', trainRateLimit, (req, res) => {
  const trainNo = String(req.params.trainNo || '').trim();
  if (!validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  const mode = String(req.query.mode || 'status');
  if (!['status', 'stations'].includes(mode)) return res.status(400).json({ error: 'Mode must be status or stations.' });
  const date = String(req.query.date || '');
  if (mode === 'stations') return sendRailResult(res, () => railEnquiries.liveTrainStations(trainNo));
  return sendRailResult(res, () => railEnquiries.liveTrainStatus({ trainNo, date }));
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

// First AC is written differently: the details hold only the coach and berth ("H1 , 13"), CNF is
// in another field, and the coach field has the compartment letter ("E"). Other classes give
// "CNF/B1/16/SU" before and after charting. Written that way, every page reads First AC too.
function currentStatusOf(p) {
  const details = String(p.CurrentStatus || p.currentStatusDetails || p.currentStatus || '');
  const berth = /^\s*([A-Z]{1,3}\d{0,2})\s*,\s*(\d{1,3})\s*$/i.exec(details);
  const status = String(p.currentStatus || '').trim().toUpperCase();
  if (!berth || !/^(CNF|RAC)$/.test(status)) return details;
  return [status, berth[1].toUpperCase(), berth[2], String(p.currentBerthCode || '').trim()].filter(Boolean).join('/');
}

// When a passenger is moved to another ticket, the old PNR shows them as RELD and the railway adds
// "Please enquire with new PNR = 1234567890".
function newPnrsIn(messages, pnr) {
  const text = [].concat(messages || []).join(' ');
  return [...new Set([...text.matchAll(/new\s+PNR\D{0,20}(\d{10})(?!\d)/gi)].map(match => match[1]))]
    .filter(other => other !== pnr).slice(0, 3);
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
    newPnrs: newPnrsIn(d.informationMessage, pnr),
    ticketQuota: d.quota || d.Quota || '', // booked in; a berth can come from another quota
    passengers: list.map((p, i) => ({
      number: p.Number || p.PassengerNumber || p.passengerSerialNumber || p.number || i + 1,
      quota: p.PassengerQuota || p.passengerQuota || p.Quota || p.quota || d.quota || d.Quota || '',
      coach: p.CurrentCoachId || p.currentCoachId || '',
      bookingStatus: p.BookingStatus || p.bookingStatusDetails || p.bookingStatus || '',
      currentStatus: currentStatusOf(p),
    })),
  };
}

// ---------- The API route the frontend calls ----------
const inFlightPnr = new Map();

async function fetchPnr(pnr) {
  let data;
  if (USE_MOCK) {
    data = mockPnr(pnr);
  } else {
    // Ask the free NTES service (ntes_service/app.py)
    const raw = await railEnquiries.pnrStatus(pnr);
    data = normalize(pnr, raw);
  }
  rememberPnr(pnr, data);
  // Sample data must never reach the shared database: production may read from the same one.
  if (!USE_MOCK) await setCached(`pnr:${pnr}`, data, CACHE_MS);
  return data;
}

// Ticket details must not be kept by the browser or anything in between, including errors.
function noStore(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

app.get('/api/pnr/:pnr', noStore, pnrRateLimit, async (req, res) => {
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

  if (!USE_MOCK && req.query.refresh !== '1') {
    const tursoHit = await getCached(`pnr:${pnr}`);
    if (tursoHit) {
      rememberPnr(pnr, tursoHit);
      return res.json({ ...tursoHit, cached: true });
    }
  }

  try {
    // Concurrent lookups of the same PNR share one upstream call instead of each hitting NTES.
    let pending = inFlightPnr.get(pnr);
    if (!pending) {
      pending = fetchPnr(pnr).finally(() => inFlightPnr.delete(pnr));
      inFlightPnr.set(pnr, pending);
    }
    const data = await pending;
    res.json(data);
  } catch (err) {
    logFailure('Error:', err);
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

// ---------- Alerts with the app closed ----------
const alerts = createAlerts({
  secret: process.env.ALERTS_SECRET || '',
  database: () => (USE_MOCK ? null : getClient()), // sample data must never reach the shared database
  lookup: async pnr => normalize(pnr, await railEnquiries.pnrStatus(pnr)),
  stopsOf: async trainNo => {
    const { data } = await railEnquiries.trainSchedule(trainNo);
    return (data && data.stations) || [];
  },
});
const alertRateLimit = createRateLimiter({ max: 60, message: 'Too many requests. Please wait a minute and try again.' });

function needAlerts(req, res, next) {
  if (alerts.ready()) return next();
  return res.status(503).json({ error: 'Alerts are not available right now.' });
}

const alertRoute = action => async (req, res) => {
  try {
    res.json(await action(req.body || {}));
  } catch (error) {
    console.error('PNR alerts failed:', error.message);
    res.status(502).json({ error: 'Alerts could not be updated. Please try again.' });
  }
};
const badAlert = res => res.status(400).json({ error: 'Alerts could not be updated. Please try again.' });
const checkEndpoint = (req, res, next) => (typeof (req.body || {}).endpoint === 'string' && req.body.endpoint.length <= 1000 ? next() : badAlert(res));
const checkPnr = (req, res, next) => (/^\d{10}$/.test((req.body || {}).pnr) ? next() : badAlert(res));

app.use('/api/alerts', noStore, alertRateLimit, needAlerts);
app.get('/api/alerts/key', (req, res) => res.json({ key: alerts.publicKey }));
app.post('/api/alerts/watch', checkPnr, (req, res, next) => (validSubscription(req.body.subscription) ? next() : badAlert(res)),
  alertRoute(async ({ subscription, pnr, lang }) => {
    const { endpoint, keys } = subscription;
    const hit = cache.get(pnr);
    const ticket = hit && Date.now() - hit.time < CACHE_MS ? hit.data : await getCached(`pnr:${pnr}`);
    return alerts.watch({ subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }, pnr, lang, ticket });
  }));
app.post('/api/alerts/unwatch', checkEndpoint, checkPnr, alertRoute(async ({ endpoint, pnr }) => {
  await alerts.unwatch(endpoint, pnr);
  return { ok: true };
}));
app.post('/api/alerts/off', checkEndpoint, alertRoute(async ({ endpoint }) => {
  await alerts.forgetPhone(endpoint);
  return { ok: true };
}));

// The timed run, started by api/check-alerts.js. The log has counts only.
async function checkAlerts() {
  if (!alerts.ready()) {
    console.log('PNR alerts are not set up.');
    return null;
  }
  const counts = await alerts.checkAll();
  await clearExpired();
  console.log('PNR alerts:', JSON.stringify(counts));
  return counts;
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
module.exports.checkAlerts = checkAlerts;
module.exports.normalizePnrStatus = normalize;
