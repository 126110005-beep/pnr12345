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

  async function ocr(source) {
    const worker = await ocrWorker();
    const { data } = await worker.recognize(source);
    return data.text || '';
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
  // time). `seen` is true when the first reader saw an unlabelled number.
  async function readHarder(source, seen) {
    show('Reading more carefully. The first time downloads about 70 MB, so please wait…');
    try {
      const engine = await paddle();
      const scale = Math.min(1, SECOND_READER_SIDE / Math.max(source.width, source.height));
      const small = document.createElement('canvas');
      small.width = Math.round(source.width * scale);
      small.height = Math.round(source.height * scale);
      small.getContext('2d').drawImage(source, 0, 0, small.width, small.height);
      return await readTurned(async degrees => {
        const [result] = await engine.predict(turned(small, degrees));
        return result.items.map(item => item.text).join('\n');
      }, undefined, text => PnrExtract.isCertain(text)
        || ((seen || PnrExtract.isBookingScreen(text)) && PnrExtract.extractPnrs(text).length > 0));
    } catch (error) {
      console.error('Could not use the second reader:', error);
      return null;
    }
  }

  // OCR.space takes seconds. A JPEG small enough for the server is sent through /api/ocr.
  function asJpeg(source) {
    let side = 1800;
    let data = '';
    do {
      const scale = Math.min(1, side / Math.max(source.width, source.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(source.width * scale);
      canvas.height = Math.round(source.height * scale);
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      data = canvas.toDataURL('image/jpeg', 0.82);
      side = Math.round(side * 0.8);
    } while (data.length > 450000 && side > 600);
    return data;
  }

  // The online reading, or null when it cannot be used (offline, limit reached, not set up).
  // Engine 2 is the quick one; engine 3, which reads handwriting, is used if that finds nothing.
  // Engine 2 has misread a digit of a counter ticket, so there both must give the same PNR;
  // false means they did not, and neither reading may be used.
  async function readOnline(source, seen) {
    show('Reading online. The picture is sent to OCR.space…');
    const settled = text => PnrExtract.isCertain(text)
      || ((seen || PnrExtract.isBookingScreen(text)) && PnrExtract.extractPnrs(text).length > 0);
    const image = asJpeg(source);
    const pnrOf = text => PnrExtract.pickPnr(PnrExtract.extractPnrs(text));
    let found = null;
    let ticketText = null;
    for (const engine of [2, 3]) {
      try {
        const response = await fetch('/api/ocr', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ image, engine }),
        });
        if (!response.ok) throw new Error('status ' + response.status);
        const { text } = await response.json();
        if (ticketText !== null) return pnrOf(text) && pnrOf(text) === pnrOf(ticketText) ? ticketText : false;
        if (PnrExtract.isCounterTicket(text)) { ticketText = text; continue; }
        if (settled(text)) return text;
        if (found === null || PnrExtract.extractPnrs(text).length) found = text;
      } catch (error) {
        console.error('Online reading failed:', error);
        break;
      }
    }
    // A counter ticket without its second reading is not trusted either.
    return ticketText !== null ? false : found;
  }

  // One quick upright reading, then OCR.space. The on-device second reader is the fallback
  // for when the online one cannot be used.
  async function readPicture(canvas) {
    const first = await ocr(canvas);
    if (PnrExtract.isCertain(first)) return first;
    const seen = PnrExtract.extractPnrs(first).length > 0;
    let better = await readOnline(canvas, seen);
    if (better === false) {
      // The on-device reader decides. If it cannot run, show the picture rather than guess.
      const sure = await readHarder(canvas, false);
      return sure || '';
    }
    if (better === null) better = await readHarder(canvas, seen);
    if (better === null) return readTurned(async degrees => degrees ? ocr(turned(canvas, degrees)) : first);
    return PnrExtract.extractPnrs(better).length ? better : first + '\n' + better;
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
    bitmap.close && bitmap.close();
    // Pictures inside a chat export are not worth the slower second reading.
    return turns ? readTurned(degrees => ocr(turned(canvas, degrees)), turns) : readPicture(canvas);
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

  window.ShareImport = { run, analyze, show, fileText, readTurned };
})();
