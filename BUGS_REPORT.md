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
| BUG-01 | `public/officer.js:57-75` | Medium | Saving an officer update did not catch fetch/JSON errors, and it started the post-update reload without awaiting it; network failures could become unhandled promise rejections. | Catch and display errors, await the refresh, and restore the button state. | Fixed; simulated network failure displays an error, restores the button, and causes no unhandled page error. |
| BUG-02 | `public/status.js:303-311` | Low | A rejected notification-permission request escaped the click handler as an unhandled rejection. | Catch the browser permission failure and show a useful status message. | Fixed; simulated rejection displays a status message and causes no unhandled page error. |
| BUG-03 | `public/status.js:344-357` | Low | Background PNR polling silently suppressed failures, hiding why alerts/history did not refresh. | Report the background failure diagnostically without exposing PNR values or interrupting the page. | Fixed; simulated HTTP 503 is logged, alert settings remain intact, and no unhandled page error occurs. |
| BUG-04 | `public/history.js:19-37` | Medium | Local-storage read/write failures were silently treated as an empty history or successful save, which could mislead users and hide lost local history. | Surface storage failures through the existing status-message event while preserving page operation. | Fixed; simulated storage quota failure displays an error, returns an unsuccessful save result, and causes no unhandled page error. |
| QA-01 | `package.json:6-9` | Low | No `lint` or `build` script exists; TypeScript checks do not apply. Requested npm commands therefore cannot run for this project. | Keep these checks reported as unavailable; use existing tests and JavaScript/Python syntax checks rather than adding an unused build system. | Not fixed (not applicable) |

## Validation notes

- Installed npm dependencies were already present and `npm ls --depth=0` was
  clean; `npm install` was not run because no dependency manifest changed and
  no missing-package failure required installation.
- The project has no TypeScript configuration, so `npx tsc --noEmit` does not
  apply.
- Current `npm run lint` and `npm run build` invocations fail because those
  scripts are not defined.
- `npm test`: 9 Node tests passed. Python unit tests: 2 passed. All browser
  JavaScript and Python service files passed syntax checks.
- All five pages and `/health` returned HTTP 200 on the development server.
  At a 390px mobile viewport, no horizontal overflow or JavaScript runtime
  errors were observed.
- Error paths for officer saves, notification permission, background polling,
  and browser storage were exercised with simulated failures; no passenger PNR
  was sent during these checks.
