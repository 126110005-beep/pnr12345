const { createClient } = require('@libsql/client');

const databaseUrl = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
let client;
let schemaPromise;

function getClient() {
  if (!databaseUrl || !authToken) return null;
  if (!client) client = createClient({ url: databaseUrl, authToken });
  return client;
}

async function ensureSchema(database) {
  if (!schemaPromise) {
    schemaPromise = database.execute(`
      CREATE TABLE IF NOT EXISTS requisitions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reference TEXT UNIQUE NOT NULL,
        pnr TEXT NOT NULL,
        request_of TEXT NOT NULL,
        train TEXT NOT NULL,
        journey_date TEXT NOT NULL,
        berths INTEGER NOT NULL,
        travel_class TEXT NOT NULL,
        from_station TEXT NOT NULL,
        to_station TEXT NOT NULL,
        passenger_name TEXT NOT NULL,
        mobile TEXT NOT NULL,
        sign_name TEXT NOT NULL DEFAULT '',
        designation TEXT NOT NULL DEFAULT '',
        sign_mobile TEXT NOT NULL DEFAULT '',
        office_address TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Submitted',
        officer_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `).catch(error => {
      schemaPromise = undefined;
      throw error;
    });
  }
  await schemaPromise;
}

function reference() {
  const stamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `EQ-${stamp}-${random}`;
}

async function create(body) {
  const database = getClient();
  if (!database) throw new Error('Turso is not configured');
  await ensureSchema(database);
  const now = new Date().toISOString();
  const ref = reference();
  await database.execute({
    sql: `INSERT INTO requisitions (
      reference,pnr,request_of,train,journey_date,berths,travel_class,
      from_station,to_station,passenger_name,mobile,sign_name,designation,
      sign_mobile,office_address,status,officer_note,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    args: [
      ref, String(body.pnr), String(body.requestOf), String(body.train),
      String(body.date), Number(body.berths) || 1, String(body.cls),
      String(body.from), String(body.to), String(body.passenger),
      String(body.mobile), String(body.signName || ''), String(body.designation || ''),
      String(body.signMobile || ''), String(body.officeAddress || ''),
      'Submitted', '', now, now,
    ],
  });
  return ref;
}

function toObject(row) {
  if (!row) return null;
  return {
    reference: row.reference,
    pnr: row.pnr,
    requestOf: row.request_of,
    train: row.train,
    date: row.journey_date,
    berths: Number(row.berths),
    cls: row.travel_class,
    from: row.from_station,
    to: row.to_station,
    passenger: row.passenger_name,
    mobile: row.mobile,
    signName: row.sign_name,
    designation: row.designation,
    signMobile: row.sign_mobile,
    officeAddress: row.office_address,
    status: row.status,
    note: row.officer_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function list(filters = {}) {
  const database = getClient();
  if (!database) throw new Error('Turso is not configured');
  await ensureSchema(database);
  const conditions = [];
  const args = [];
  if (filters.status) {
    conditions.push('status = ?');
    args.push(filters.status);
  }
  if (filters.query) {
    conditions.push('(reference LIKE ? OR pnr LIKE ? OR passenger_name LIKE ? OR train LIKE ?)');
    const term = `%${filters.query}%`;
    args.push(term, term, term, term);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const result = await database.execute({
    sql: `SELECT * FROM requisitions ${where} ORDER BY created_at DESC LIMIT 200`,
    args,
  });
  return result.rows.map(toObject);
}

async function updateStatus(referenceValue, status, note) {
  const database = getClient();
  if (!database) throw new Error('Turso is not configured');
  await ensureSchema(database);
  const now = new Date().toISOString();
  await database.execute({
    sql: 'UPDATE requisitions SET status = ?, officer_note = ?, updated_at = ? WHERE reference = ?',
    args: [status, note, now, referenceValue],
  });
  const result = await database.execute({
    sql: 'SELECT * FROM requisitions WHERE reference = ?',
    args: [referenceValue],
  });
  return toObject(result.rows[0]);
}

async function remove(referenceValue) {
  const database = getClient();
  if (!database) throw new Error('Turso is not configured');
  await ensureSchema(database);
  const result = await database.execute({
    sql: 'DELETE FROM requisitions WHERE reference = ?',
    args: [referenceValue],
  });
  return result.rowsAffected > 0;
}

module.exports = { create, list, updateStatus, remove };
