// Finds PNR numbers in free text (WhatsApp messages, chat exports, OCR output).
// Pure function with no DOM use, so it is shared by the browser and the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PnrExtract = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // "PNR", "PNR No" or "P.N.R. No", also when a photo reading drops the N.
  const LABEL = '(?:PNR|P\\.\\s?(?:N\\.\\s?)?R\\.)(?:\\s*(?:NO|NUMBER|NUM)\\b)?\\.?\\s*[:#\\-–]?\\s*';
  const KEYWORD = new RegExp(LABEL + '$', 'i');

  // Returns unique PNR candidates, best first: [{ pnr, keyword }].
  // `keyword` is true when the number follows the words "PNR" / "PNR No".
  function extractPnrs(input) {
    // Drop Indian mobile numbers written with a country code so they are not mistaken for PNRs.
    const text = String(input || '')
      .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
      .replace(/\+\s*91[\s-]?\d{5}[\s-]?\d{5}/g, ' ');
    const found = new Map();

    // Digits may be grouped like "451-2345678" or "45 12345678" right after the PNR label.
    const labelled = new RegExp(LABEL + '((?:\\d[\\s-]?){10})(?!\\d)', 'gi');
    let match;
    while ((match = labelled.exec(text))) {
      const digits = match[1].replace(/\D/g, '');
      if (digits.length === 10) found.set(digits, { pnr: digits, keyword: true });
    }

    // Printed counter tickets show the PNR as "123-4567890", and a photo may lose the label.
    const ticket = /(?<![\d-])([1-9]\d{2})\s?-\s?(\d{7})(?![\d-])/g;
    while ((match = ticket.exec(text))) {
      const digits = match[1] + match[2];
      if (!found.has(digits)) found.set(digits, { pnr: digits, keyword: false });
    }

    // A printed counter ticket also carries phone numbers, and its PNR is always labelled or
    // written "123-4567890", so bare 10-digit numbers on it are ignored.
    const counterTicket = /CUM\s+RESERVATION|RESERVATION\s+TICKET/i.test(text);
    const plain = /(?<![\d.])\d{10}(?![\d]|\.\d)/g;
    while ((match = plain.exec(text))) {
      if (found.has(match[0])) continue;
      if (counterTicket && !KEYWORD.test(text.slice(Math.max(0, match.index - 14), match.index))) continue;
      found.set(match[0], { pnr: match[0], keyword: KEYWORD.test(text.slice(Math.max(0, match.index - 14), match.index)) });
    }

    return [...found.values()].sort((a, b) => Number(b.keyword) - Number(a.keyword));
  }

  // The PNR to fetch automatically, or null when the choice is ambiguous.
  function pickPnr(candidates) {
    const labelled = candidates.filter(c => c.keyword);
    if (labelled.length === 1) return labelled[0].pnr;
    if (!labelled.length && candidates.length === 1) return candidates[0].pnr;
    return null;
  }

  // True when the text shows a labelled or ticket-style PNR, not just some 10-digit number.
  function isCertain(text) {
    return extractPnrs(text).some(c => c.keyword) || /(?<![\d-])[1-9]\d{2}\s?-\s?\d{7}(?![\d-])/.test(text);
  }

  // Headings of the reservation system's PNR screen, which only read when the photo is upright.
  function isBookingScreen(text) {
    return /CHECK\s*PNR|PASSENGER\s*DETAILS|JOURNEY\s*DETAILS/i.test(text);
  }

  // A printed counter ticket: faint dot-matrix print, where one reading is not enough.
  function isCounterTicket(text) {
    return /CUM\s+RESERV|RESERVATION\s+TICKET|HAPPY\s+JOURNEY/i.test(text);
  }

  // Forms with one box per digit read as "210 1234567", "2 1 0 | 1 2 3 4 5 6 7" or one digit per
  // line. Only for pictures, where each number is then checked against its booking.
  // "98765 43210" is how mobile numbers are written, so it is left out.
  function boxedNumbers(input) {
    const text = String(input || '');
    const found = new Set();
    const collect = pattern => {
      for (const [run] of text.matchAll(pattern)) {
        const digits = run.replace(/\D/g, '');
        if (digits.length === 10 && digits[0] !== '0' && !/^\d{5}\D+\d{5}$/.test(run)) found.add(digits);
      }
    };
    collect(/(?<![\d.\/-])\d+(?:[ \t|_]+\d+)+(?![\d.\/-])/g); // on one line
    collect(/(?<![\d.\/-])\d{1,3}(?:[\s|_]+\d{1,3}(?!\d))+(?![\d.\/-])/g); // over several lines
    return [...found];
  }

  // Whether a clearly read document has to do with a train journey at all. An ID card or a
  // payment slip does not, so it need not be sent anywhere to look for a PNR.
  function isAboutTrain(text) {
    return /P\.?\s?N\.?\s?R\b|TRAIN|COACH|BERTH|JOURNEY|RESERVATION|RAILWAY|पीएनआर|गाड़ी|यात्रा|रेल/i.test(text);
  }

  // Whether the document's own text fits the booking found for a PNR. One misread digit leads
  // to someone else's booking, which is on another train. Two of these must be on the document:
  // the train number, the journey date, and a station or the train's name.
  function matchesBooking(input, booking) {
    const text = String(input || '').toUpperCase();
    const has = word => word && new RegExp('(?<![A-Z0-9])' + word.replace(/[^A-Z0-9 ]/g, '.') + '(?![A-Z0-9])').test(text);
    const train = /^\d{5}$/.test(booking.trainNumber || '') && has(booking.trainNumber);
    const [, day, month, year] = /^(\d{2})-(\d{2})-\d{2}(\d{2})$/.exec(booking.journeyDate || '') || [];
    const monthName = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][month - 1];
    // Counter tickets also print the departure without a year: "DEP 29-12 18:43".
    const sameDate = Boolean(day) && new RegExp(`(?<!\\d)${Number(day) < 10 ? '0?' : ''}${Number(day)}\\s?[-/. ]?\\s?${monthName}|`
      + `(?<!\\d)${day}\\s?[-/.]\\s?${month}(?:\\s?[-/.]\\s?(?:20)?${year}(?!\\d)|\\s+\\d{2}:\\d{2})`).test(text);
    const places = [booking.from, booking.to, booking.boarding].map(code => String(code || '').toUpperCase()).filter(code => code.length >= 3);
    const names = [booking.fromName, booking.toName, booking.trainName].join(' ').toUpperCase().split(/[^A-Z]+/)
      .filter(word => word.length >= 4 && !/^(EXPRESS|MAIL|SUPERFAST|SPECIAL|JUNCTION|CENTRAL|CITY|ROAD|WEST|EAST|NORTH|SOUTH|TERMINUS)$/.test(word));
    const place = [...places, ...names].some(has);
    return [train, sameDate, place].filter(Boolean).length >= 2;
  }

  return { extractPnrs, pickPnr, isCertain, isBookingScreen, isCounterTicket, matchesBooking, boxedNumbers, isAboutTrain };
});
