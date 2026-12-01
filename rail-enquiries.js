const { getCached, setCached } = require('./turso-cache');

const HOST = 'https://irctc-indian-railway-pnr-status.p.rapidapi.com';
const CACHE_TIMES = {
  between: 5 * 60 * 1000,
  fare: 10 * 60 * 1000,
  schedule: 24 * 60 * 60 * 1000,
  coach: 24 * 60 * 60 * 1000,
  live: 2 * 60 * 1000,
  station: 10 * 60 * 1000,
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

async function request(path, cacheKey, ttl) {
  const cached = await getCached(cacheKey);
  if (cached !== undefined) return { ...cached, cached: true };

  const key = process.env.RAPIDAPI_KEY;
  const configuredHost = process.env.RAPIDAPI_HOST;
  if (!key || !configuredHost) {
    throw new RailApiError('Train enquiry service is not configured.', 503);
  }
  if (`https://${configuredHost}` !== HOST) {
    throw new RailApiError('Configured RapidAPI host does not support these train enquiries.', 503);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetch(`${HOST}${path}`, {
      headers: {
        'x-rapidapi-key': key,
        'x-rapidapi-host': configuredHost,
        accept: 'application/json',
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 429) {
    throw new RailApiError('The train data service is rate-limited. Please try again later.', 429);
  }
  if (!response.ok) {
    throw new RailApiError(`Train data provider returned HTTP ${response.status}.`);
  }

  const raw = await response.json();
  if (raw && raw.success === false) {
    throw new RailApiError(raw.message || 'The train data provider could not complete this enquiry.');
  }
  const result = {
    data: raw && Object.prototype.hasOwnProperty.call(raw, 'data') ? raw.data : raw,
    fetchedAt: new Date().toISOString(),
  };
  await setCached(cacheKey, result, ttl);
  return { ...result, cached: false };
}

function trainPath(trainNo, suffix = '') {
  return `/${suffix}${encodeURIComponent(trainNo)}`;
}

async function trainsBetween(from, to, date) {
  const day = providerDate(date);
  const query = new URLSearchParams({ date: day });
  const path = `/between/${encodeURIComponent(from)}/${encodeURIComponent(to)}?${query}`;
  return request(path, `rail:between:${from}:${to}:${day}`, CACHE_TIMES.between);
}

async function trainSchedule(trainNo) {
  return request(trainPath(trainNo, 'schedule/'), `rail:schedule:${trainNo}`, CACHE_TIMES.schedule);
}

async function coachPosition(trainNo) {
  return request(trainPath(trainNo, 'coach-position/'), `rail:coach:${trainNo}`, CACHE_TIMES.coach);
}

async function trainDetails(trainNo) {
  return request(trainPath(trainNo, 'train/'), `rail:train:${trainNo}`, CACHE_TIMES.schedule);
}

async function fare(params) {
  const query = new URLSearchParams({
    from: params.from,
    to: params.to,
  });
  if (params.trainNo) query.set('trainNo', params.trainNo);
  if (params.travelClass) query.set('class', params.travelClass);
  if (params.quota) query.set('quota', params.quota);
  if (params.date) query.set('date', providerDate(params.date));
  const path = `/fare?${query}`;
  return request(path, `rail:fare:${query.toString()}`, CACHE_TIMES.fare);
}

async function liveTrainStations(trainNo) {
  return request(trainPath(trainNo, 'live-train/') + '/stations', `rail:live-stations:${trainNo}`, CACHE_TIMES.live);
}

async function liveTrainStatus(params) {
  const query = new URLSearchParams();
  if (params.from) query.set('from', params.from);
  if (params.date) query.set('date', providerDate(params.date));
  const suffix = query.toString() ? `?${query}` : '';
  const path = `${trainPath(params.trainNo, 'live-train/')}/status${suffix}`;
  return request(path, `rail:live-status:${params.trainNo}:${query.toString()}`, CACHE_TIMES.live);
}

async function stationInfo(code, mode, distance) {
  let suffix = '';
  if (mode === 'live' || mode === 'trains') suffix = `/${mode}`;
  else if (mode === 'nearby') suffix = `/nearby?km=${distance}`;
  const path = `/station/${encodeURIComponent(code)}${suffix}`;
  return request(path, `rail:station:${code}:${mode}:${distance || ''}`, CACHE_TIMES.station);
}

module.exports = {
  RailApiError,
  trainsBetween,
  trainSchedule,
  coachPosition,
  trainDetails,
  fare,
  liveTrainStations,
  liveTrainStatus,
  stationInfo,
  providerDate,
};
