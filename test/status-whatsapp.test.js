const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'status.js'), 'utf8');
const formatterStart = source.indexOf('function shareText(');
const formatterEnd = source.indexOf('\nfunction downloadStatusImageBlob', formatterStart);
assert.ok(formatterStart >= 0 && formatterEnd > formatterStart, 'WhatsApp formatter functions must be present');

function createFormatters(fetchImplementation = fetch) {
  return new Function('fetch', `${source.slice(formatterStart, formatterEnd)}\nreturn { shareText, shareTextForJourney };`)(fetchImplementation);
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

test('WhatsApp format includes station codes for all date/station/time combinations', () => {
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
      journeyDate: '2026-12-28',
      trainNumber: '12958',
      passengers: [],
    };
    const text = shareText(data, '', '');

    assert.ok(text.includes('*To Station:* Ahmedabad\n_WR | ADI_'));
    assert.doesNotMatch(text, /Zone:|Division:|NORTHERN RAILWAY|CENTRAL RAILWAY|WESTERN RAILWAY|BHUSAVAL/);
    if (sameDate || sameStation || sameTime) {
      const expectedCodes = sameStation ? '_NR | DLI_' : '_NR | DLI / CR | BSL_';
      assert.ok(text.includes(`*Originating / Boarding:*`));
      assert.ok(text.includes(`${expectedCodes}\n*Travelling Date:*`));
    } else {
      assert.ok(text.includes('*Originating:* *Date:* 27.12.26 | *Station:* New Delhi | *Time:* 20:00\n_NR | DLI_'));
      assert.ok(text.includes('*Boarding:* *Date:* 28.12.26 | *Station:* Bhusaval | *Time:* 21:00\n_CR | BSL_'));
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
  assert.ok(text.includes('_NR | DLI / CR | BSL_'));
  assert.ok(text.includes('*To Station:* Ahmedabad\n_WR | ADI_'));
  assert.doesNotMatch(text, /Zone:|Division:|NORTHERN RAILWAY|CENTRAL RAILWAY|WESTERN RAILWAY|BHUSAVAL/);
});
