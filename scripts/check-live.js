// Checks that the live site and the railway service behind it still work.
// Run: node scripts/check-live.js [site address]
// GitHub runs it on a schedule (.github/workflows/live-check.yml) and emails when it fails.
const SITE = 'https://pnr12345.vercel.app';
const DAILY_TRAIN = '12951'; // runs every day, so NTES always has a run for it
const UNKNOWN_PNR = '1234567890'; // not a real ticket: "not found" proves the PNR lookup works

const CHECKS = [
  ['Website', '/index.html', (status, body) => status === 200 && body.includes('id="pnrForm"')],
  ['Server', '/health', (status, body) => status === 200 && JSON.parse(body).mock === false],
  ['Train tracking', `/api/train/${DAILY_TRAIN}/live`, (status, body) => status === 200 && JSON.parse(body).data.STNS.length > 0],
  ['PNR lookup', `/api/pnr/${UNKNOWN_PNR}`, (status, body) => status === 404 && /pnr/i.test(JSON.parse(body).error)],
];

async function runCheck([name, path, passes], { site, fetch, wait, tries }) {
  let problem = '';
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    if (attempt > 1) await wait(60 * 1000); // short hiccups are normal, so only lasting problems count
    try {
      const response = await fetch(site + path, { signal: AbortSignal.timeout(180 * 1000) });
      const body = await response.text();
      let ok = false;
      try { ok = passes(response.status, body); } catch { /* not the expected answer */ }
      if (ok) return { name, ok: true };
      problem = `HTTP ${response.status}: ${body.replace(/\s+/g, ' ').slice(0, 160)}`;
    } catch (error) {
      problem = error.message;
    }
  }
  return { name, ok: false, problem };
}

function checkLive({ site = SITE, fetch = globalThis.fetch, tries = 3,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  return Promise.all(CHECKS.map(check => runCheck(check, { site, fetch, wait, tries })));
}

module.exports = { checkLive };

if (require.main === module) {
  checkLive({ site: (process.argv[2] || SITE).replace(/\/$/, '') }).then(results => {
    results.forEach(({ name, ok, problem }) => {
      console.log(ok ? `${name}: OK` : `::error title=${name} is not working::${problem}`);
    });
    if (results.some(result => !result.ok)) process.exitCode = 1;
  });
}
