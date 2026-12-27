const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'status.js'), 'utf8');
const journeyToolsSource = fs.readFileSync(path.join(__dirname, '..', 'public', 'journey-tools.js'), 'utf8');
const formatterStart = source.indexOf('function shareText(');
const formatterEnd = source.indexOf('\nfunction downloadStatusImageBlob', formatterStart);
assert.ok(formatterStart >= 0 && formatterEnd > formatterStart, 'WhatsApp formatter functions must be present');
const tripShareStart = journeyToolsSource.indexOf('  function formatTripShareSummary(');
const tripShareEnd = journeyToolsSource.indexOf('\n  function makeId', tripShareStart);
assert.ok(tripShareStart >= 0 && tripShareEnd > tripShareStart, 'Journey share formatter functions must be present');

function createFormatters(fetchImplementation = fetch) {
  return new Function('fetch', `${source.slice(formatterStart, formatterEnd)}\nreturn { shareText, shareTextForJourney };`)(fetchImplementation);
}

function createTripShareHelpers(fetchImplementation = fetch) {
  const helpers = journeyToolsSource.slice(tripShareStart, tripShareEnd)
    .replace(/^  /gm, '');
  return new Function('fetch', `${helpers}\nreturn { formatTripShareSummary, resolveShareStation };`)(fetchImplementation);
}

const originDetails = {
  zoneCode: 'NR',
  zoneName: 'NORTHERN RAILWAY',
  divisionCode: 'DLI',
  divisionName: 'DELHI',
};
const boardingDetails = {
  zoneCode: 'CR',
  zoneName: 'CENTRAL RAILWAY',
  divisionCode: 'BSL',
  divisionName: 'BHUSAVAL',
};
const destinationDetails = {
  zoneCode: 'WR',
  zoneName: 'WESTERN RAILWAY',
  divisionCode: 'ADI',
  divisionName: 'AHMEDABAD',
};

test('WhatsApp format is compact and keeps station codes for all date/station/time combinations', () => {
  const { shareText } = createFormatters();

  for (let combination = 0; combination < 8; combination++) {
    const sameDate = !!(combination & 1);
    const sameStation = !!(combination & 2);
    const sameTime = !!(combination & 4);
    const data = {
      pnr: '1234567890',
      from: 'NDLS',
      fromName: 'New Delhi',
      fromStationDetails: originDetails,
      boarding: sameStation ? 'NDLS' : 'BSL',
      boardingName: sameStation ? 'New Delhi' : 'Bhusaval',
      boardingStationDetails: sameStation ? originDetails : boardingDetails,
      to: 'ADI',
      toName: 'Ahmedabad',
      toStationDetails: destinationDetails,
      originatingDate: '2026-12-27',
      boardingDate: sameDate ? '2026-12-27' : '2026-12-28',
      originatingTime: '20:00',
      boardingTime: sameTime ? '20:00' : '21:00',
      journeyDate: sameDate ? '2026-12-27' : '2026-12-28',
      trainNumber: '12958',
      travelClass: '3A',
      passengers: [{}, {}],
    };
    const text = shareText(data, 'Test Passenger', '9876543210');

    assert.ok(text.startsWith('*PNR:* 1234567890\n*Train:* 12958\n*Class:* 3rd AC\n*No. of berths:* 2\n*Name:* Test Passenger\n\n'));
    assert.ok(text.endsWith('*Mobile:* 9876543210'));
    assert.ok(text.includes('*To:* Ahmedabad\n_WR | ADI_'));
    const originIndex = text.indexOf('*Origin:*') >= 0
      ? text.indexOf('*Origin:*')
      : text.indexOf('*Origin/boarding:*');
    assert.ok(text.indexOf('*Name:* Test Passenger') < originIndex);
    assert.ok(text.lastIndexOf('*Mobile:* 9876543210') > text.indexOf('*To:*'));
    assert.doesNotMatch(text, /Zone:|Division:|NORTHERN RAILWAY|CENTRAL RAILWAY|WESTERN RAILWAY|BHUSAVAL/);
    if (sameDate && sameStation && sameTime) {
      assert.ok(text.includes('*Origin/boarding:* New Delhi · 27.12.26 · 20:00\n_NR | DLI_'));
    } else {
      assert.ok(text.includes('*Origin:* New Delhi · 27.12.26 · 20:00\n_NR | DLI_'));
      const boardingCodes = sameStation ? '_NR | DLI_' : '_CR | BSL_';
      assert.ok(text.includes(`*Boarding:* ${sameStation ? 'New Delhi' : 'Bhusaval'} · ${sameDate ? '27.12.26' : '28.12.26'} · ${sameTime ? '20:00' : '21:00'}\n${boardingCodes}`));
    }
  }
});

test('WhatsApp journey sharing fetches codes for each unique station', async () => {
  const requests = [];
  const stationDetails = {
    NDLS: { code: 'NDLS', ...originDetails },
    BSL: { code: 'BSL', ...boardingDetails },
    ADI: { code: 'ADI', ...destinationDetails },
  };
  const fetchImplementation = async url => {
    requests.push(url);
    if (url.includes('/schedule')) {
      return {
        ok: true,
        json: async () => ({
          data: {
            stations: [
              { StationCode: 'NDLS', StationName: 'New Delhi', Day: 1, STD: '20:00' },
              { StationCode: 'BSL', StationName: 'Bhusaval', Day: 1, STD: '21:00' },
            ],
          },
        }),
      };
    }
    const code = new URL(url, 'https://app.test').searchParams.get('q');
    return { ok: true, json: async () => stationDetails[code] ? [stationDetails[code]] : [] };
  };
  const { shareTextForJourney } = createFormatters(fetchImplementation);
  const text = await shareTextForJourney({
    pnr: '1234567890',
    trainNumber: '12958',
    from: 'NDLS',
    boarding: 'BSL',
    boardingName: 'Bhusaval',
    to: 'ADI',
    toName: 'Ahmedabad',
    boardingDate: '27-12-2026',
    journeyDate: '27-12-2026',
    passengers: [],
  }, '', '');

  assert.deepEqual(requests.filter(url => url.includes('/api/stations')).sort(), [
    '/api/stations?q=ADI',
    '/api/stations?q=BSL',
    '/api/stations?q=NDLS',
  ]);
  assert.ok(text.includes('*Origin:* New Delhi · 27.12.26 · 20:00\n_NR | DLI_'));
  assert.ok(text.includes('*Boarding:* Bhusaval · 27.12.26 · 21:00\n_CR | BSL_'));
  assert.ok(text.includes('*To:* Ahmedabad\n_WR | ADI_'));
  assert.doesNotMatch(text, /Zone:|Division:|NORTHERN RAILWAY|CENTRAL RAILWAY|WESTERN RAILWAY|BHUSAVAL/);
});

test('saved journey sharing uses compact station-code rows and excludes private fields', async () => {
  const requests = [];
  const stations = {
    ADI: { code: 'ADI', name: 'AHMEDABAD JN', zoneCode: 'WR', divisionCode: 'ADI' },
    NDLS: { code: 'NDLS', name: 'NEW DELHI', zoneCode: 'NR', divisionCode: 'DLI' },
  };
  const fetchImplementation = async url => {
    requests.push(url);
    const code = new URL(url, 'https://app.test').searchParams.get('q');
    return { ok: true, json: async () => stations[code] ? [stations[code]] : [] };
  };
  const { formatTripShareSummary, resolveShareStation } = createTripShareHelpers(fetchImplementation);
  const [origin, destination] = await Promise.all([
    resolveShareStation('ADI - Ahmedabad Jn'),
    resolveShareStation('NDLS - New Delhi'),
  ]);
  const text = formatTripShareSummary({
    train: '12958 - Example Express',
    from: 'ADI - Ahmedabad Jn',
    to: 'NDLS - New Delhi',
    date: '2026-12-27',
    departure: '18:20',
    arrival: '23:15',
    travelClass: '3A',
    quota: 'General',
    coachBerth: 'S1/42',
    pnr: '1234567890',
    travelerMobile: '9876543210',
  }, origin, destination);

  assert.deepEqual(requests.sort(), ['/api/stations?q=ADI', '/api/stations?q=NDLS']);
  assert.equal(text, [
    '*12958 - Example Express*',
    '*Origin:* AHMEDABAD JN · 27.12.26 · Dep 18:20',
    '_WR | ADI_',
    '*To:* NEW DELHI · Arr 23:15',
    '_NR | DLI_',
    'Class 3A · Quota General · Coach/berth S1/42',
    'PNR/contact omitted for privacy.',
  ].join('\n'));
  assert.doesNotMatch(text, /Zone:|Division:|WESTERN RAILWAY|1234567890|9876543210/);
});
