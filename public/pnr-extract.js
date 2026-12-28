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

  return { extractPnrs, pickPnr, isCertain, isBookingScreen, isCounterTicket };
});
