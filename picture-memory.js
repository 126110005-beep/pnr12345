// Remembers what was read from a picture, so the same one shared again costs no reading.
// The text can hold names and numbers, so it is encrypted with a key made from the picture's
// own fingerprint. The fingerprint is never stored: only someone who has the very same file
// can find the entry or open it.
const crypto = require('crypto');
const { getCached, setCached } = require('./turso-cache');

const KEEP_MS = 2 * 24 * 60 * 60 * 1000;
const FINGERPRINT = /^[0-9a-f]{64}(?:-\d{1,2})?$/; // SHA-256 of the file, and the page of a PDF

const isFingerprint = value => typeof value === 'string' && FINGERPRINT.test(value);
const digest = text => crypto.createHash('sha256').update(text).digest();
const entryName = fingerprint => `picture:${digest(`name:${fingerprint}`).toString('hex')}`;

function lock(readings, fingerprint) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', digest(`key:${fingerprint}`), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(readings), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function unlock(locked, fingerprint) {
  const data = Buffer.from(locked, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', digest(`key:${fingerprint}`), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'));
}

// Every reading made of this picture so far, oldest first.
async function recall(fingerprint) {
  const locked = await getCached(entryName(fingerprint));
  if (!locked) return [];
  try { return unlock(locked, fingerprint); } catch { return []; }
}

async function keep(fingerprint, readings) {
  await setCached(entryName(fingerprint), lock(readings, fingerprint), KEEP_MS);
}

module.exports = { isFingerprint, recall, keep };
