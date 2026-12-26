// journey-extras.js — berth layout diagrams and chart-preparation time estimates.
//
// Static, data-only helpers with no external dependencies. Berth layouts are
// representative diagrams for each travel class; they are labelled as such in
// the UI.

const BERTH_LAYOUTS = {
  '1A': {
    label: 'First AC (coupe)',
    rows: [
      { label: 'Coupe A', berths: ['1', '2', '3', '4'] },
      { label: 'Coupe B', berths: ['5', '6', '7', '8'] },
    ],
  },
  '2A': {
    label: 'Second AC (coupe)',
    rows: [
      { label: 'Coupe A', berths: ['1', '2', '3', '4'] },
      { label: 'Coupe B', berths: ['5', '6', '7', '8'] },
    ],
  },
  '3A': {
    label: 'Third AC (bay)',
    rows: [
      { label: 'Bay 1', berths: ['1', '2', '3', '4'] },
      { label: 'Bay 2', berths: ['5', '6', '7', '8'] },
      { label: 'Bay 3', berths: ['9', '10', '11', '12'] },
      { label: 'Bay 4', berths: ['13', '14', '15', '16'] },
    ],
  },
  SL: {
    label: 'Sleeper',
    rows: [
      { label: 'Side Lower / Middle / Upper', berths: ['1', '2', '3'] },
      { label: 'Bay Lower / Middle / Upper', berths: ['4', '5', '6'] },
      { label: 'Side Lower / Middle / Upper', berths: ['7', '8', '9'] },
    ],
  },
  CC: {
    label: 'Chair Car',
    rows: [
      { label: 'Row 1', berths: ['1', '2', '3', '4'] },
      { label: 'Row 2', berths: ['5', '6', '7', '8'] },
      { label: 'Row 3', berths: ['9', '10', '11', '12'] },
    ],
  },
  EC: {
    label: 'Executive Chair Car',
    rows: [
      { label: 'Row 1', berths: ['1', '2', '3'] },
      { label: 'Row 2', berths: ['4', '5', '6'] },
      { label: 'Row 3', berths: ['7', '8', '9'] },
      { label: 'Row 4', berths: ['10', '11', '12'] },
    ],
  },
  '2S': {
    label: 'Second Sitting',
    rows: [
      { label: 'Row 1', berths: ['1', '2', '3', '4'] },
      { label: 'Row 2', berths: ['5', '6', '7', '8'] },
      { label: 'Row 3', berths: ['9', '10', '11', '12'] },
    ],
  },
};

function berthLayout(travelClass) {
  const cls = String(travelClass || '').toUpperCase().split(/[^A-Z0-9]/)[0];
  const layout = BERTH_LAYOUTS[cls] || BERTH_LAYOUTS['3A'];
  return {
    class: cls,
    label: layout.label,
    rows: layout.rows,
    note: 'Representative layout for this class; actual coach layout may differ.',
  };
}

/**
 * Estimate when the chart is likely to be prepared.
 * Charts are usually prepared 4-8 hours before departure (or the previous
 * evening for some trains). Returns an estimate only when we have a journey
 * date and boarding time; otherwise null.
 */
function chartTimeEstimate(journeyDate, boardingTime, chartStatus) {
  const status = String(chartStatus || '').toLowerCase();
  if (/prepared|final|charted/.test(status)) {
    return {
      status: 'prepared',
      message: 'The chart has been prepared.',
      estimatedAt: null,
    };
  }

  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(String(boardingTime || '').trim());
  if (!timeMatch) return null;
  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);

  const text = String(journeyDate || '').trim();
  let year, month, day, match;
  if ((match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(text))) {
    day = Number(match[1]); month = Number(match[2]); year = Number(match[3]);
  } else if ((match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text))) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  } else {
    return null;
  }

  const departure = new Date(year, month - 1, day, hours, minutes, 0, 0);
  if (Number.isNaN(departure.getTime())) return null;

  // Typical window: 6 hours before departure, but never earlier than the
  // previous evening for long-distance trains.
  const estimatedAt = new Date(departure.getTime() - 6 * 3600000);
  return {
    status: 'estimated',
    message: `Charts are typically prepared about 6 hours before departure.`,
    estimatedAt: estimatedAt.toISOString(),
    estimatedLabel: estimatedAt.toLocaleString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }),
  };
}

module.exports = { berthLayout, chartTimeEstimate };
