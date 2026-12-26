// turso-store.js — persistent storage for the Rail Journey extras:
// PNR snapshot history (prediction input), saved-PNR watchlists, favourites,
// per-station delay statistics, and Web Push subscriptions.
//
// Uses the same Turso database as turso-cache.js. When TURSO_DATABASE_URL /
// TURSO_AUTH_TOKEN are not configured it degrades to in-memory storage so the
// app keeps working locally without credentials.

const { createClient } = require('@libsql/client');

const MAX_MEMORY_ENTRIES = 2000;

const databaseUrl = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

let client;
let schemaPromise;

const memory = {
  snapshots: new Map(),
  watched: new Map(),
  favorites: new Map(),
  delays: new Map(),
  subscriptions: new Map(),
};

function getClient() {
  if (!databaseUrl || !authToken) return null;
  if (!client) client = createClient({ url: databaseUrl, authToken });
  return client;
}

function memoryRemember(bucket, key, value) {
  if (bucket.size >= MAX_MEMORY_ENTRIES && !bucket.has(key)) {
    bucket.delete(bucket.keys().next().value);
  }
  bucket.set(key, value);
}

async function ensureSchema(database) {
  if (!schemaPromise) {
    schemaPromise = database.execute(`
      CREATE TABLE IF NOT EXISTS pnr_snapshots (
        pnr TEXT NOT NULL,
        train_no TEXT NOT NULL,
        snapshot TEXT NOT NULL,
        checked_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pnr_snapshots_pnr
        ON pnr_snapshots (pnr, checked_at DESC);
      CREATE TABLE IF NOT EXISTS saved_pnrs (
        token TEXT NOT NULL,
        pnr TEXT NOT NULL,
        signature TEXT NOT NULL DEFAULT '',
        last_notified_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (token, pnr)
      );
      CREATE TABLE IF NOT EXISTS favorites (
        id TEXT NOT NULL,
        token TEXT NOT NULL,
        kind TEXT NOT NULL,
        from_code TEXT NOT NULL DEFAULT '',
        to_code TEXT NOT NULL DEFAULT '',
        train_no TEXT NOT NULL DEFAULT '',
        label TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (id)
      );
      CREATE INDEX IF NOT EXISTS idx_favorites_token ON favorites (token, created_at DESC);
      CREATE TABLE IF NOT EXISTS delay_stats (
        train_no TEXT NOT NULL,
        station_code TEXT NOT NULL,
        avg_delay_min REAL NOT NULL,
        samples INTEGER NOT NULL,
        last_delay_min REAL NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (train_no, station_code)
      );
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT NOT NULL,
        token TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (id)
      );
      CREATE INDEX IF NOT EXISTS idx_push_subscriptions_token ON push_subscriptions (token);
      CREATE TABLE IF NOT EXISTS app_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `).catch(error => {
      schemaPromise = undefined;
      throw error;
    });
  }
  await schemaPromise;
}

// ---------- PNR snapshots (prediction + status history input) ----------

async function recordPnrSnapshot(pnr, trainNo, snapshot) {
  const checkedAt = Date.now();
  const entry = { pnr, trainNo, snapshot, checkedAt };
  memoryRemember(memory.snapshots, `${pnr}:${checkedAt}`, entry);
  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({
      sql: 'INSERT INTO pnr_snapshots (pnr, train_no, snapshot, checked_at) VALUES (?, ?, ?, ?)',
      args: [pnr, trainNo || '', JSON.stringify(snapshot), checkedAt],
    });
  } catch (error) {
    console.error('Turso store: could not save PNR snapshot:', error.message);
  }
  return entry;
}

async function getPnrSnapshots(pnr, limit = 50) {
  const key = String(pnr);
  const memoryMatches = [...memory.snapshots.entries()]
    .filter(([entryKey]) => entryKey.startsWith(`${key}:`))
    .map(([, value]) => value)
    .sort((a, b) => b.checkedAt - a.checkedAt)
    .slice(0, limit);
  if (memoryMatches.length) return memoryMatches;
  try {
    const database = getClient();
    if (!database) return [];
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT train_no, snapshot, checked_at FROM pnr_snapshots WHERE pnr = ? ORDER BY checked_at DESC LIMIT ?',
      args: [key, limit],
    });
    return result.rows.map(row => ({
      pnr: key,
      trainNo: row.train_no,
      snapshot: JSON.parse(String(row.snapshot)),
      checkedAt: Number(row.checked_at),
    }));
  } catch (error) {
    console.error('Turso store: could not read PNR snapshots:', error.message);
    return [];
  }
}

// ---------- Saved-PNR watchlists ----------

async function listAllWatched() {
  const memoryMatches = [...memory.watched.values()].sort((a, b) => b.createdAt - a.createdAt);
  if (memoryMatches.length) return memoryMatches;
  try {
    const database = getClient();
    if (!database) return [];
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT token, pnr, signature, last_notified_at, created_at FROM saved_pnrs ORDER BY created_at DESC',
    });
    return result.rows.map(row => ({
      token: row.token,
      pnr: row.pnr,
      signature: row.signature,
      lastNotifiedAt: Number(row.last_notified_at),
      createdAt: Number(row.created_at),
    }));
  } catch (error) {
    console.error('Turso store: could not read all watchlist entries:', error.message);
    return [];
  }
}

async function watchPnr(token, pnr, signature = '') {
  const createdAt = Date.now();
  memoryRemember(memory.watched, `${token}:${pnr}`, { token, pnr, signature, lastNotifiedAt: 0, createdAt });
  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({
      sql: `INSERT INTO saved_pnrs (token, pnr, signature, last_notified_at, created_at)
        VALUES (?, ?, ?, 0, ?)
        ON CONFLICT(token, pnr) DO UPDATE SET
          signature = excluded.signature,
          last_notified_at = saved_pnrs.last_notified_at,
          created_at = excluded.created_at`,
      args: [token, pnr, signature, createdAt],
    });
  } catch (error) {
    console.error('Turso store: could not save watchlist entry:', error.message);
  }
  return { token, pnr, signature, lastNotifiedAt: 0, createdAt };
}

async function unwatchPnr(token, pnr) {
  memory.watched.delete(`${token}:${pnr}`);
  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({
      sql: 'DELETE FROM saved_pnrs WHERE token = ? AND pnr = ?',
      args: [token, pnr],
    });
  } catch (error) {
    console.error('Turso store: could not remove watchlist entry:', error.message);
  }
}

async function listWatchedPnrs(token) {
  const key = String(token);
  const memoryMatches = [...memory.watched.entries()]
    .filter(([entryKey]) => entryKey.startsWith(`${key}:`))
    .map(([, value]) => value)
    .sort((a, b) => b.createdAt - a.createdAt);
  if (memoryMatches.length) return memoryMatches;
  try {
    const database = getClient();
    if (!database) return [];
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT pnr, signature, last_notified_at, created_at FROM saved_pnrs WHERE token = ? ORDER BY created_at DESC',
      args: [key],
    });
    return result.rows.map(row => ({
      token: key,
      pnr: row.pnr,
      signature: row.signature,
      lastNotifiedAt: Number(row.last_notified_at),
      createdAt: Number(row.created_at),
    }));
  } catch (error) {
    console.error('Turso store: could not read watchlist:', error.message);
    return [];
  }
}

async function getWatchedSignature(token, pnr) {
  const entry = memory.watched.get(`${token}:${pnr}`);
  if (entry) return entry.signature;
  try {
    const database = getClient();
    if (!database) return '';
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT signature FROM saved_pnrs WHERE token = ? AND pnr = ?',
      args: [token, pnr],
    });
    return result.rows[0] ? String(result.rows[0].signature) : '';
  } catch (error) {
    console.error('Turso store: could not read watchlist signature:', error.message);
    return '';
  }
}

async function setWatchedSignature(token, pnr, signature) {
  const entry = memory.watched.get(`${token}:${pnr}`);
  if (entry) {
    entry.signature = signature;
    return;
  }
  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({
      sql: 'UPDATE saved_pnrs SET signature = ? WHERE token = ? AND pnr = ?',
      args: [signature, token, pnr],
    });
  } catch (error) {
    console.error('Turso store: could not update watchlist signature:', error.message);
  }
}

async function markWatchedNotified(token, pnr, at = Date.now()) {
  const entry = memory.watched.get(`${token}:${pnr}`);
  if (entry) {
    entry.lastNotifiedAt = at;
    return;
  }
  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({
      sql: 'UPDATE saved_pnrs SET last_notified_at = ? WHERE token = ? AND pnr = ?',
      args: [at, token, pnr],
    });
  } catch (error) {
    console.error('Turso store: could not mark watchlist notification:', error.message);
  }
}

// ---------- Favourites ----------

async function saveFavorite(token, item) {
  const id = `${token}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  const entry = {
    id,
    token,
    kind: item.kind,
    fromCode: item.fromCode || '',
    toCode: item.toCode || '',
    trainNo: item.trainNo || '',
    label: item.label || '',
    createdAt: Date.now(),
  };
  memoryRemember(memory.favorites, id, entry);
  try {
    const database = getClient();
    if (!database) return entry;
    await ensureSchema(database);
    await database.execute({
      sql: `INSERT INTO favorites (id, token, kind, from_code, to_code, train_no, label, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [id, token, entry.kind, entry.fromCode, entry.toCode, entry.trainNo, entry.label, entry.createdAt],
    });
  } catch (error) {
    console.error('Turso store: could not save favourite:', error.message);
  }
  return entry;
}

async function listFavorites(token) {
  const key = String(token);
  const memoryMatches = [...memory.favorites.values()]
    .filter(entry => entry.token === key)
    .sort((a, b) => b.createdAt - a.createdAt);
  if (memoryMatches.length) return memoryMatches;
  try {
    const database = getClient();
    if (!database) return [];
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT id, kind, from_code, to_code, train_no, label, created_at FROM favorites WHERE token = ? ORDER BY created_at DESC',
      args: [key],
    });
    return result.rows.map(row => ({
      id: row.id,
      token: key,
      kind: row.kind,
      fromCode: row.from_code,
      toCode: row.to_code,
      trainNo: row.train_no,
      label: row.label,
      createdAt: Number(row.created_at),
    }));
  } catch (error) {
    console.error('Turso store: could not read favourites:', error.message);
    return [];
  }
}

async function deleteFavorite(token, id) {
  memory.favorites.delete(id);
  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({
      sql: 'DELETE FROM favorites WHERE id = ? AND token = ?',
      args: [id, token],
    });
  } catch (error) {
    console.error('Turso store: could not delete favourite:', error.message);
  }
}

// ---------- Delay statistics ----------

async function recordDelay(trainNo, stationCode, delayMin) {
  const delay = Number(delayMin);
  if (!Number.isFinite(delay)) return;
  const key = `${trainNo}:${stationCode}`.toUpperCase();
  const previous = memory.delays.get(key)
    || { trainNo, stationCode, avgDelayMin: 0, samples: 0, lastDelayMin: 0, updatedAt: 0 };
  const samples = previous.samples + 1;
  const avg = (previous.avgDelayMin * previous.samples + delay) / samples;
  const entry = {
    trainNo,
    stationCode,
    avgDelayMin: Math.round(avg * 10) / 10,
    samples,
    lastDelayMin: Math.round(delay * 10) / 10,
    updatedAt: Date.now(),
  };
  memoryRemember(memory.delays, key, entry);
  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({
      sql: `INSERT INTO delay_stats (train_no, station_code, avg_delay_min, samples, last_delay_min, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(train_no, station_code) DO UPDATE SET
          avg_delay_min = excluded.avg_delay_min,
          samples = excluded.samples,
          last_delay_min = excluded.last_delay_min,
          updated_at = excluded.updated_at`,
      args: [trainNo, stationCode, entry.avgDelayMin, entry.samples, entry.lastDelayMin, entry.updatedAt],
    });
  } catch (error) {
    console.error('Turso store: could not save delay stat:', error.message);
  }
  return entry;
}

async function getDelayStats(trainNo, stationCode) {
  const key = `${trainNo}:${stationCode}`.toUpperCase();
  const memoryEntry = memory.delays.get(key);
  if (memoryEntry) return memoryEntry;
  try {
    const database = getClient();
    if (!database) return null;
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT avg_delay_min, samples, last_delay_min, updated_at FROM delay_stats WHERE train_no = ? AND station_code = ?',
      args: [trainNo, stationCode],
    });
    if (!result.rows.length) return null;
    const row = result.rows[0];
    return {
      trainNo,
      stationCode,
      avgDelayMin: Number(row.avg_delay_min),
      samples: Number(row.samples),
      lastDelayMin: Number(row.last_delay_min),
      updatedAt: Number(row.updated_at),
    };
  } catch (error) {
    console.error('Turso store: could not read delay stat:', error.message);
    return null;
  }
}

async function getTrainDelayStats(trainNo) {
  const prefix = `${trainNo}:`.toUpperCase();
  const memoryMatches = [...memory.delays.values()].filter(entry => entry.trainNo === trainNo);
  if (memoryMatches.length) return memoryMatches;
  try {
    const database = getClient();
    if (!database) return [];
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT station_code, avg_delay_min, samples, last_delay_min, updated_at FROM delay_stats WHERE train_no = ?',
      args: [trainNo],
    });
    return result.rows.map(row => ({
      trainNo,
      stationCode: row.station_code,
      avgDelayMin: Number(row.avg_delay_min),
      samples: Number(row.samples),
      lastDelayMin: Number(row.last_delay_min),
      updatedAt: Number(row.updated_at),
    }));
  } catch (error) {
    console.error('Turso store: could not read train delay stats:', error.message);
    return [];
  }
}

// ---------- App config (e.g. generated VAPID keys) ----------

async function getConfig(key) {
  const bucket = memory.config || (memory.config = new Map());
  if (bucket.has(key)) return bucket.get(key);
  try {
    const database = getClient();
    if (!database) return null;
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT value FROM app_config WHERE key = ?',
      args: [key],
    });
    if (!result.rows.length) return null;
    const value = JSON.parse(String(result.rows[0].value));
    bucket.set(key, value);
    return value;
  } catch (error) {
    console.error('Turso store: could not read config:', error.message);
    return null;
  }
}

async function setConfig(key, value) {
  const bucket = memory.config || (memory.config = new Map());
  bucket.set(key, value);
  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({
      sql: `INSERT INTO app_config (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      args: [key, JSON.stringify(value)],
    });
  } catch (error) {
    console.error('Turso store: could not save config:', error.message);
  }
}

// ---------- Web Push subscriptions ----------

async function savePushSubscription(subscription) {
  const id = `sub-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const entry = {
    id,
    token: subscription.token,
    endpoint: subscription.endpoint,
    p256dh: subscription.p256dh,
    auth: subscription.auth,
    createdAt: Date.now(),
  };
  memoryRemember(memory.subscriptions, id, entry);
  try {
    const database = getClient();
    if (!database) return entry;
    await ensureSchema(database);
    await database.execute({
      sql: `INSERT INTO push_subscriptions (id, token, endpoint, p256dh, auth, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
      args: [id, entry.token, entry.endpoint, entry.p256dh, entry.auth, entry.createdAt],
    });
  } catch (error) {
    console.error('Turso store: could not save push subscription:', error.message);
  }
  return entry;
}

async function getPushSubscriptions(token) {
  const key = String(token);
  const memoryMatches = [...memory.subscriptions.values()].filter(entry => entry.token === key);
  if (memoryMatches.length) return memoryMatches;
  try {
    const database = getClient();
    if (!database) return [];
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT id, endpoint, p256dh, auth, created_at FROM push_subscriptions WHERE token = ?',
      args: [key],
    });
    return result.rows.map(row => ({
      id: row.id,
      token: key,
      endpoint: row.endpoint,
      p256dh: row.p256dh,
      auth: row.auth,
      createdAt: Number(row.created_at),
    }));
  } catch (error) {
    console.error('Turso store: could not read push subscriptions:', error.message);
    return [];
  }
}

async function deletePushSubscription(id) {
  memory.subscriptions.delete(id);
  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({ sql: 'DELETE FROM push_subscriptions WHERE id = ?', args: [id] });
  } catch (error) {
    console.error('Turso store: could not delete push subscription:', error.message);
  }
}

module.exports = {
  recordPnrSnapshot,
  getPnrSnapshots,
  watchPnr,
  unwatchPnr,
  listWatchedPnrs,
  listAllWatched,
  getWatchedSignature,
  setWatchedSignature,
  markWatchedNotified,
  saveFavorite,
  listFavorites,
  deleteFavorite,
  recordDelay,
  getDelayStats,
  getTrainDelayStats,
  savePushSubscription,
  getPushSubscriptions,
  deletePushSubscription,
  getConfig,
  setConfig,
};
