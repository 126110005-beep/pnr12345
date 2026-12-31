# Vercel deployment

The site and NTES adapter are deployed as two Vercel projects from this
repository. Both run on demand as Vercel Functions; neither is a continuously
running server.

## Before deploying

Push the current workspace changes to the Git branch connected to Vercel.
Do not commit `.env` or `.env.local`; keep credentials in Vercel's project
environment settings. Environment setting changes apply to new deployments, so
redeploy after changing them.

## 1. Deploy the site

Create or use the Vercel project for this repository with the repository root
as its Root Directory. The root `vercel.json` sets the Express function's
maximum duration to 300 seconds.

Installed PWAs check for updates when opened, when brought back online or into
view, and periodically while open. Each deployment versions the service worker
from Vercel's deployment metadata; an available update installs automatically
and reloads the app, so users do not need to reinstall it.

Set these Production environment variables in the site project:

- `USE_MOCK=false`
- `NTES_SERVICE_URL=https://<your-ntes-project>.vercel.app`
- `NTES_SERVICE_TOKEN=<a long random secret>`
- `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` for shared cache
- `PNR_CACHE_SECRET=<32 or more random characters>` for encrypted shared PNR caching.
  If omitted, `ALERTS_SECRET` is used when available. Otherwise PNRs stay in memory.
- `OCR_SPACE_API_KEY`, `AZURE_VISION_KEY` and `AZURE_VISION_ENDPOINT` to read shared
  pictures that the phone cannot (keep the keys secret)
- `ALERTS_SECRET=<32 or more random characters>` for PNR alerts with the app closed

The service URL must be the base URL only, with no trailing slash. The shared
token must match the value configured in the NTES project.

The picture-reading keys are optional. The free OCR.space key comes from ocr.space, and the
Azure ones from a Vision resource on the free F0 tier. With neither reader set up, pictures
are read only on the device. `AZURE_MONTHLY_PICTURES` changes the monthly limit the site
keeps Azure within (default 4900, for an allowance of 5,000), and `OCR_SPACE_DAILY_PICTURES`
the daily one for OCR.space (default 450, for an allowance of 500). Both are counted in the
Turso database, so set that up too: without it, each server instance counts for itself.

PNR alerts also need the Turso database. `api/check-alerts.js` runs every 15 minutes through
Vercel Schedules (Observability > Schedules in the dashboard) and deletes each PNR once its
journey is over. Do not change `ALERTS_SECRET` later: it encrypts the watched PNRs and signs the
notifications, so every phone would have to turn alerts on again. Without it, the site offers
only the alerts that work while the page is open.

## 2. Deploy the NTES service

Create a second Vercel project using the same repository and set its Root
Directory to `ntes_service`. Vercel detects the Flask application in `app.py`
and installs dependencies from `requirements.txt`. Set
`NTES_SERVICE_TOKEN` to the same random secret used by the site project, then
deploy. Its `/` and `/health` routes should both return `{"status":"ok"}`
without authentication.

After deployment, set the site's `NTES_SERVICE_URL` to this project's base
URL and redeploy the site.

## Local development

Set `NTES_SERVICE_URL=http://127.0.0.1:5001` in `.env` and run `npm run dev`.
This starts the local NTES adapter and the website together, waits for the
adapter health check, and prints the website URL when Express is ready. Press
Ctrl+C to stop both processes. If a local adapter is already healthy, the
command reuses it; if `NTES_SERVICE_URL` points to a non-local host, it uses
that service instead of starting another adapter.

## Data availability and free-tier limits

Vercel Functions start when requests arrive and may cold-start; the NTES
process is not kept alive between requests. Vercel's free Hobby allowances are
subject to its current usage limits. NTES availability, response times, and
captcha behavior are outside this app's control.

The app exposes only enquiries supported by the NTES source.
