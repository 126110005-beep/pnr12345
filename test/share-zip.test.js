const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { deflateRawSync } = require('node:zlib');
const source = fs.readFileSync(path.join(__dirname, '../public/share-import.js'), 'utf8');
const start = source.indexOf('  async function zipEntries(');
const end = source.indexOf('  async function fileText(', start);
const zipEntries = new Function('window', 'MAX_FILE_BYTES', 'MAX_ZIP_ENTRIES',
  `${source.slice(start, end)}; return zipEntries;`)({ DecompressionStream }, 25 * 1024 * 1024, 25);

function archive(text, declared = Buffer.byteLength(text)) {
  const name = Buffer.from('_chat.txt');
  const data = deflateRawSync(text);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(declared, 24);
  central.writeUInt16LE(name.length, 28);
  const tail = Buffer.alloc(22);
  tail.writeUInt32LE(0x06054b50);
  tail.writeUInt16LE(1, 10);
  tail.writeUInt32LE(local.length + name.length + data.length, 16);
  return new File([local, name, data, central, name, tail], 'chat.zip');
}

test('shared ZIP chat exports are read within the expansion limit', async () => {
  const [entry] = await zipEntries(archive('PNR 2101234567'));
  assert.equal(await entry.text(), 'PNR 2101234567');
});

test('oversized or falsely sized ZIP entries are rejected', async () => {
  await assert.rejects(zipEntries(archive('x', 26 * 1024 * 1024)), /allowed size/);
  await assert.rejects(zipEntries(archive('x'.repeat(100000), 1)), /declared size/);
});
