// Runs every 15 minutes (see `schedules` in vercel.json). It has no public address: only
// Vercel's scheduler can start it.
const { handleSchedule } = require('@vercel/schedules');
const { checkAlerts } = require('../server');

module.exports.POST = handleSchedule(async () => { await checkAlerts(); });
