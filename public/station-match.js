// Finds the passenger's boarding stop in a train's timetable. No DOM use, so the tests share it.
//
// The ticket and the timetable can use different codes for one stop: tickets say CLDY for
// Chandlodiya, while the trains that pass its B Cabin list it as CBCC.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StationMatch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const clean = value => String(value || '').trim().toUpperCase();
  const minutes = value => {
    const time = /^(\d{1,2}):(\d{2})/.exec(String(value || '').trim());
    return time ? +time[1] * 60 + +time[2] : null;
  };
  const firstWord = value => clean(value).split(/[^A-Z]+/)[0];

  // Without a matching code, the name and the departure time must both agree, for one stop only.
  function boardingStop(stops, booking) {
    const list = Array.isArray(stops) ? stops : [];
    const wanted = clean(booking.boarding || booking.from);
    if (!wanted) return null;
    const exact = list.find(stop => clean(stop.StationCode) === wanted);
    if (exact) return exact;
    const name = firstWord(booking.boarding ? booking.boardingName : booking.fromName);
    const time = minutes(booking.boardingTime);
    if (name.length < 4 || time === null) return null;
    const alike = list.filter(stop => firstWord(stop.StationName) === name && minutes(stop.STD) === time);
    return alike.length === 1 ? alike[0] : null;
  }

  return { boardingStop };
});
