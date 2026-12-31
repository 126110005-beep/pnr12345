// Receives content shared to the installed app (for example from WhatsApp), finds the PNR
// in it, and hands it to the selected page. Images stay on this device.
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
        el.onerror = () => {
          delete scriptCache[src];
          reject(new Error('Could not load ' + src));
        };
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
  function ocrWorker() {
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
      const pending = ocrWorkerPromise;
      pending.catch(() => { if (ocrWorkerPromise === pending) ocrWorkerPromise = null; });
    }
    return ocrWorkerPromise;
  }

  async function recognize(source) {
    const worker = await ocrWorker();
    const { data } = await worker.recognize(source);
    return { text: data.text || '', confidence: data.confidence || 0 };
  }

  // A clear document takes a second or two; a photo of a screen can keep a phone busy for
  // much longer without a result, so the first look is stopped after `limit` milliseconds.
  async function glance(source, limit) {
    // The worker can stall during initialization if a first offline load is incomplete.
    const loading = ocrWorker();
    let startup;
    try {
      await Promise.race([loading, new Promise((_, reject) => {
        startup = setTimeout(() => reject(new Error('Reader startup timed out')), 15000);
      })]);
    } catch (error) {
      ocrWorkerPromise = null;
      loading.then(worker => worker.terminate()).catch(() => {});
      throw error;
    } finally { clearTimeout(startup); }
    let timer;
    const late = new Promise(resolve => { timer = setTimeout(resolve, limit, null); });
    const reading = recognize(source);
    const result = await Promise.race([reading, late]).finally(() => clearTimeout(timer));
    if (result) return result;
    const worker = await ocrWorker();
    ocrWorkerPromise = null; // a stopped worker cannot be used again
    worker.terminate();
    return { text: '', confidence: 0 };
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

  // The booking for a PNR: its details, null when there is none, undefined when unknown.
  const bookings = new Map();
  function bookingOf(pnr) {
    if (window.navigator?.onLine === false) return undefined;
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

  // The same file always has the same fingerprint, so a picture shared again is recognised.
  async function fingerprint(file) {
    try {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
      return [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('');
    } catch (error) {
      return undefined; // only the shortcut for repeated pictures is lost
    }
  }
  const MAX_BOOKING_CHECKS = 8;
  // A small first look tells a clear screenshot or e-ticket (confidence over 80 in tests) from a
  // photo (under 70). Photos cost a phone up to 10 seconds at full size and still gave no PNR.
  const FIRST_LOOK_SIDE = 1200;
  const CLEAR_DOCUMENT = 75;
  const FIRST_LOOK_MS = 5000;

  // Pictures whose number is not proven: { picture, suggestions }. The person decides on these.
  let unsure = [];

  // Collects what the readers say about one picture and proves numbers by their bookings.
  function newCase() {
    const texts = [];
    const votes = new Map(); // PNR -> how many readings gave it
    const likely = new Set(); // PNRs that are labelled, boxed or printed like a ticket's
    const checked = new Map(); // PNR -> its booking
    const asked = new Set(); // PNRs looked up, or being looked up
    const later = []; // lookups nothing has waited for yet
    const all = () => texts.join('\n');
    const showsTrain = text => /(?<![\d.-])\d{5}(?![\d.-])/.test(text);
    const matches = () => [...checked].filter(([, booking]) => booking && PnrExtract.matchesBooking(all(), booking)).map(([pnr]) => pnr);
    const lookUp = items => Promise.all(items
      .filter(({ pnr }) => !asked.has(pnr) && asked.size < MAX_BOOKING_CHECKS && asked.add(pnr))
      .map(async ({ pnr }) => checked.set(pnr, await bookingOf(pnr))));
    // On a form that also asks for a mobile number, an unlabelled number starting with 6 to 9
    // is most likely that one. It is looked up too, but nothing waits for the answer.
    const mobile = item => /MOB|PHONE|\bPH\b|\bMO\b/i.test(all()) && !likely.has(item.pnr) && /^[6-9]/.test(item.pnr);

    return {
      // Adds a reading and returns the PNRs proven so far.
      async add(text, quick) {
        texts.push(text);
        const found = PnrExtract.extractPnrs(text).slice(0, 5);
        const ticket = PnrExtract.isCounterTicket(all());
        for (const { pnr, keyword } of found) if (keyword || ticket) likely.add(pnr);
        for (const pnr of PnrExtract.boxedNumbers(text).slice(0, 2)) {
          if (!found.some(item => item.pnr === pnr)) found.push({ pnr, keyword: false });
          likely.add(pnr);
        }
        for (const { pnr } of found) votes.set(pnr, (votes.get(pnr) || 0) + 1);
        // A stray number in a quick first look without a train number is not worth a lookup.
        const readable = !quick || showsTrain(text);
        if (found.length && !quick) show('Checking the number against its booking…');
        await lookUp(found.filter(item => item.keyword));
        if (!matches().length && readable) await lookUp(found.filter(item => !item.keyword && !mobile(item)));
        if (!matches().length && readable) later.push(lookUp(found.filter(mobile)));
        return matches();
      },
      // Hears every lookup still open, including those of bare numbers skipped so far.
      async settle() {
        later.push(lookUp([...votes.keys()].map(pnr => ({ pnr }))));
        await Promise.all(later);
        return matches();
      },
      // More readings cannot prove anything: bookings are out of reach, or the picture names no
      // train and two readings already agree.
      hopeless() {
        const [best] = this.suggestions();
        if (!best) return false;
        return checked.get(best) === undefined && checked.has(best) || (votes.get(best) >= 2 && !showsTrain(all()));
      },
      alreadyRead(pnr) { return votes.has(pnr); },
      // The likeliest unproven PNRs. One whose booking is on another train is left out, and so is
      // a bare number without any booking: on a payment slip that is a phone or reference number.
      suggestions() {
        return [...votes.keys()]
          .filter(pnr => likely.has(pnr) || (checked.has(pnr) && checked.get(pnr) !== null))
          .filter(pnr => !mobile({ pnr }) && !(checked.get(pnr) && showsTrain(all())))
          .sort((a, b) => likely.has(b) - likely.has(a) || votes.get(b) - votes.get(a))
          .slice(0, 2);
      },
    };
  }

  const asText = pnrs => pnrs.map(pnr => 'PNR ' + pnr).join('\n');

  // Keep only verified numbers for duplicate files in this page, never ticket images or text.
  const verified = new Map();

  function enhanced(source) {
    const copy = shrunk(source, 1600);
    const ctx = copy.getContext('2d');
    const pixels = ctx.getImageData(0, 0, copy.width, copy.height);
    const data = pixels.data;
    // Stretch the contrast of faint print and remove colour noise.
    for (let i = 0; i < data.length; i += 4) {
      const grey = (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
      data[i] = data[i + 1] = data[i + 2] = (grey - 160) * 1.7 + 160;
    }
    ctx.putImageData(pixels, 0, 0);
    return copy;
  }

  async function readPicture(canvas, original, thorough, id) {
    if (id && verified.has(id)) return verified.get(id);
    const file = newCase();
    const keep = numbers => {
      const text = asText(numbers);
      if (id) {
        if (verified.size >= 25) verified.delete(verified.keys().next().value);
        verified.set(id, text);
      }
      return text;
    };
    let filtered;
    let train = false;
    try {
      const look = await glance(shrunk(canvas, FIRST_LOOK_SIDE), FIRST_LOOK_MS);
      let sure = await file.add(look.text, true);
      if (sure.length) return keep(sure);
      train = PnrExtract.isAboutTrain(look.text);
      if (thorough && ocrWorkerPromise && !file.hopeless()) {
        // Clear documents benefit from small print at full resolution. Faint photos
        // benefit from contrast first. Bound the time even on noisy phone photos.
        const clear = look.confidence >= CLEAR_DOCUMENT;
        for (const enhance of [!clear, clear]) {
          if (enhance) filtered = enhanced(canvas);
          const source = enhance ? filtered : canvas;
          const { text } = await glance(source, FIRST_LOOK_MS);
          train ||= PnrExtract.isAboutTrain(text);
          sure = await file.add(text, false);
          if (sure.length) return keep(sure);
          if (!ocrWorkerPromise || file.hopeless() || (clear && !train)) break;
        }
      }
    } catch (error) {
      // Missing OCR assets on the first offline visit must still leave the photo usable.
      console.warn('Local text recognition unavailable', error.name);
    }
    const proven = await file.settle();
    if (proven.length) return keep(proven);
    const suggestions = file.suggestions();
    if (thorough && !suggestions.length && window.TicketDigits && (train || canvas.width >= canvas.height * 3)) {
      try {
        const digits = await window.TicketDigits.suggest(filtered || enhanced(canvas));
        if (digits && !file.alreadyRead(digits)) suggestions.push(digits);
      } catch { /* Offline without the model: keep manual entry available. */ }
    }
    if ((thorough || suggestions.length) && unsure.length < 6) {
      unsure.push({ picture: shrunk(original, 1800), suggestions });
    }
    return '';
  }

  async function imageText(file, thorough) {
    // Phone screenshots are large; shrinking keeps OCR fast without hurting ticket text.
    const id = thorough ? await fingerprint(file) : undefined;
    if (id && verified.has(id)) return verified.get(id);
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
    try {
      return await readPicture(canvas, bitmap, thorough, id);
    } finally { if (bitmap.close) bitmap.close(); }
  }

  async function pdfText(file) {
    const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
    try {
      return await readPages(await task.promise, file);
    } finally {
      await task.destroy();
    }
  }

  async function readPages(pdf, file) {
    let out = '';
    const pages = Math.min(pdf.numPages, MAX_PDF_PAGES);
    for (let n = 1; n <= pages; n += 1) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      out += content.items.map(item => item.str).join(' ') + '\n';
    }
    if (PnrExtract.extractPnrs(out).length) return out;
    const id = await fingerprint(file);

    // Scanned PDF, or a text layer without the PNR: render the pages and read them with OCR.
    for (let n = 1; n <= pages; n += 1) {
      const page = await pdf.getPage(n);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 2200 / Math.max(size.width, size.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      out += '\n' + await readPicture(canvas, canvas, true, id && `${id}-${n}`);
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
    // Limit chat export pictures to the quick pass.
    if (type.startsWith('image/') || IMAGE_EXT.test(name)) return imageText(file, depth === 0);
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

  // What the page did with the PNR, to finish the sentence "PNR ... was found".
  let outcome = 'and the form is filled below. Check every field.';

  // `filled` is false when the lookup failed, so success is not claimed.
  function report(pnr, filled, how) {
    if (filled === false) show(`PNR ${pnr} was read, but its details could not be fetched. See the message under the PNR box.`, 'bad');
    else show(`PNR ${pnr} ${how} ${outcome}`, 'ok');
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

  const spaced = pnr => `${pnr.slice(0, 3)} ${pnr.slice(3, 6)} ${pnr.slice(6)}`;

  // Shows each unproven picture with the likeliest number to confirm, or to type it from.
  // A number is never used without that tap: one wrong digit is a stranger's booking.
  function showUnsure(items, useCandidate) {
    const suggested = items.some(item => item.suggestions.length);
    const box = show(suggested
      ? 'Is this the PNR on your picture? Compare every digit, then tap the number.'
      : 'No PNR could be read. Type it from your picture below.', suggested ? '' : 'bad');
    if (!box) return;
    const button = (text, onClick) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'share-choice';
      el.textContent = text;
      el.addEventListener('click', onClick);
      return el;
    };
    const use = (pnr, how) => {
      show(`Using PNR ${pnr}. Fetching details…`, 'ok');
      return Promise.resolve(useCandidate(pnr)).then(filled => report(pnr, filled, how));
    };
    for (const item of items.slice(0, 6)) {
      for (const pnr of item.suggestions) {
        const el = button(spaced(pnr), () => use(pnr, 'selected'));
        el.className = 'share-choice share-suggest';
        box.append(el);
      }
      const canvas = document.createElement('canvas');
      canvas.className = 'share-picture';
      let degrees = 0;
      const draw = () => {
        const picture = turned(item.picture, degrees);
        canvas.width = picture.width;
        canvas.height = picture.height;
        canvas.getContext('2d').drawImage(picture, 0, 0);
      };
      draw();
      box.append(canvas, button('Turn picture', () => { degrees = (degrees + 90) % 360; draw(); }));
    }
  }

  function bindPicker(useCandidate, done) {
    const button = document.getElementById('scanTicket');
    const input = document.getElementById('ticketFile');
    button.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const file = input.files[0];
      input.value = '';
      if (file) run(useCandidate, done, file);
    });
  }

  async function run(useCandidate, done, selectedFile) {
    const picker = document.getElementById('scanTicket');
    if (picker) picker.disabled = true;
    if (done) outcome = done;
    show('Reading the shared content for a PNR…');
    unsure = [];
    bookings.clear();
    let unopened = 0;
    try {
      const inbox = selectedFile ? { text: '', files: [selectedFile] } : await readInbox();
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
          unopened += 1;
        }
      }
      if (ocrWorkerPromise) {
        ocrWorkerPromise.then(w => w.terminate()).catch(() => {});
        ocrWorkerPromise = null; // trying again may need a new one
      }

      if (PnrExtract.extractPnrs(text).length) await analyze(text, useCandidate);
      else if (unsure.length) showUnsure(unsure, useCandidate);
      else if (unopened) show('This file could not be opened. Take a screenshot of it and share that instead.', 'bad');
      else await analyze(text, useCandidate);
    } catch (error) {
      console.error('Share import failed:', error);
      show('The shared content could not be read. Type the PNR manually below.', 'bad');
    } finally {
      if (picker) picker.disabled = false;
    }
  }

  window.ShareImport = { bindPicker, run, analyze, show, fileText, glance };
})();
