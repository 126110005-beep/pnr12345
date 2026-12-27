// rail-enquiries.js — train data from the NTES service (ntes_service/app.py).
const { getCached, setCached } = require('./turso-cache');
const stationMetadata = require('./data/station-metadata.json');
const stationNames = { ...require('./data/stations.json') };

for (const [code, details] of Object.entries(stationMetadata)) {
  if (!stationNames[code] && details.stationName) {
    stationNames[code] = details.stationName.toUpperCase();
  }
}

function getStationMetadata(code) {
  const key = String(code || '').trim().toUpperCase();
  const details = stationMetadata[key];
  if (!details) return null;
  return {
    zoneCode: details.zoneCode,
    zoneName: details.zoneName,
    divisionCode: details.divisionCode,
    divisionName: details.divisionName,
  };
}

const SERVICE_URL = (process.env.NTES_SERVICE_URL
  || (process.env.VERCEL ? '' : 'http://127.0.0.1:5001')).replace(/\/$/, '');
const SERVICE_TOKEN = process.env.NTES_SERVICE_TOKEN || '';
const CACHE_TIMES = {
  schedule: 24 * 60 * 60 * 1000,
  live: 2 * 60 * 1000,
  search: 6 * 60 * 60 * 1000,
};

class RailApiError extends Error {
  constructor(message, statusCode = 502) {
    super(message);
    this.name = 'RailApiError';
    this.statusCode = statusCode;
  }
}

function providerDate(value) {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    || /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
  if (!match) throw new RailApiError('Date must be YYYY-MM-DD or DD-MM-YYYY.', 400);
  const year = match[1].length === 4 ? Number(match[1]) : Number(match[3]);
  const month = Number(match[2]);
  const day = match[1].length === 4 ? Number(match[3]) : Number(match[1]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new RailApiError('Enter a valid calendar date.', 400);
  }
  return `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-${year}`;
}

// Calls the local NTES service. Returns the raw `data` plus fetch metadata.
async function callService(path, { cacheKey, ttl, timeoutMs = 90000 } = {}) {
  if (!SERVICE_URL) {
    throw new RailApiError('NTES_SERVICE_URL is not configured for this deployment.', 503);
  }
  if (process.env.VERCEL && !SERVICE_TOKEN) {
    throw new RailApiError('NTES_SERVICE_TOKEN is not configured for this deployment.', 503);
  }

  if (cacheKey) {
    const cached = await getCached(cacheKey);
    if (cached !== undefined) return { ...cached, cached: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(`${SERVICE_URL}${path}`, {
      headers: {
        accept: 'application/json',
        ...(SERVICE_TOKEN ? { 'x-ntes-service-token': SERVICE_TOKEN } : {}),
      },
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new RailApiError('The train data service took too long to respond.', 504);
    }
    throw new RailApiError(
      'Train data service is not running. Start it with: python ntes_service/app.py', 503);
  } finally {
    clearTimeout(timer);
  }

  let body = {};
  try { body = await response.json(); } catch { /* non-JSON error page */ }
  if (!response.ok) {
    const status = [400, 404].includes(response.status) ? response.status : 502;
    throw new RailApiError(body.error || `Train data service returned HTTP ${response.status}.`, status);
  }

  const result = { data: body.data, fetchedAt: new Date().toISOString() };
  if (cacheKey) await setCached(cacheKey, result, ttl);
  return { ...result, cached: false };
}

async function trainSchedule(trainNo) {
  return callService(`/schedule/${encodeURIComponent(trainNo)}`, {
    cacheKey: `rail:schedule:${trainNo}`, ttl: CACHE_TIMES.schedule,
  });
}

async function liveTrainStatus({ trainNo, date }) {
  const day = date ? providerDate(date) : '';
  const query = day ? `?date=${day}` : '';
  return callService(`/live/${encodeURIComponent(trainNo)}${query}`, {
    cacheKey: `rail:live:${trainNo}:${day}`, ttl: CACHE_TIMES.live,
  });
}

// "Stations" mode used the same data as status; NTES returns both together.
async function liveTrainStations(trainNo) {
  return liveTrainStatus({ trainNo });
}

// ---- used by server.js ----
async function pnrStatus(pnr) {
  // Not cached here: server.js already caches normalised PNR results.
  const result = await callService(`/pnr/${encodeURIComponent(pnr)}`, { timeoutMs: 240000 });
  return result.data;
}

async function searchTrains(query) {
  const result = await callService(`/search?q=${encodeURIComponent(query)}`, {
    cacheKey: `rail:search:${query.toLowerCase()}`, ttl: CACHE_TIMES.search,
  });
  const list = (result.data && result.data.Trains) || [];
  return list
    .map(t => ({ number: String(t.TrainNumber || ''), name: String(t.TrainName || '') }))
    .filter(t => t.number && t.name)
    .slice(0, 20);
}

// Station autocomplete runs on the bundled data/stations.json: no network at all.
function searchStations(query) {
  const q = query.trim().toUpperCase();
  if (!q) return [];
  const scored = [];
  for (const [code, rawName] of Object.entries(stationNames)) {
    const name = String(rawName).toUpperCase();
    let rank = -1;
    if (code === q) rank = 0;
    else if (q.length < 2) continue;
    else if (code.startsWith(q)) rank = 1;
    else if (name.startsWith(q)) rank = 2;
    else if (name.includes(q)) rank = 3;
    if (rank >= 0) scored.push({ rank, code, name: String(rawName).toUpperCase() });
  }
  scored.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return scored.slice(0, 20).map(({ code, name }) => ({
    code,
    name,
    ...getStationMetadata(code),
  }));
}

module.exports = {
  stationNames,
  getStationMetadata,
  RailApiError,
  trainSchedule,
  liveTrainStations,
  liveTrainStatus,
  providerDate,
  pnrStatus,
  searchTrains,
  searchStations,
};
