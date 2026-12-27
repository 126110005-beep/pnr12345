// Finds PNR numbers in free text (WhatsApp messages, chat exports, OCR output).
// Pure function with no DOM use, so it is shared by the browser and the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PnrExtract = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const KEYWORD = /PNR(?:\s*(?:NO|NUMBER|NUM)\b)?\.?\s*[:#\-–]?\s*$/i;

  // Returns unique PNR candidates, best first: [{ pnr, keyword }].
  // `keyword` is true when the number follows the words "PNR" / "PNR No".
  function extractPnrs(input) {
    // Drop Indian mobile numbers written with a country code so they are not mistaken for PNRs.
    const text = String(input || '')
      .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
      .replace(/\+\s*91[\s-]?\d{5}[\s-]?\d{5}/g, ' ');
    const found = new Map();

    // Digits may be grouped like "451-2345678" or "45 12345678" right after the PNR label.
    const labelled = /PNR(?:\s*(?:NO|NUMBER|NUM)\b)?\.?\s*[:#\-–]?\s*((?:\d[\s-]?){10})(?!\d)/gi;
    let match;
    while ((match = labelled.exec(text))) {
      const digits = match[1].replace(/\D/g, '');
      if (digits.length === 10) found.set(digits, { pnr: digits, keyword: true });
    }

    const plain = /(?<![\d.])\d{10}(?![\d]|\.\d)/g;
    while ((match = plain.exec(text))) {
      if (found.has(match[0])) continue;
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

  return { extractPnrs, pickPnr };
});
