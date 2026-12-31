const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const extract = require('../public/pnr-extract.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'share-import.js'), 'utf8');

// Shares one "picture" whose reading gives `words`, and returns what ends up in the panel.
const offline = async () => { throw new Error('offline'); };

async function share(words, fetchOnline = offline, confidence = 90, opens = true) {
  const added = [];
  const box = { hidden: true, className: '', textContent: '', append: (...items) => added.push(...items), appendChild: item => added.push(item) };
  const element = tag => ({ tag, toDataURL: () => 'data:image/jpeg;base64,eA==', getContext: () => ({ fillRect() {}, drawImage() {}, translate() {}, rotate() {} }), addEventListener(type, run) { this.click = run; } });
  const meta = { files: [{ name: 'ticket.jpg', type: 'image/jpeg' }] };
  const cache = { match: async key => ({ json: async () => meta, blob: async () => new Blob(['x'], { type: 'image/jpeg' }), key }) };
  const window = { caches: {} };
  const document = { getElementById: () => box, createElement: element, head: { appendChild: script => script.onload() } };
  let readings = 0;
  const Tesseract = { createWorker: async () => ({ recognize: async () => { readings += 1; return { data: { text: words, confidence } }; }, terminate() {} }) };
  new Function('window', 'document', 'PnrExtract', 'caches', 'createImageBitmap', 'Tesseract', 'fetch', source)(
    window, document, extract,
    { open: async () => cache, delete: async () => {} },
    async () => { if (!opens) throw new Error('unsupported'); return { width: 100, height: 60 }; }, Tesseract, fetchOnline);
  const used = [];
  await window.ShareImport.run(async pnr => { used.push(pnr); return true; });
  return { box, pictures: added.filter(item => item.tag === 'canvas'), buttons: added.filter(item => item.tag === 'button'), readings, used };
}

test('a picture with no readable PNR is shown so it can be typed from', async () => {
  const { box, pictures } = await share('only handwriting');
  assert.match(box.textContent, /Type it from your picture below/);
  assert.equal(pictures.length, 1);
});

test('a picture whose PNR was proven is not shown again', async () => {
  const web = site([], { 2101234567: mine });
  const { pictures, used } = await share('PNR 2101234567 Train 12046 29-12-2026', web.fetch);
  assert.equal(pictures.length, 0);
  assert.deepEqual(used, ['2101234567']);
});

test('a clear document that proves nothing is read twice, then asked about, not sent', async () => {
  const web = site([], { 2101234567: mine });
  const { readings, used, buttons, box } = await share('PNR 2101234567', web.fetch);
  assert.equal(readings, 2);
  assert.equal(web.calls.ocr, 0);
  assert.deepEqual(used, [], 'never filled in without a tap');
  assert.match(box.textContent, /Compare every digit/);
  assert.equal(buttons[0].textContent, '210 123 4567');
  await buttons[0].click();
  assert.deepEqual(used, ['2101234567']);
});

test('a photo gets one quick look on the device, then the online reader', async () => {
  const web = site([ticket('210-1234567')], { 2101234567: mine });
  const { readings } = await share('smudge', web.fetch, 40);
  assert.equal(readings, 1);
  assert.equal(web.calls.ocr, 1);
});

test('a number from a blurred photo is not trusted on the first look', async () => {
  const web = site(['PNR No 2101234567 Train No 12046 29.12.26'], { 2101234567: mine, 2101234587: other });
  const { box } = await share('PNR 2101234587', web.fetch, 40);
  assert.match(box.textContent, /2101234567/);
});

test('without a connection the picture is shown at once, to type from', async () => {
  const { readings, pictures, buttons } = await share('only handwriting', offline, 40);
  assert.equal(readings, 1);
  assert.equal(pictures.length, 1);
  assert.deepEqual(buttons.map(button => button.textContent), ['Turn picture']);
});

// A stand-in for this site: `texts` are the online readings in order, `bookings` the known PNRs.
const site = (texts, bookings = {}) => {
  const calls = { ocr: 0, pnr: [] };
  return { calls, fetch: async (url, options) => {
    if (url === '/api/ocr') {
      assert.match(JSON.parse(options.body).image, /^data:image\/jpeg/);
      const text = texts[calls.ocr];
      calls.ocr += 1;
      return text === undefined ? new Response('{}', { status: 502 }) : new Response(JSON.stringify({ text }));
    }
    const pnr = url.split('/').pop();
    calls.pnr.push(pnr);
    if (bookings === 'down') return new Response('{}', { status: 503 });
    return bookings[pnr] ? new Response(JSON.stringify(bookings[pnr])) : new Response('{}', { status: 404 });
  } };
};
const mine = { trainNumber: '12046', journeyDate: '29-12-2026', from: 'CDG', to: 'NDLS' };
const other = { trainNumber: '19019', journeyDate: '02-01-2027', from: 'BDTS', to: 'HW' };
const ticket = (number, train = '12046') => `JOURNEY CUM RESERVATION TICKET\n${number} ${train} 29-12-2026`;

test('a clearly labelled PNR is never sent online', async () => {
  const web = site([]);
  await share('PNR 2101234567', web.fetch);
  assert.equal(web.calls.ocr, 0);
});

test('one online reading is enough when the booking is for the train on the ticket', async () => {
  const web = site([ticket('210-1234567')], { 2101234567: mine });
  const { box } = await share('faint print', web.fetch, 40);
  assert.equal(web.calls.ocr, 1);
  assert.match(box.textContent, /2101234567/);
});

test('a misread digit that leads to a booking on another train is rejected and read again', async () => {
  const web = site([ticket('210-1234587'), ticket('210-1234567')], { 2101234587: other, 2101234567: mine });
  const { box } = await share('faint print', web.fetch, 40);
  assert.equal(web.calls.ocr, 2);
  assert.match(box.textContent, /2101234567/);
});

test('the same unproven number twice from one reader is not believed on a ticket', async () => {
  const web = site([ticket('210-1234587'), ticket('210-1234587'), ticket('210-1234587')], { 2101234587: other });
  const { box, pictures } = await share('faint print', web.fetch, 40);
  assert.doesNotMatch(box.textContent, /2101234587/);
  assert.equal(pictures.length, 1);
});

test('a ticket number misread by the first reader is not trusted without its booking', async () => {
  const web = site([ticket('210-1234567')], { 2101234567: mine });
  const { box } = await share(ticket('210-1234587'), web.fetch);
  assert.match(box.textContent, /2101234567/);
});

test('the booking tells the PNR from a mobile number on the same letter', async () => {
  const web = site(['Train No 12046\n29.12.26\n9876543210\n2101234567'], { 2101234567: mine });
  const { box } = await share('handwriting', web.fetch, 40);
  assert.match(box.textContent, /2101234567/);
});

test('a labelled PNR that fits needs no lookup of the mobile number beside it', async () => {
  const web = site(['Train No 12046\n29.12.26\nPNR No 2101234567\n9876543210'], { 2101234567: mine });
  await share('handwriting', web.fetch, 40);
  assert.ok(!web.calls.pnr.includes('9876543210'));
});

test('when bookings cannot be looked up, the number is asked about after one reading', async () => {
  const web = site(['P.N.R. No. 2101234567'], 'down');
  const { used, buttons } = await share('handwriting', web.fetch, 40);
  assert.equal(web.calls.ocr, 1);
  assert.deepEqual(used, []);
  assert.equal(buttons[0].textContent, '210 123 4567');
});

test('two readings that agree are still only a suggestion', async () => {
  const web = site([ticket('210-1234567'), ticket('210-1234567'), ticket('210-1234567')]);
  const { used, buttons } = await share('faint print', web.fetch, 40);
  assert.deepEqual(used, []);
  assert.equal(buttons[0].textContent, '210 123 4567');
});

test('a number whose booking is on another train is not even suggested', async () => {
  const web = site([1, 2, 3].map(() => ticket('210-1234587')), { 2101234587: other });
  const { used, buttons } = await share('faint print', web.fetch, 40);
  assert.deepEqual(used, []);
  assert.ok(buttons.every(button => !/210/.test(button.textContent)));
});

test('a first look that takes too long is stopped and its worker replaced', async () => {
  let started = 0;
  let stopped = 0;
  const Tesseract = { createWorker: async () => {
    started += 1;
    return { recognize: () => new Promise(() => {}), terminate() { stopped += 1; } };
  } };
  const window = {};
  const document = { createElement: () => ({}), head: { appendChild: script => script.onload() } };
  new Function('window', 'document', 'PnrExtract', 'Tesseract', source)(window, document, extract, Tesseract);
  assert.deepEqual(await window.ShareImport.glance({}, 10), { text: '', confidence: 0 });
  await window.ShareImport.glance({}, 10);
  assert.equal(started, 2);
  assert.equal(stopped, 2);
});

const boxedForm = pnr => `Requisition for Emergency quota\n12046\n29.12.26\nPNR no.\n${pnr}\nMobile No.\n9876543210\n9876543211`;

test('a form with boxed digits is filled once its booking fits', async () => {
  const web = site([boxedForm('210 1234567')], { 2101234567: mine });
  const { box } = await share('handwriting', web.fetch, 40);
  assert.equal(web.calls.ocr, 1);
  assert.match(box.textContent, /2101234567/);
});

test('slow lookups of the mobile numbers on a form hold nothing up', async () => {
  const web = site([boxedForm('0 0 40'), boxedForm('210 1234567')], { 2101234567: mine });
  const slow = (url, options) => /98765432/.test(url) ? new Promise(() => {}) : web.fetch(url, options);
  const { box } = await share('handwriting', slow, 40);
  assert.equal(web.calls.ocr, 2);
  assert.match(box.textContent, /2101234567/);
});

test('boxed digits that fit no booking are not guessed', async () => {
  const web = site([1, 2, 3].map(() => boxedForm('210 1234587')), { 2101234587: other });
  const { box, pictures } = await share('handwriting', web.fetch, 40);
  assert.doesNotMatch(box.textContent, /2101234587/);
  assert.equal(pictures.length, 1);
});

test('a clear picture that has nothing to do with trains is not sent online', async () => {
  const web = site([]);
  const { used, buttons } = await share('Payment successful\nFrom 9876543210\nRef 4512367890', web.fetch);
  assert.equal(web.calls.ocr, 0);
  assert.deepEqual(used, []);
  assert.ok(buttons.every(button => !/\d/.test(button.textContent)), 'phone and reference numbers are not offered');
});

test('a clear form with a handwritten PNR is still read online', async () => {
  const web = site(['Train No 12046\n29.12.26\nPNR No 2101234567'], { 2101234567: mine });
  const { used } = await share('PNR No.\nTrain No.\nMobile No.', web.fetch);
  assert.deepEqual(used, ['2101234567']);
});

test('a file that cannot be opened says so', async () => {
  const { box } = await share('', offline, 90, false);
  assert.match(box.textContent, /Take a screenshot/);
});

test('a brief refusal by the online reader is waited out', async () => {
  const web = site([undefined, ticket('210-1234567')], { 2101234567: mine });
  const { used } = await share('faint print', web.fetch, 40);
  assert.equal(web.calls.ocr, 2);
  assert.deepEqual(used, ['2101234567']);
});

test('when the online reader stays busy the person is told, and can try again', async () => {
  const web = site([undefined, undefined, undefined, ticket('210-1234567')], { 2101234567: mine });
  const { used, buttons, box } = await share('faint print', web.fetch, 40);
  assert.deepEqual(used, []);
  assert.match(box.textContent, /busy right now/);
  await buttons.find(button => button.textContent === 'Try again').click();
  assert.deepEqual(used, ['2101234567']);
});

test('a picture that was already read three times is not read again', async () => {
  const sentTurns = [];
  const fetchOnline = async (url, options) => {
    if (url !== '/api/ocr') return new Response('{}', { status: 404 });
    const body = JSON.parse(options.body);
    assert.match(body.file, /^[0-9a-f]{64}$/);
    sentTurns.push(body.turn);
    return new Response(JSON.stringify({ text: 'smudge', readings: 3 }));
  };
  const { pictures } = await share('faint print', fetchOnline, 40);
  assert.deepEqual(sentTurns, [0]);
  assert.equal(pictures.length, 1);
});

test('when the day\'s allowance is used up the person is asked to type the PNR, not to try again', async () => {
  let asked = 0;
  const fetchOnline = async url => {
    if (url === '/api/ocr') asked += 1;
    return new Response(JSON.stringify({ usedUp: true }), { status: url === '/api/ocr' ? 429 : 404 });
  };
  const { box, buttons } = await share('faint print', fetchOnline, 40);
  assert.equal(asked, 1);
  assert.match(box.textContent, /limit for today/);
  assert.ok(!buttons.some(button => button.textContent === 'Try again'));
});
