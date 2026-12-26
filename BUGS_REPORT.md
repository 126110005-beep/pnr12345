# Project audit

## Project summary

This repository is a Node.js/Express website with plain HTML, CSS, and browser
JavaScript under `public/`. `server.js` serves the pages and `/api/*` routes;
train and PNR requests go through the Flask service in `ntes_service/app.py`.
Requisitions and shared response caching use Turso. User journey tools and PNR
history are stored in browser local storage. Vercel deploys the Express site
and Flask adapter as separate functions.

There is no Next.js, Supabase, TypeScript, `next.config.*`, or compiler/build
step in this project. The npm scripts are `start`, `dev`, and `test`.

## Findings

| ID | File:Line | Severity | Description | Planned fix | Status |
|---|---|---|---|---|---|
| BUG-02 | `public/status.js:303-311` | Low | A rejected notification-permission request escaped the click handler as an unhandled rejection. | Catch the browser permission failure and show a useful status message. | Fixed; simulated rejection displays a status message and causes no unhandled page error. |
| BUG-03 | `public/status.js:344-357` | Low | Background PNR polling silently suppressed failures, hiding why alerts/history did not refresh. | Report the background failure diagnostically without exposing PNR values or interrupting the page. | Fixed; simulated HTTP 503 is logged, alert settings remain intact, and no unhandled page error occurs. |
| BUG-04 | `public/history.js:19-37` | Medium | Local-storage read/write failures were silently treated as an empty history or successful save, which could mislead users and hide lost local history. | Surface storage failures through the existing status-message event while preserving page operation. | Fixed; simulated storage quota failure displays an error, returns an unsuccessful save result, and causes no unhandled page error. |
| QA-01 | `package.json:6-9` | Low | No `lint` or `build` script exists; TypeScript checks do not apply. Requested npm commands therefore cannot run for this project. | Keep these checks reported as unavailable; use existing tests and JavaScript/Python syntax checks rather than adding an unused build system. | Not fixed (not applicable) |
| BUG-05 | `server.js` | High | `USE_MOCK=true` (the local default) only covered `/api/pnr/:pnr`. Every train enquiry endpoint (`/api/trains`, `/api/trains-between`, `/api/train/*`, `/api/station/:code?mode=live`) still called the real NTES service, contradicting the documented "returns fake data without calling NTES" behaviour and failing with 502 wherever NTES was unreachable. | Return mock data for every enquiry endpoint in mock mode, using the same field names and the adapter's `{data: ...}` response contract so the frontend renderers work unchanged. | Fixed; all mock endpoints return rendered data and no request reaches NTES. |
| BUG-06 | `scripts/dev.js` | Medium | The dev launcher spawned the Flask adapter with the chosen Python without checking that its dependencies (Flask, ntes-client) were importable. With a missing dependency the adapter died immediately with a bare traceback and no guidance. | Pre-check the Python for the adapter dependencies before spawning and print exact setup commands when they are missing. | Fixed; the missing-dependency case now fails fast with actionable instructions. |

## Free competitive features (added)

These free, no-extra-cost features were added to match the competitive
roadmap (Waitlist prediction, server-side saved-PNR monitoring with Web Push,
journey progress + delay forecast, exceptions list, favourites, berth map,
chart-preparation estimate, data-freshness transparency, multi-language i18n).
Booking/seat-availability/fares (IRCTC) and GPS/cell-tower tracking remain
excluded.

| ID | Area | Description |
|---|---|---|
| FEAT-01 | Prediction | `prediction.js` heuristic WL-confirmation estimator attached to every PNR result via `enrichPnr`. |
| FEAT-02 | Berth + chart | `journey-extras.js` berth-layout and chart-preparation estimate helpers; `GET /api/berth-layout/:travelClass`. |
| FEAT-03 | Persistence | `turso-store.js` persistent store (snapshots, saved PNRs, favourites, delay stats, push subs, app config) on the same Turso DB. |
| FEAT-04 | Monitoring | Server-side saved-PNR monitoring (`/api/pnr/:pnr/watch`, `/api/pnr/watchlist`, `POST /api/pnr/check-watched`) + Web Push (`/api/push/*`) driven by a Vercel cron every 10 minutes. |
| FEAT-05 | Favourites | `GET/POST/DELETE /api/favorites`; auto-mirrored from saved journeys. |
| FEAT-06 | Journey progress | `GET /api/train/:trainNo/progress` (live stations → progress %, per-station delay stats + forecast). |
| FEAT-07 | Exceptions | `GET /api/exceptions` by train or station (Cancel/Diverted/SrcChange/DstnChange). |
| FEAT-08 | Freshness | PNR/train results now carry `fetchedAt` and `cached`; rendered as a relative-time transparency line. |
| FEAT-09 | i18n | 12-language layer (`public/i18n.js`) with a language selector wired into all four main pages. |

## Validation notes

- Installed npm dependencies were already present and `npm ls --depth=0` was
  clean; `npm install` was not run because no dependency manifest changed and
  no missing-package failure required installation.
- The project has no TypeScript configuration, so `npx tsc --noEmit` does not
  apply.
- Current `npm run lint` and `npm run build` invocations fail because those
  scripts are not defined.
- `npm test`: 13 Node tests passed. Python unit tests: 2 passed. All browser
  JavaScript and Python service files passed syntax checks.
- All five pages, every `/api/*` route, `/health`, the manifest, the
  service worker, and all bundled static assets returned HTTP 200 on the
  development server (mock mode). In mock mode no request reaches NTES.
- Page-level smoke checks loaded every page in a simulated DOM against the
  live server and exercised the PNR check, all train enquiry flows
  (running, schedule, coach, between, station board, exceptions), the
  requisition fetch/download flow, and the journey-tools save flow; no
  JavaScript runtime errors were observed.
- Non-mock mode was verified against the local Flask adapter: unreachable
  upstream NTES degrades to graceful 502 errors with clear messages and no
  server crash.
- Error paths for officer saves, notification permission, background polling,
  and browser storage were exercised with simulated failures; no passenger PNR
  was sent during these checks.
