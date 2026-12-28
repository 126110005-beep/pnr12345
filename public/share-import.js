// Receives content shared to the installed app (for example from WhatsApp), finds the PNR
// in it, and hands it to the requisition form. Files are read in the browser. Only a picture
// the first reader cannot read is sent (through this site) to OCR.space; see the privacy page.
(() => {
  const INBOX_CACHE = 'pnr-share-inbox';
  const MAX_FILE_BYTES = 25 * 1024 * 1024;
  const MAX_ZIP_ENTRIES = 25;
  const MAX_PDF_PAGES = 5;
  const IMAGE_EXT = /\.(jpe?g|png|webp|bmp|gif)$/i;

  const scriptCache = {};
  function loadScript(src) {
    if (!scriptCache[src]) {
      scriptCache[src] = new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        el.onload = resolve;
        el.onerror = () => reject(new Error('Could not load ' + src));
        document.head.appendChild(el);
      });
    }
    return scriptCache[src];
  }

  /* ---------- Reading what the service worker stored ---------- */
  async function readInbox() {
    if (!('caches' in window)) return null;
    const cache = await caches.open(INBOX_CACHE);
    const metaResponse = await cache.match('/__share/meta');
    if (!metaResponse) return null;
    const meta = await metaResponse.json();
    const files = [];
    for (let i = 0; i < (meta.files || []).length; i += 1) {
      const response = await cache.match('/__share/file/' + i);
      if (!response) continue;
      const blob = await response.blob();
      files.push(new File([blob], meta.files[i].name || 'shared-file', { type: meta.files[i].type || blob.type }));
    }
    await caches.delete(INBOX_CACHE);
    return { text: [meta.title, meta.text, meta.url].filter(Boolean).join('\n'), files };
  }

  /* ---------- Per-type text extraction ---------- */
  let ocrWorkerPromise;
  async function ocrWorker() {
    if (!ocrWorkerPromise) {
      ocrWorkerPromise = (async () => {
        await loadScript('/vendor/tesseract/tesseract.min.js');
        return Tesseract.createWorker('eng', 1, {
          workerPath: '/vendor/tesseract/worker.min.js',
          corePath: '/vendor/tesseract/',
          langPath: '/vendor/tesseract/lang',
          gzip: true,
        });
      })();
      ocrWorkerPromise.catch(() => { ocrWorkerPromise = null; });
    }
    return ocrWorkerPromise;
  }

  async function recognize(source) {
    const worker = await ocrWorker();
    const { data } = await worker.recognize(source);
    return { text: data.text || '', confidence: data.confidence || 0 };
  }

  const ocr = async source => (await recognize(source)).text;

  // A clear document takes a second or two; a photo of a screen can keep a phone busy for
  // much longer without a result, so the first look is stopped after `limit` milliseconds.
  async function glance(source, limit) {
    await ocrWorker(); // loading does not count
    let timer;
    const late = new Promise(resolve => { timer = setTimeout(resolve, limit, null); });
    const reading = recognize(source);
    reading.catch(() => {});
    const result = await Promise.race([reading, late]);
    clearTimeout(timer);
    if (result) return result;
    const worker = await ocrWorker();
    ocrWorkerPromise = null; // a stopped worker cannot be used again
    worker.terminate();
    return { text: '', confidence: 0 };
  }

  // Ticket photos are often sideways, so turn the picture until a PNR can be read.
  async function readTurned(readAt, turns = [0, 270, 90, 180], done = text => PnrExtract.isCertain(text)) {
    const texts = [];
    for (const degrees of turns) {
      const text = await readAt(degrees);
      if (done(text)) return text;
      texts.push(text);
    }
    return texts.join('\n');
  }

  // A copy at most `side` pixels long. Phones shrink crudely by default, which breaks up digits.
  function shrunk(source, side) {
    const scale = Math.min(1, side / Math.max(source.width, source.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(source.width * scale);
    canvas.height = Math.round(source.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function turned(source, degrees) {
    if (!degrees) return source;
    const sideways = degrees % 180 !== 0;
    const canvas = document.createElement('canvas');
    canvas.width = sideways ? source.height : source.width;
    canvas.height = sideways ? source.width : source.height;
    const ctx = canvas.getContext('2d');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(degrees * Math.PI / 180);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
    return canvas;
  }

  // PaddleOCR reads faint print, screen photos and much handwriting that the first reader
  // cannot. It is large, so it is only fetched when the first reader finds no PNR.
  let paddlePromise;
  function paddle() {
    if (!paddlePromise) {
      paddlePromise = (async () => {
        const { PaddleOCR } = await import('/vendor/paddle/index.mjs');
        return PaddleOCR.create({
          worker: true,
          textDetectionModelName: 'PP-OCRv6_small_det',
          textDetectionModelAsset: { url: '/vendor/paddle/models/PP-OCRv6_small_det.tar' },
          textRecognitionModelName: 'PP-OCRv6_small_rec',
          textRecognitionModelAsset: { url: '/vendor/paddle/models/PP-OCRv6_small_rec.tar' },
          ortOptions: { backend: 'auto', wasmPaths: '/vendor/paddle/' }, // the graphics chip when there is one
        });
      })();
      paddlePromise.catch(() => { paddlePromise = null; });
    }
    return paddlePromise;
  }

  // Phones read a smaller picture much sooner, and it is still enough for a PNR.
  const SECOND_READER_SIDE = 1400;

  // The second reader's text, or null when it cannot be used (for example offline the first
  // time). `enough` is asked after each turn of the picture whether to stop.
  async function readHarder(source, enough) {
    show('Reading more carefully. The first time downloads about 70 MB, so please wait…');
    try {
      const engine = await paddle();
      const small = shrunk(source, SECOND_READER_SIDE);
      const texts = [];
      for (const degrees of [0, 270, 90, 180]) {
        const [result] = await engine.predict(turned(small, degrees));
        texts.push(result.items.map(item => item.text).join('\n'));
        if (await enough(texts[texts.length - 1])) return texts[texts.length - 1];
      }
      return texts.join('\n');
    } catch (error) {
      console.error('Could not use the second reader:', error);
      return null;
    }
  }

  // OCR.space takes about a second. A JPEG small enough for the server goes through /api/ocr.
  function asJpeg(source, side) {
    const canvas = shrunk(source, side);
    let data = '';
    for (const quality of [0.9, 0.8, 0.7, 0.55, 0.4]) {
      data = canvas.toDataURL('image/jpeg', quality);
      if (data.length <= 450000) break;
    }
    return data;
  }

  // { text } from the online reader, or { stop } when asking again would not help.
  async function readOnline(source, side) {
    try {
      const response = await fetch('/api/ocr', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ image: asJpeg(source, side) }),
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok) return { text: (await response.json()).text || '' };
      return { text: '', stop: response.status === 503 || response.status === 429 };
    } catch (error) {
      console.error('Online reading failed:', error);
      return { text: '', stop: error.name !== 'TimeoutError' };
    }
  }

  // The booking for a PNR: its details, null when there is none, undefined when unknown.
  const bookings = new Map();
  function bookingOf(pnr) {
    if (!bookings.has(pnr)) {
      bookings.set(pnr, (async () => {
        try {
          const response = await fetch('/api/pnr/' + pnr, { signal: AbortSignal.timeout(15000) });
          if (response.ok) return await response.json();
          if (response.status === 404) return null;
        } catch { /* offline or busy: unknown */ }
        bookings.delete(pnr);
        return undefined;
      })());
    }
    return bookings.get(pnr);
  }

  // The same picture misread at one size is often right at another, so up to three are tried.
  const ONLINE_SIDES = [1800, 1000, 1300];
  const MAX_BOOKING_CHECKS = 8;
  // A small first look tells a clear screenshot or e-ticket (confidence over 80 in tests) from a
  // photo (under 70). Photos cost a phone up to 10 seconds at full size and still gave no PNR.
  const FIRST_LOOK_SIDE = 1200;
  const CLEAR_DOCUMENT = 75;
  const FIRST_LOOK_MS = 5000;

  // Reads one picture. Every number read is checked against its booking: the train printed on
  // the document must be the booking's train. The order is the reader on the device, then
  // OCR.space, then PaddleOCR on the device. Without proof, only two different readers giving
  // the same number are believed; otherwise '' is returned and the picture is shown instead.
  async function readPicture(canvas, original = canvas) {
    const texts = [];
    const readers = new Map(); // PNR -> which readers gave it
    const checked = new Map(); // PNR -> its booking
    const asked = new Set(); // PNRs looked up, or being looked up
    const later = []; // lookups nothing has waited for yet
    const isTicket = () => PnrExtract.isCounterTicket(texts.join('\n'));
    const asText = pnrs => pnrs.map(pnr => 'PNR ' + pnr).join('\n');

    async function proven(reader, text) {
      texts.push(text);
      const found = PnrExtract.extractPnrs(text).slice(0, 5);
      for (const pnr of PnrExtract.boxedNumbers(text).slice(0, 2)) {
        if (!found.some(item => item.pnr === pnr)) found.push({ pnr, keyword: false, boxed: true });
      }
      for (const { pnr } of found) readers.set(pnr, (readers.get(pnr) || new Set()).add(reader));
      const all = texts.join('\n');
      const matches = () => [...checked].filter(([, booking]) => booking && PnrExtract.matchesBooking(all, booking)).map(([pnr]) => pnr);
      const lookUp = items => Promise.all(items
        .filter(({ pnr }) => !asked.has(pnr) && asked.size < MAX_BOOKING_CHECKS && asked.add(pnr))
        .map(async ({ pnr }) => checked.set(pnr, await bookingOf(pnr))));
      // On a form that also asks for a mobile number, an unlabelled number starting with 6 to 9
      // is most likely that one. It is looked up too, but nothing waits for the answer.
      const asksMobile = /MOB|PHONE|\bPH\b|\bMO\b/i.test(all);
      const mobile = item => asksMobile && !item.keyword && !item.boxed && /^[6-9]/.test(item.pnr) && !PnrExtract.isCounterTicket(all);
      // A stray number in a first reading that shows no train number is not worth a lookup.
      const readable = reader !== 'first' || /(?<![\d.-])\d{5}(?![\d.-])/.test(text);
      if (found.length && reader !== 'first') show('Checking the number against its booking…');
      await lookUp(found.filter(item => item.keyword));
      if (!matches().length && readable) await lookUp(found.filter(item => !item.keyword && !mobile(item)));
      if (!matches().length && readable) later.push(lookUp(found.filter(mobile)));
      return matches();
    }
    const agreed = () => [...readers].filter(([, by]) => by.size > 1 && (!isTicket() || by.has('device'))).map(([pnr]) => pnr);

    const look = await glance(shrunk(canvas, FIRST_LOOK_SIDE), FIRST_LOOK_MS);
    let sure = await proven('first', look.text);
    if (sure.length) return asText(sure);
    if (look.confidence >= CLEAR_DOCUMENT) {
      // Small print can be misread in the first look, so only the full-size reading is trusted:
      // there a labelled PNR (a message or an e-ticket) is enough by itself, except on a ticket.
      const full = await ocr(canvas);
      sure = await proven('first', full);
      if (sure.length) return asText(sure);
      if (PnrExtract.extractPnrs(full).some(found => found.keyword) && !isTicket()) return full;
    }

    for (const side of ONLINE_SIDES) {
      show('Reading online. The picture is sent to OCR.space…');
      const { text, stop } = await readOnline(original, side);
      sure = await proven('online', text);
      if (!sure.length) sure = agreed();
      if (sure.length) return asText(sure);
      // Bookings cannot be looked up at the moment, so more readings would prove nothing.
      const pick = PnrExtract.pickPnr(PnrExtract.extractPnrs(text));
      if (pick && !isTicket() && checked.has(pick) && checked.get(pick) === undefined) return asText([pick]);
      if (stop) break;
    }

    // Before the slow reader starts, hear the lookups that were left running.
    await Promise.all(later);
    sure = await proven('online', '');
    if (sure.length) return asText(sure);

    const device = await readHarder(original, async text => {
      sure = await proven('device', text);
      if (!sure.length) sure = agreed();
      return sure.length > 0 || PnrExtract.isCertain(text);
    });
    if (sure.length) return asText(sure);
    if (device === null) {
      // Neither better reader can run (offline the first time): turn for the first one.
      const text = await readTurned(degrees => ocr(turned(canvas, degrees)));
      sure = await proven('first', text);
      return sure.length ? asText(sure) : (isTicket() ? '' : text);
    }
    // On its own it is believed only while no booking contradicts it.
    const pick = PnrExtract.pickPnr(PnrExtract.extractPnrs(device));
    return pick && !checked.get(pick) ? asText([pick]) : '';
  }

  async function imageText(file, turns) {
    // Phone screenshots are large; shrinking keeps OCR fast without hurting ticket text.
    const bitmap = await createImageBitmap(file);
    // Small photos (WhatsApp compresses them) are enlarged, which reads printed text better.
    const scale = Math.min(2, 2200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // Pictures inside a chat export are only read on the device, to keep a large export quick.
    if (turns) return readTurned(degrees => ocr(turned(canvas, degrees)), turns);
    // The better readers get the photo as it was taken: enlarging it first caused misread digits.
    try { return await readPicture(canvas, bitmap); } finally { if (bitmap.close) bitmap.close(); }
  }

  async function pdfText(file) {
    const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let out = '';
    const pages = Math.min(pdf.numPages, MAX_PDF_PAGES);
    for (let n = 1; n <= pages; n += 1) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      out += content.items.map(item => item.str).join(' ') + '\n';
    }
    if (PnrExtract.extractPnrs(out).length) return out;

    // Scanned PDF, or a text layer without the PNR: render the pages and read them with OCR.
    for (let n = 1; n <= pages; n += 1) {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      out += '\n' + await readPicture(canvas);
    }
    return out;
  }

  // Minimal ZIP reader (WhatsApp chat exports are .zip files holding _chat.txt and media).
  async function zipEntries(file) {
    const buffer = await file.arrayBuffer();
    const view = new DataView(buffer);
    let eocd = -1;
    for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i -= 1) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('This ZIP file could not be read.');
    const count = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);
    const decoder = new TextDecoder();
    const entries = [];
    for (let i = 0; i < count && entries.length < MAX_ZIP_ENTRIES; i += 1) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const name = decoder.decode(new Uint8Array(buffer, offset + 46, nameLength));
      offset += 46 + nameLength + extraLength + commentLength;
      if (name.endsWith('/') || !/\.(txt|pdf|jpe?g|png|webp)$/i.test(name)) continue;

      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const raw = new Uint8Array(buffer, start, compressedSize);
      let bytes;
      if (method === 0) bytes = raw;
      else if (method === 8 && 'DecompressionStream' in window) {
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } else continue;
      entries.push(new File([bytes], name.split('/').pop()));
    }
    return entries;
  }

  async function fileText(file, depth = 0) {
    if (file.size > MAX_FILE_BYTES) return '';
    const name = file.name || '';
    const type = file.type || '';
    if (type.startsWith('text/') || /\.txt$/i.test(name)) return file.text();
    if (type === 'application/pdf' || /\.pdf$/i.test(name)) return pdfText(file);
    if (type.startsWith('image/') || IMAGE_EXT.test(name)) // Pictures inside a chat export are only read upright, to keep a large export quick.
      return imageText(file, depth ? [0] : undefined);
    if (depth === 0 && (/zip/.test(type) || /\.zip$/i.test(name))) {
      let out = '';
      for (const entry of await zipEntries(file)) out += '\n' + await fileText(entry, 1);
      return out;
    }
    return '';
  }

  /* ---------- Putting the result on the page ---------- */
  function panel() {
    return document.getElementById('shareImport');
  }

  function show(message, kind) {
    const box = panel();
    if (!box) return null;
    box.hidden = false;
    box.className = 'share-import no-print' + (kind ? ' ' + kind : '');
    box.textContent = message;
    return box;
  }

  function showChoices(candidates, onPick) {
    const box = show('Several numbers were found in the shared content. Choose the PNR:');
    candidates.slice(0, 8).forEach(c => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'share-choice';
      button.textContent = c.pnr + (c.keyword ? ' (labelled PNR)' : '');
      button.addEventListener('click', () => onPick(c.pnr));
      box.appendChild(button);
    });
  }

  // `filled` is false when the lookup failed, so success is not claimed.
  function report(pnr, filled, how) {
    if (filled === false) show(`PNR ${pnr} was read, but its details could not be fetched. See the message under the PNR box.`, 'bad');
    else show(`PNR ${pnr} ${how} and the form is filled below. Check every field.`, 'ok');
  }

  // Finds the PNR in plain text (shared or pasted) and passes it on; asks when ambiguous.
  async function analyze(text, useCandidate) {
    const candidates = PnrExtract.extractPnrs(text);
    if (!candidates.length) {
      show('No 10-digit PNR was found in that content. Type the PNR manually below.', 'bad');
      return;
    }
    const chosen = PnrExtract.pickPnr(candidates);
    if (chosen) {
      show(`Found PNR ${chosen}. Fetching details…`, 'ok');
      report(chosen, await useCandidate(chosen), 'was found');
    } else {
      showChoices(candidates, pnr => {
        show(`Using PNR ${pnr}. Fetching details…`, 'ok');
        Promise.resolve(useCandidate(pnr)).then(filled => report(pnr, filled, 'selected'));
      });
    }
  }

  // When no PNR can be read (handwriting, faint print, a photo of a screen), show the
  // picture so it can be typed from there. Guessing a digit would fetch a stranger's booking.
  async function showPictures(files) {
    const box = show('No PNR could be read. Type it from your picture below.', 'bad');
    if (!box) return;
    for (const file of files.slice(0, 6)) {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.className = 'share-picture';
      let degrees = 0;
      const draw = () => {
        const picture = turned(bitmap, degrees);
        canvas.width = picture.width;
        canvas.height = picture.height;
        canvas.getContext('2d').drawImage(picture, 0, 0);
      };
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'share-choice';
      button.textContent = 'Turn picture';
      button.addEventListener('click', () => { degrees = (degrees + 90) % 360; draw(); });
      draw();
      box.append(canvas, button);
    }
  }

  async function run(useCandidate) {
    show('Reading the shared content for a PNR…');
    try {
      const inbox = await readInbox();
      if (!inbox) {
        show('Nothing was received. Share a message, screenshot, PDF or chat export from WhatsApp to this app.', 'bad');
        return;
      }

      let text = inbox.text;
      for (const file of inbox.files) {
        show(`Reading ${file.name || 'shared file'}…`);
        try {
          text += '\n' + await fileText(file);
        } catch (error) {
          console.error('Could not read shared file:', error);
        }
      }
      if (ocrWorkerPromise) ocrWorkerPromise.then(w => w.terminate()).catch(() => {});

      await analyze(text, useCandidate);
      const pictures = inbox.files.filter(file => file.type.startsWith('image/') || IMAGE_EXT.test(file.name));
      if (pictures.length && !PnrExtract.extractPnrs(text).length) await showPictures(pictures);
    } catch (error) {
      console.error('Share import failed:', error);
      show('The shared content could not be read. Type the PNR manually below.', 'bad');
    }
  }

  window.ShareImport = { run, analyze, show, fileText, readTurned, glance };
})();
