// server.js — the backend.
// It receives a PNR from the browser, calls the railway API (keeping your
// API key secret), and sends back clean, simple data.

require('dotenv').config();
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { getCached, setCached } = require('./turso-cache');
const requisitions = require('./requisition-store');
const railEnquiries = require('./rail-enquiries');
// Compact station index from the Datameet Indian Railways dataset (CC0).
const stationNames = require('./data/stations.json');

const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: '500kb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
  if (req.path.startsWith('/api/requisitions')) {
    res.setHeader('Cache-Control', 'no-store');
  }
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

app.use(express.static(path.join(__dirname, 'public')));

function officerAuthorized(req) {
  const configuredPin = process.env.OFFICER_PIN;
  if (!configuredPin) return false;
  const supplied = req.get('x-officer-pin') || String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const suppliedBuffer = Buffer.from(supplied);
  const configuredBuffer = Buffer.from(configuredPin);
  if (suppliedBuffer.length !== configuredBuffer.length) return false;
  return crypto.timingSafeEqual(suppliedBuffer, configuredBuffer);
}

app.post('/api/requisitions', async (req, res) => {
  try {
    req.body = req.body && typeof req.body === 'object' ? req.body : {};
    const required = ['pnr', 'requestOf', 'train', 'date', 'berths', 'cls', 'from', 'to', 'passenger', 'mobile'];
    const missing = required.filter(key => !String(req.body[key] ?? '').trim());
    if (missing.length) return res.status(400).json({ error: 'Complete all required requisition fields before submitting.' });
    if (!/^\d{10}$/.test(String(req.body.pnr))) return res.status(400).json({ error: 'PNR must be exactly 10 digits.' });
    if (!/^[6-9]\d{9}$/.test(String(req.body.mobile))) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    const trainNumber = String(req.body.train).trim().split(/\s+-\s*/)[0];
    if (!/^\d{4,6}$/.test(trainNumber)) {
      return res.status(400).json({ error: 'Enter a valid train number.' });
    }
    const berths = Number(req.body.berths);
    if (!Number.isInteger(berths) || berths < 1 || berths > 99) {
      return res.status(400).json({ error: 'Berths must be a whole number from 1 to 99.' });
    }
    if (!validRequisitionDate(String(req.body.date))) {
      return res.status(400).json({ error: 'Enter a valid journey date as DD-MM-YYYY.' });
    }
    if (!validStationCode(String(req.body.from).split(/\s+-\s*/)[0])) {
      return res.status(400).json({ error: 'Enter a valid source station code.' });
    }
    if (!validStationCode(String(req.body.to).split(/\s+-\s*/)[0])) {
      return res.status(400).json({ error: 'Enter a valid destination station code.' });
    }
    if (!['1A', '2A', '3A', '3E', 'SL', 'CC', 'EC', '2S'].includes(String(req.body.cls).trim().toUpperCase())) {
      return res.status(400).json({ error: 'Select a supported travel class.' });
    }

    const reference = await requisitions.create(req.body);
    res.status(201).json({
      reference,
      status: 'Submitted',
      message: 'Requisition submitted to the officer inbox.',
    });
  } catch (error) {
    console.error('Requisition submission failed:', error.message);
    res.status(503).json({ error: 'The requisition could not be submitted right now.' });
  }
});

app.get('/api/requisitions', async (req, res) => {
  if (!officerAuthorized(req)) return res.status(401).json({ error: 'Officer authorization required.' });
  try {
    const list = await requisitions.list({
      status: String(req.query.status || ''),
      query: String(req.query.q || ''),
    });
    res.json(list);
  } catch (error) {
    console.error('Officer requisition list failed:', error.message);
    res.status(503).json({ error: 'The officer inbox could not be loaded.' });
  }
});

app.patch('/api/requisitions/:reference', async (req, res) => {
  if (!officerAuthorized(req)) return res.status(401).json({ error: 'Officer authorization required.' });
  const allowed = ['Submitted', 'Received', 'Pending', 'Approved', 'Declined'];
  req.body = req.body && typeof req.body === 'object' ? req.body : {};
  const status = String(req.body.status || '');
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid requisition status.' });
  try {
    const updated = await requisitions.updateStatus(req.params.reference, status, String(req.body.note || '').trim());
    if (!updated) return res.status(404).json({ error: 'Requisition not found.' });
    res.json(updated);
  } catch (error) {
    console.error('Officer requisition update failed:', error.message);
    res.status(503).json({ error: 'The requisition could not be updated.' });
  }
});

app.delete('/api/requisitions/:reference', async (req, res) => {
  if (!officerAuthorized(req)) return res.status(401).json({ error: 'Officer authorization required.' });
  try {
    const removed = await requisitions.remove(req.params.reference);
    if (!removed) return res.status(404).json({ error: 'Requisition not found.' });
    res.json({ removed: true });
  } catch (error) {
    console.error('Officer requisition delete failed:', error.message);
    res.status(503).json({ error: 'The requisition could not be deleted.' });
  }
});

app.get('/api/stations', (req, res) => {
  // Runs on the bundled data/stations.json: no external API.
  res.json(railEnquiries.searchStations(String(req.query.q || '')));
});

app.get('/api/trains', async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (query.length < 2) return res.json([]);
  try {
    res.json(await railEnquiries.searchTrains(query));
  } catch (err) {
    console.error('Train autocomplete error:', err.message);
    const status = Number.isInteger(err.statusCode) ? err.statusCode : 502;
    res.status(status).json({ error: err.message || 'Train suggestions could not be loaded. Enter the train manually.' });
  }
});

function validStationCode(value) {
  return /^[A-Z0-9]{2,6}$/.test(String(value || '').trim().toUpperCase());
}

function validRequisitionDate(value) {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(value || '').trim());
  if (!match) return false;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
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
  const from = String(req.query.from || '').trim().toUpperCase();
  if (from && !validStationCode(from)) return res.status(400).json({ error: 'Enter a valid station code.' });
  const date = String(req.query.date || '');
  if (mode === 'status' && !date) return res.status(400).json({ error: 'Journey date is required for running status.' });
  if (mode === 'stations') return sendRailResult(res, () => railEnquiries.liveTrainStations(trainNo));
  return sendRailResult(res, () => railEnquiries.liveTrainStatus({ trainNo, from, date }));
});

app.get('/api/station/:code', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  const mode = String(req.query.mode || 'details');
  const distance = Number(req.query.km || 50);
  const hours = Number(req.query.hours || 4);
  const toStation = String(req.query.to || '').trim().toUpperCase();
  if (!validStationCode(code)) return res.status(400).json({ error: 'Enter a valid station code.' });
  if (!['details', 'live', 'nearby', 'trains'].includes(mode)) {
    return res.status(400).json({ error: 'Station mode must be details, live, nearby or trains.' });
  }
  if (mode === 'nearby' && (!Number.isInteger(distance) || distance < 1 || distance > 200)) {
    return res.status(400).json({ error: 'Nearby station radius must be from 1 to 200 km.' });
  }
  if (mode === 'live' && (![2, 4, 8].includes(hours))) {
    return res.status(400).json({ error: 'Live station hours must be 2, 4 or 8.' });
  }
  if (toStation && (!validStationCode(toStation) || toStation === code)) {
    return res.status(400).json({ error: 'Enter a valid destination station different from the selected station.' });
  }
  return sendRailResult(res, () => railEnquiries.stationInfo(code, mode, distance, hours, toStation));
});

app.get('/api/fare', (req, res) => {
  const from = String(req.query.from || '').trim().toUpperCase();
  const to = String(req.query.to || '').trim().toUpperCase();
  const trainNo = String(req.query.trainNo || '').trim();
  const travelClass = String(req.query.class || '').trim().toUpperCase();
  const quota = String(req.query.quota || '').trim().toUpperCase();
  const date = String(req.query.date || '');
  if (!validStationCode(from) || !validStationCode(to) || from === to) {
    return res.status(400).json({ error: 'Enter two different valid station codes.' });
  }
  if (trainNo && !validTrainNumber(trainNo)) return res.status(400).json({ error: 'Enter a valid train number.' });
  if (travelClass && !['1A', '2A', '3A', '3E', 'SL', 'CC', 'EC', '2S'].includes(travelClass)) {
    return res.status(400).json({ error: 'Select a supported travel class.' });
  }
  if (quota && !['GN', 'TQ', 'PT', 'LD', 'SS', 'DF', 'HP', 'PH'].includes(quota)) {
    return res.status(400).json({ error: 'Select a supported quota code.' });
  }
  return sendRailResult(res, () => railEnquiries.fare({ from, to, trainNo, travelClass, quota, date }));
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
    journeyDate: '05-12-2026',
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

  const list = d.PassengerStatus || d.passengerStatus || d.passengerList || d.passengers || [];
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
    journeyDate: formatJourneyDate(d.Doj || d.DOJ || d.dateOfJourney || d.journeyDate || ''),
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
    return res.json({ ...hit.data, cached: true });
  }
  if (hit) cache.delete(pnr);

  if (req.query.refresh !== '1') {
    const tursoHit = await getCached(`pnr:${pnr}`);
    if (tursoHit) {
      cache.set(pnr, { data: tursoHit, time: Date.now() });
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
    cache.set(pnr, { data, time: Date.now() });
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
