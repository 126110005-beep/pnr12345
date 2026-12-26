// prediction.js — waitlist confirmation probability estimates.
//
// A transparent heuristic model (no external API, no training data required):
// it combines the current waitlist position, the journey horizon, the
// historical snapshot trend for this PNR (from Turso), and coarse journey
// features (train type, distance). It is an estimate to help planning, not a
// guarantee — the UI always labels it as such.

const TRAIN_TYPE_FACTORS = {
  // Premium/high-demand trains tend to clear waitlists faster.
  SHATABDI: 1.25,
  RAJDHANI: 1.2,
  DURONTO: 1.15,
  SHATABDI_EXPRESS: 1.25,
  RAJDHANI_EXPRESS: 1.2,
  SUPERFAST: 1.0,
  EXPRESS: 0.95,
  MAIL: 0.9,
  PASSENGER: 0.75,
  INTERCITY: 0.9,
};

function trainTypeFactor(trainName) {
  const name = String(trainName || '').toUpperCase();
  for (const [key, factor] of Object.entries(TRAIN_TYPE_FACTORS)) {
    if (name.includes(key)) return factor;
  }
  return 1.0;
}

function classFactor(travelClass) {
  // Fewer berths in premium classes means waitlists move in smaller steps;
  // AC classes historically have higher confirmation pressure.
  const cls = String(travelClass || '').toUpperCase();
  if (cls.startsWith('1A') || cls.startsWith('2A')) return 1.1;
  if (cls.startsWith('3A')) return 1.05;
  if (cls.startsWith('CC') || cls.startsWith('EC')) return 1.0;
  if (cls.startsWith('SL')) return 0.9;
  if (cls.startsWith('2S')) return 0.85;
  return 1.0;
}

function parseWlPosition(status) {
  const text = String(status || '').toUpperCase();
  const match = /(?:^|[^\d])(\d{1,4})(?:[^\d]|$)/.exec(text);
  if (!match) return null;
  const position = Number(match[1]);
  if (!Number.isFinite(position) || position <= 0) return null;
  return position;
}

function isConfirmed(status) {
  return /^\s*(?:CNF|CONFIRMED)(?:\b|\/)/i.test(String(status || ''));
}

function isRacing(status) {
  return /^\s*RAC(?:\b|\/)/i.test(String(status || ''));
}

function daysUntilJourney(value) {
  const text = String(value || '').trim();
  let year, month, day, match;
  if ((match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(text))) {
    day = Number(match[1]); month = Number(match[2]); year = Number(match[3]);
  } else if ((match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text))) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  } else {
    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return null;
    year = parsed.getFullYear(); month = parsed.getMonth() + 1; day = parsed.getDate();
  }
  const target = new Date(year, month - 1, day);
  if (target.getFullYear() !== year || target.getMonth() !== month - 1 || target.getDate() !== day) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

// Converts a linear score (0..1) into a friendly band.
function bandFor(score) {
  if (score >= 0.85) return { label: 'Very likely', tone: 'good' };
  if (score >= 0.65) return { label: 'Likely', tone: 'good' };
  if (score >= 0.4) return { label: 'Fair chance', tone: 'neutral' };
  if (score >= 0.2) return { label: 'Slim chance', tone: 'warn' };
  return { label: 'Very slim', tone: 'bad' };
}

/**
 * Estimate confirmation probability for one passenger.
 * @param {object} passenger  { bookingStatus, currentStatus }
 * @param {object} context    { trainName, travelClass, journeyDate, snapshots }
 * @returns {object|null}     { probability, band, basis } or null when not estimable
 */
function estimatePassenger(passenger, context) {
  const current = String(passenger.currentStatus || '').trim();
  if (!current) return null;

  if (isConfirmed(current)) {
    return { probability: 1, band: { label: 'Confirmed', tone: 'good' }, basis: 'Ticket is already confirmed.' };
  }
  if (isRacing(current)) {
    // RAC almost always clears; keep a small uncertainty band.
    return { probability: 0.92, band: bandFor(0.92), basis: 'RAC tickets usually confirm before departure.' };
  }

  const position = parseWlPosition(current);
  if (position === null) return null;

  const days = daysUntilJourney(context.journeyDate);
  const snapshots = Array.isArray(context.snapshots) ? context.snapshots : [];

  // Historical trend: average waitlist movement per snapshot interval for this PNR.
  let trendPerSnapshot = 0;
  let trendSamples = 0;
  const ordered = snapshots.slice().sort((a, b) => a.checkedAt - b.checkedAt);
  for (let i = 1; i < ordered.length; i += 1) {
    const before = parseWlPosition(ordered[i - 1].snapshot?.passengers?.[0]?.currentStatus);
    const after = parseWlPosition(ordered[i].snapshot?.passengers?.[0]?.currentStatus);
    if (before !== null && after !== null) {
      trendPerSnapshot += (before - after) / Math.max(1, (ordered[i].checkedAt - ordered[i - 1].checkedAt) / 3600000);
      trendSamples += 1;
    }
  }
  if (trendSamples) trendPerSnapshot /= trendSamples;

  // Base score from position and horizon: closer to departure and lower
  // waitlist position both push the probability up.
  const horizonDays = days === null ? 3 : Math.max(0, days);
  let score = 0.5;
  // Position effect: position 1 -> +0.35, position 100+ -> -0.25.
  score += 0.35 * Math.max(-1, Math.min(1, 1 - (position - 1) / 100));
  // Horizon effect: more time to clear -> higher chance (capped).
  score += 0.2 * Math.max(0, Math.min(1, horizonDays / 14));
  // Historical trend: observed movement adds confidence.
  score += Math.max(-0.2, Math.min(0.2, trendPerSnapshot * 2));

  score *= trainTypeFactor(context.trainName);
  score *= classFactor(context.travelClass);
  score = Math.max(0, Math.min(0.99, score));

  const basisParts = [
    `Waitlist position ${position}.`,
    horizonDays === null
      ? 'Journey date unknown, so the time horizon is neutral.'
      : `${horizonDays} day${horizonDays === 1 ? '' : 's'} until the journey.`,
  ];
  if (trendSamples) {
    basisParts.push(
      trendPerSnapshot > 0.05
        ? 'Your status has been improving across recent checks.'
        : trendPerSnapshot < -0.05
          ? 'Your status has not improved across recent checks.'
          : 'No clear trend across recent checks.'
    );
  }
  basisParts.push('Estimate based on current status and typical patterns; not a guarantee.');

  return { probability: Math.round(score * 100) / 100, band: bandFor(score), basis: basisParts.join(' ') };
}

/**
 * Build prediction payload for a full PNR result.
 * @param {object} pnrResult normalized PNR result (see server.js normalize)
 * @param {Array}  snapshots  recent snapshots from turso-store.getPnrSnapshots
 * @returns {object} { prediction: { available, passengers, disclaimer } }
 */
function buildPrediction(pnrResult, snapshots) {
  const passengers = (pnrResult.passengers || []).map((passenger, index) => {
    const estimate = estimatePassenger(passenger, {
      trainName: pnrResult.trainName,
      travelClass: pnrResult.travelClass,
      journeyDate: pnrResult.journeyDate,
      snapshots,
    });
    return {
      number: passenger.number || index + 1,
      bookingStatus: passenger.bookingStatus || '',
      currentStatus: passenger.currentStatus || '',
      estimate,
    };
  }).filter(passenger => passenger.estimate);

  const waitlisted = passengers.filter(p => !isConfirmed(p.currentStatus) && !isRacing(p.currentStatus));
  return {
    prediction: {
      available: passengers.length > 0,
      passengers,
      bestChance: waitlisted.length
        ? Math.max(...waitlisted.map(p => p.estimate.probability))
        : null,
      disclaimer: 'Estimates are derived from current status and typical patterns. They are not a guarantee of confirmation.',
    },
  };
}

module.exports = { buildPrediction, estimatePassenger, daysUntilJourney, isConfirmed, isRacing };
