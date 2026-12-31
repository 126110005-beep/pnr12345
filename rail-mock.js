// Local, illustrative railway data for USE_MOCK=true. No network access.
// This is a UI fixture and must never be presented as a real timetable.
const { indiaDate } = require('./public/journey-rules');

const train = { number: '12046', name: 'CDG NDLS SHATABDI' };
const stops = [
  { code: 'CDG', name: 'CHANDIGARH', km: 0, arrival: '', departure: '07:10', platform: '1' },
  { code: 'UMB', name: 'AMBALA CANT JN', km: 45, arrival: '07:45', departure: '07:50', platform: '2' },
  { code: 'NDLS', name: 'NEW DELHI', km: 243, arrival: '10:20', departure: '', platform: '4' },
];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function displayDate(iso) {
  const [year, month, day] = iso.split('-');
  return `${day}-${months[Number(month) - 1]}-${year}`;
}
function mockRailResponse(path) {
  const url = new URL(path, 'http://mock.local');
  const [, action, value] = url.pathname.split('/');
  const query = (url.searchParams.get('q') || '').toUpperCase();
  if (action === 'search') {
    return { Trains: query && (train.number.includes(query) || train.name.includes(query))
      ? [{ TrainNumber: train.number, TrainName: train.name }] : [] };
  }
  if (action === 'station') {
    const stop = stops.find(s => s.code === value);
    if (!stop) return null;
    const date = displayDate(indiaDate()).slice(0, 6);
    return { TrainsAtStation: [{ TrainNumber: train.number, TrainName: train.name,
      Platform: stop.platform, STA: stop.arrival ? `${stop.arrival} ${date}` : '',
      STD: stop.departure ? `${stop.departure} ${date}` : '',
      DelayArr: '00:12', DelayDep: '00:12', StartDate: displayDate(indiaDate()),
      arrivalCoachPosition: 'C1-C2-C3-C4', ArrFlag: stop.code === 'UMB' ? '1' : '0' }] };
  }
  if (value !== train.number) return null;
  if (action === 'schedule') {
    return { trainNumber: train.number, trainName: train.name, stations: stops.map(s => ({
      StationCode: s.code, StationName: s.name, Day: 1, Distance: s.km,
      STA: s.arrival, STD: s.departure,
    })) };
  }
  if (action === 'live') {
    const requested = url.searchParams.get('date');
    const match = requested && /^(\d{2})-(\d{2})-(\d{4})$/.exec(requested);
    const iso = match ? `${match[3]}-${match[2]}-${match[1]}` : indiaDate();
    const date = displayDate(iso);
    return { TN: train.number, TNM: train.name, STD: date, DSTN: 'NDLS', LSTN: 'UMB',
      CPOS: 'Departed from AMBALA CANT JN (Delay: 00:12)', LDEL: '12', TTLDIST: 243,
      EXCP: 'Illustrative local sample', STNS: stops.map(s => {
        const day = date.slice(0, 6);
        return { SC: s.code, SN: s.name, DIST: s.km, PF: s.platform,
          STA: s.arrival ? `${s.arrival} ${day}` : '', STD: s.departure ? `${s.departure} ${day}` : '',
          ETA: s.arrival ? `${s.arrival} ${day}` : '', DARR: '00:12', DDEP: '00:12',
          arrivalCoachPosition: 'C1-C2-C3-C4', WTTSTNS: [] };
      }) };
  }
  return null;
}

module.exports = { mockRailResponse };
