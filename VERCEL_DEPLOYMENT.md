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

Set these Production environment variables in the site project:

- `USE_MOCK=false`
- `NTES_SERVICE_URL=https://<your-ntes-project>.vercel.app`
- `NTES_SERVICE_TOKEN=<a long random secret>`
- `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` for requisitions and shared cache
- `OFFICER_PIN` for the officer inbox

The service URL must be the base URL only, with no trailing slash. The shared
token must match the value configured in the NTES project.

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

Keep `NTES_SERVICE_URL=http://127.0.0.1:5001` in `.env`, then run the Python
service with `python ntes_service/app.py` and the site with `npm start`.

## Data availability and free-tier limits

Vercel Functions start when requests arrive and may cold-start; the NTES
process is not kept alive between requests. Vercel's free Hobby allowances are
subject to its current usage limits. NTES availability, response times, and
captcha behavior are outside this app's control.

The NTES source does not provide fare quotes, nearby-station results, or
trains-at-station results. Those controls remain visible and report that the
requested enquiry is unavailable. Requisition submission and the officer
inbox also require a configured Turso database.
