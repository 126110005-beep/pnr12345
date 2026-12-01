// server.js — the backend.
// It receives a PNR from the browser, calls the railway API (keeping your
// API key secret), and sends back clean, simple data.

require('dotenv').config();
const express = require('express');
const path = require('path');
const { getCached, setCached } = require('./turso-cache');
const requisitions = require('./requisition-store');
const railEnquiries = require('./rail-enquiries');
// Compact station index from the Datameet Indian Railways dataset (CC0).
const stationNames = require('./data/stations.json');

const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: '500kb' }));

// While USE_MOCK is true, the app returns fake data, so you can build and
// test without spending your limited free API calls.
const USE_MOCK = process.env.USE_MOCK !== 'false';
const AUTOCOMPLETE_CACHE_MS = 6 * 60 * 60 * 1000;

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
  return supplied === configuredPin;
}

app.post('/api/requisitions', async (req, res) => {
  try {
    const required = ['pnr', 'requestOf', 'train', 'date', 'berths', 'cls', 'from', 'to', 'passenger', 'mobile'];
    const missing = required.filter(key => !String(req.body[key] || '').trim());
    if (missing.length) return res.status(400).json({ error: 'Complete all required requisition fields before submitting.' });
    if (!/^\d{10}$/.test(String(req.body.pnr))) return res.status(400).json({ error: 'PNR must be exactly 10 digits.' });
    if (!/^[6-9]\d{9}$/.test(String(req.body.mobile))) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });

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

app.get('/api/stations', async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (query.length < 2) return res.json([]);

  const cacheKey = `stations:${query.toLowerCase()}`;
  const cached = await getCached(cacheKey);
  if (cached !== undefined) return res.json(cached);

  if (!process.env.RAPIDAPI_KEY || !process.env.RAPIDAPI_HOST) {
    console.error('RapidAPI configuration is incomplete for station autocomplete.');
    return res.status(502).json({ error: 'Station suggestions are temporarily unavailable.' });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const url = `https://${process.env.RAPIDAPI_HOST}/autocomplete/station/${encodeURIComponent(query)}?limit=20`;
    const response = await fetch(url, {
      headers: {
        'x-rapidapi-key': process.env.RAPIDAPI_KEY,
        'x-rapidapi-host': process.env.RAPIDAPI_HOST,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Station autocomplete API responded with status ${response.status}`);
    }

    const raw = await response.json();
    if (raw.success === false) {
      throw new Error(raw.message || 'Station autocomplete API reported a failure');
    }

    const results = raw.data && Array.isArray(raw.data.results) ? raw.data.results : [];
    const stations = results.map(station => ({
      code: station.station_code || '',
      name: station.station_name || '',
    })).filter(station => station.code && station.name);
    await setCached(cacheKey, stations, AUTOCOMPLETE_CACHE_MS);
    res.json(stations);
  } catch (err) {
    console.error('Station autocomplete error:', err.message);
    res.status(502).json({ error: 'Station suggestions could not be loaded. Enter the station manually.' });
  } finally {
    clearTimeout(timeout);
  }
});

app.get('/api/trains', async (req, res) => {
  const query = String(req.query.q || '').trim();
  if (query.length < 2) return res.json([]);

  const cacheKey = `trains:${query.toLowerCase()}`;
  const cached = await getCached(cacheKey);
  if (cached !== undefined) return res.json(cached);

  if (!process.env.RAPIDAPI_KEY || !process.env.RAPIDAPI_HOST) {
    console.error('RapidAPI configuration is incomplete for train autocomplete.');
    return res.status(502).json({ error: 'Train suggestions are temporarily unavailable.' });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const url = `https://${process.env.RAPIDAPI_HOST}/autocomplete/train/${encodeURIComponent(query)}?limit=20`;
    const response = await fetch(url, {
      headers: {
        'x-rapidapi-key': process.env.RAPIDAPI_KEY,
        'x-rapidapi-host': process.env.RAPIDAPI_HOST,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Train autocomplete API responded with status ${response.status}`);
    }

    const raw = await response.json();
    if (raw.success === false) {
      throw new Error(raw.message || 'Train autocomplete API reported a failure');
    }

    const results = raw.data && Array.isArray(raw.data.results) ? raw.data.results : [];
    const trains = results.map(train => ({
      number: train.train_no || '',
      name: train.train_name || '',
    })).filter(train => train.number && train.name);
    await setCached(cacheKey, trains, AUTOCOMPLETE_CACHE_MS);
    res.json(trains);
  } catch (err) {
    console.error('Train autocomplete error:', err.message);
    res.status(502).json({ error: 'Train suggestions could not be loaded. Enter the train manually.' });
  } finally {
    clearTimeout(timeout);
  }
});

function validStationCode(value) {
  return /^[A-Z0-9]{2,6}$/.test(String(value || '').trim().toUpperCase());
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
  if (!validStationCode(code)) return res.status(400).json({ error: 'Enter a valid station code.' });
  if (!['details', 'live', 'nearby', 'trains'].includes(mode)) {
    return res.status(400).json({ error: 'Station mode must be details, live, nearby or trains.' });
  }
  if (mode === 'nearby' && (!Number.isInteger(distance) || distance < 1 || distance > 200)) {
    return res.status(400).json({ error: 'Nearby station radius must be from 1 to 200 km.' });
  }
  return sendRailResult(res, () => railEnquiries.stationInfo(code, mode, distance));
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
    journeyDate: d.Doj || d.DOJ || d.dateOfJourney || d.journeyDate || '',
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
  if (req.query.refresh === '1') cache.delete(pnr);

  // 1. Validate: a PNR is exactly 10 digits
  if (!/^\d{10}$/.test(pnr)) {
    return res.status(400).json({ error: 'PNR must be exactly 10 digits.' });
  }

  // 2. Check the cache first
  const hit = cache.get(pnr);
  if (hit && Date.now() - hit.time < CACHE_MS) {
    return res.json({ ...hit.data, cached: true });
  }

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
      // 3. Call the real API (needs Node 18+ for built-in fetch)
      if (!process.env.PNR_API_URL || !process.env.RAPIDAPI_KEY || !process.env.RAPIDAPI_HOST) {
        throw new Error('PNR API configuration is incomplete');
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const response = await fetch(process.env.PNR_API_URL + encodeURIComponent(pnr), {
        headers: {
          'x-rapidapi-key': process.env.RAPIDAPI_KEY,
          'x-rapidapi-host': process.env.RAPIDAPI_HOST,
        },
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (response.status === 429) {
        console.warn('PNR provider rate-limited the request (HTTP 429).');
        return res.status(429).json({
          error: 'The PNR service is rate-limited right now. Please wait before trying again.',
        });
      }

      if (!response.ok) {
        throw new Error(`API responded with status ${response.status}`);
      }

      const raw = await response.json();
      // Print the real response so you can adjust normalize() if needed
      if (raw.success === false) {
        return res.status(404).json({
          error: raw.message || 'PNR status is unavailable.',
        });
      }
      data = normalize(pnr, raw);
    }

    // 4. Save to cache and send to the browser
    cache.set(pnr, { data, time: Date.now() });
    await setCached(`pnr:${pnr}`, data, CACHE_MS);
    res.json(data);
  } catch (err) {
    console.error('Error:', err.message);
    res
      .status(502)
      .json({ error: 'Could not fetch PNR status right now. Please try again later.' });
  }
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

startServer();
