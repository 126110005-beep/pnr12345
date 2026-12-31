// rail-enquiries.js — train data from the NTES service (ntes_service/app.py).
const { getCached, setCached } = require('./turso-cache');
const stationMetadata = require('./data/station-metadata.json');
// Station positions and numbered platforms, © OpenStreetMap contributors (Open Database License).
const platforms = require('./data/platforms.json');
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
const USE_MOCK = String(process.env.USE_MOCK || '').toLowerCase() === 'true';
const CACHE_TIMES = {
  schedule: 24 * 60 * 60 * 1000,
  live: 2 * 60 * 1000,
  search: 6 * 60 * 60 * 1000,
  board: 60 * 1000,
};

const UNAVAILABLE = 'The railway service is not available right now. Please try again in a few minutes.';

// Setup and network details are for the log; visitors get a message they can act on.
function unavailable(detail, statusCode = 503) {
  console.error('Train data service:', detail);
  return new RailApiError(UNAVAILABLE, statusCode);
}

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
  if (USE_MOCK) {
    const { mockRailResponse } = require('./rail-mock');
    const data = mockRailResponse(path);
    if (!data) throw new RailApiError('No local sample is available for this train or station.', 404);
    return { data, mock: true, fetchedAt: new Date().toISOString(), cached: false };
  }
  if (!SERVICE_URL) {
    throw unavailable('NTES_SERVICE_URL is not configured for this deployment.');
  }
  if (process.env.VERCEL && !SERVICE_TOKEN) {
    throw unavailable('NTES_SERVICE_TOKEN is not configured for this deployment.');
  }

  if (cacheKey) {
    const cached = await getCached(cacheKey);
    if (cached !== undefined) return { ...cached, cached: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response, body;
  try {
    response = await fetch(`${SERVICE_URL}${path}`, {
      headers: {
        accept: 'application/json',
        ...(SERVICE_TOKEN ? { 'x-ntes-service-token': SERVICE_TOKEN } : {}),
      },
      signal: controller.signal,
    });
    try {
      body = await response.json();
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      // A proxy may return an HTML error page.
    }
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new RailApiError('The train data service took too long to respond.', 504);
    }
    throw unavailable(`could not connect (${error.message}). Locally, start it with: python ntes_service/app.py`);
  } finally {
    clearTimeout(timer);
  }

  if (!body || typeof body !== 'object' || (response.ok && body.data == null)) {
    throw unavailable(`Invalid train service response (HTTP ${response.status})`, 502);
  }
  if (!response.ok) {
    // These carry a message written for visitors: bad input, nothing found, or busy.
    if ([400, 404, 503].includes(response.status) && body.error) throw new RailApiError(body.error, response.status);
    throw unavailable(`HTTP ${response.status} ${body.error || ''}`.trim(), 502);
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
async function liveTrainStations(trainNo, date) {
  return liveTrainStatus({ trainNo, date });
}

// The live board of a station, cut down to what matching platforms and coaches needs.
async function stationBoard(code) {
  const result = await callService(`/station/${encodeURIComponent(code)}`, {
    cacheKey: `rail:board:${code}`, ttl: CACHE_TIMES.board,
  });
  return ((result.data && result.data.TrainsAtStation) || []).map(t => ({
    number: String(t.TrainNumber || ''),
    name: String(t.TrainName || ''),
    platform: String(t.Platform || '').trim(),
    sta: t.STA || '',
    std: t.STD || '',
    delayArr: t.DelayArr || '',
    delayDep: t.DelayDep || '',
    cancelled: [t.Cancel, t.ArrCancelFlag, t.DepCancelFlag]
      .some(flag => Number(flag) > 0 || /^(true|y|yes)$/i.test(String(flag).trim())),
    arrived: String(t.ArrFlag) === '1',
    startDate: t.StartDate || '',
    local: /^(SUB|EMU|MEMU)$/.test(t.TrainType || ''),
    order: t.arrivalCoachPosition || t.departureCoachPosition || '',
  }));
}

// Each entry of the map is [[lat, lon], ["2;3", lat, lon, lat, lon], ...].
function platformMap(code, prev, next) {
  const at = name => (Object.hasOwn(platforms, name) ? platforms[name][0] : null);
  // A neighbour closer than about a kilometre gives too rough a direction.
  const nearest = list => list.map(at).find(place => place && at(code)
    && Math.hypot(place[0] - at(code)[0], place[1] - at(code)[1]) > 0.01) || null;
  return {
    at: at(code),
    platforms: at(code) ? platforms[code].slice(1) : [],
    prev: nearest(prev),
    next: nearest(next),
  };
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
  stationBoard,
  platformMap,
  providerDate,
  pnrStatus,
  searchTrains,
  searchStations,
};
