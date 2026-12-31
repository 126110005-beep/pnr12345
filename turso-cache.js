const crypto = require('crypto');
const { createClient } = require('@libsql/client');

const MAX_MEMORY_ENTRIES = 500;
const memoryCache = new Map();
const databaseUrl = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
// Shared PNR entries contain ticket details. Use a separate derived key for this
// cache, and keep PNRs in memory only when no suitable secret is configured.
const pnrSecret = process.env.PNR_CACHE_SECRET || process.env.ALERTS_SECRET || '';
const pnrKey = pnrSecret.length >= 32
  ? Buffer.from(crypto.hkdfSync('sha256', pnrSecret, 'rail-journey', 'pnr-response-cache-v1', 32))
  : null;
const isPnr = key => String(key).startsWith('pnr:');

function sealPnr(key, value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', pnrKey, iv);
  cipher.setAAD(Buffer.from(String(key)));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function openPnr(key, payload) {
  const bytes = Buffer.from(payload, 'base64');
  const cipher = crypto.createDecipheriv('aes-256-gcm', pnrKey, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(String(key)));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8'));
}
let client;
let schemaPromise;
// Serverless instances are short-lived, so clean up on an instance's first write and then hourly.
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
let lastCleanup = 0;

// Keys (e.g. a PNR) are hashed so raw identifiers are never stored in the database.
function storageKey(key) {
  if (isPnr(key)) return crypto.createHmac('sha256', pnrKey).update(String(key)).digest('hex');
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

function getClient() {
  if (!databaseUrl || !authToken) return null;
  if (!client) client = createClient({ url: databaseUrl, authToken });
  return client;
}

async function ensureSchema(database) {
  if (!schemaPromise) {
    schemaPromise = database.execute(`
      CREATE TABLE IF NOT EXISTS response_cache (
        cache_key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      )
    `).catch(error => {
      schemaPromise = undefined;
      throw error;
    });
  }
  await schemaPromise;
}

function remember(key, value, expiresAt) {
  if (memoryCache.size >= MAX_MEMORY_ENTRIES && !memoryCache.has(key)) {
    memoryCache.delete(memoryCache.keys().next().value);
  }
  memoryCache.set(key, { value, expiresAt });
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

async function getCached(key) {
  const now = Date.now();
  const memoryEntry = memoryCache.get(key);
  if (memoryEntry) {
    if (memoryEntry.expiresAt > now) return memoryEntry.value;
    memoryCache.delete(key);
  }
  if (isPnr(key) && !pnrKey) return undefined;

  try {
    const database = getClient();
    if (!database) return undefined;
    await ensureSchema(database);
    const result = await database.execute({
      sql: 'SELECT payload, expires_at FROM response_cache WHERE cache_key = ?',
      args: [storageKey(key)],
    });
    // A refresh may have completed while the database read was pending.
    const fresh = memoryCache.get(key);
    if (fresh && fresh.expiresAt > Date.now()) return fresh.value;
    const row = result.rows[0];
    if (!row) return undefined;

    const expiresAt = Number(row.expires_at);
    if (expiresAt <= Date.now()) {
      await database.execute({
        sql: 'DELETE FROM response_cache WHERE cache_key = ? AND expires_at <= ?',
        args: [storageKey(key), Date.now()],
      });
      return undefined;
    }

    const value = isPnr(key) ? openPnr(key, String(row.payload)) : JSON.parse(String(row.payload));
    remember(key, value, expiresAt);
    return value;
  } catch (error) {
    console.error('Turso response cache read failed:', errorMessage(error));
    return undefined;
  }
}

async function setCached(key, value, ttlMs) {
  const expiresAt = Date.now() + ttlMs;
  remember(key, value, expiresAt);
  if (isPnr(key) && !pnrKey) return;

  try {
    const database = getClient();
    if (!database) return;
    await ensureSchema(database);
    await database.execute({
      sql: `INSERT INTO response_cache (cache_key, payload, expires_at)
        VALUES (?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          payload = excluded.payload,
          expires_at = excluded.expires_at`,
      args: [storageKey(key), isPnr(key) ? sealPnr(key, value) : JSON.stringify(value), expiresAt],
    });

    if (Date.now() - lastCleanup >= CLEANUP_INTERVAL_MS) {
      lastCleanup = Date.now();
      await database.execute({
        sql: 'DELETE FROM response_cache WHERE expires_at <= ?',
        args: [Date.now()],
      });
    }
  } catch (error) {
    console.error('Turso response cache write failed:', errorMessage(error));
  }
}

// Counts one use of `name` across all server instances and returns the new total. Without the
// database each instance counts for itself.
const localCounts = new Map();
let counterPromise;

async function countUse(name) {
  const database = getClient();
  if (database) {
    try {
      if (!counterPromise) {
        counterPromise = database.execute('CREATE TABLE IF NOT EXISTS usage_count (name TEXT PRIMARY KEY, used INTEGER NOT NULL)')
          .catch(error => { counterPromise = undefined; throw error; });
      }
      await counterPromise;
      const result = await database.execute({
        sql: 'INSERT INTO usage_count (name, used) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET used = used + 1 RETURNING used',
        args: [name],
      });
      return Number(result.rows[0].used);
    } catch (error) {
      console.error('Turso usage count failed:', errorMessage(error));
    }
  }
  localCounts.set(name, (localCounts.get(name) || 0) + 1);
  return localCounts.get(name);
}

// Results past their time are not only ignored but removed, even when nobody is using the site.
async function clearExpired() {
  const database = getClient();
  if (!database) return;
  await ensureSchema(database);
  await database.execute({ sql: 'DELETE FROM response_cache WHERE expires_at <= ?', args: [Date.now()] });
}

module.exports = { getCached, setCached, countUse, clearExpired, getClient };
