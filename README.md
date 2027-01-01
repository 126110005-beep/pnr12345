# Rail Journey

**Check a PNR, track a train and fill the emergency quota form, in English or Hindi.**

[Open railjourney.app](https://railjourney.app) or [get the Android app](https://github.com/126110005-beep/pnr12345/releases/latest)

[![Tests](https://github.com/126110005-beep/pnr12345/actions/workflows/test.yml/badge.svg)](https://github.com/126110005-beep/pnr12345/actions/workflows/test.yml)
[![Live site check](https://github.com/126110005-beep/pnr12345/actions/workflows/live-check.yml/badge.svg)](https://github.com/126110005-beep/pnr12345/actions/workflows/live-check.yml)

![Three phone screens: PNR search, PNR result and live train position, showing sample data](docs/images/phone.png)

An independent, open-source railway enquiry app. It is not an official Indian Railways or IRCTC app.

## Highlights

- **Reads tickets on the phone:** share a WhatsApp message, screenshot or PDF and it finds the PNR, using
  OCR that runs in the browser. An online reader is used only when that fails.
- **Alerts with the app closed:** a scheduled job watches upcoming PNRs and sends a push message when one
  changes. Stored PNRs are encrypted.
- **Installable and quick:** a PWA in plain HTML, CSS and JavaScript, with no framework or build step.
- **Looked after:** more than 320 automatic tests run on every push, and the live site is checked every 3 hours.

**Built with** Node.js, Express, Python (Flask), Turso (SQLite), Tesseract, pdf.js and Web Push, hosted on Vercel.

## What it does

**PNR status**
- Current status, HO quota confirmation and a saved list ordered by journey date, with
  **Check all upcoming**.
- **Deadlines:** when cancelling gets dearer, when the chart is usually made and, for South
  Central Railway trains, the quota cut-off. Figures come from published summaries; confirm on
  IRCTC before acting on them.
- **Where to stand:** the coach's place in the train, which end is the front, and which coach of
  a train already on the platform to wait beside. A GPS guide counts down the distance. The
  exact stopping point is an estimate.
- **PNR alerts** that arrive with the app closed (see below).

**Quota form**
- Fills the NS 871(A) emergency quota requisition from a PNR, ready to sign, share or print.

**Track train**
- Current position, distance covered and upcoming stations.
- **Share arrival:** a link for whoever is meeting the train. It has no PNR or name in it.

## Run locally

Requirements: Node.js 26 and Python 3.12 or newer.

```powershell
npm install
python -m venv ntes_service/venv
ntes_service/venv/Scripts/python.exe -m pip install -r ntes_service/requirements.txt
Copy-Item .env.example .env
npm run dev
```

Open the website URL printed by `npm run dev`. The command starts the Express
website and, when `NTES_SERVICE_URL` is local, the Flask NTES adapter. Set
Turso credentials in `.env` to enable shared response caching. PNR results
expire after 10 minutes. Set `PNR_CACHE_SECRET` to at least 32 random
characters to encrypt shared PNR entries. `ALERTS_SECRET` is used as a fallback.
Without either secret, PNR results are cached in memory only. Set `USE_MOCK=true` only for
sample data. Do not commit
`.env`, service credentials, or signing keys.

### Local browser testing without the railway service

With the existing Node dependencies, start the app in PowerShell using
`$env:USE_MOCK='true'; $env:PORT='3187'; npm start`.
Open `http://localhost:3187/track-train.html` and track train **12046**.
The page identifies the result as sample data. The fixture also supports
train search, the schedule and station boards for CDG, UMB and NDLS.
Other trains and stations have no local sample. Use PNR **2101234567**
to exercise the requisition flow. Mock mode requires no Python service.
Stop the server before restarting without `USE_MOCK` for real data.

Station fields and PNR share text display zone and division details when they
are available in `data/station-metadata.json`; missing metadata is omitted.
WhatsApp journey summaries use the train schedule to distinguish the train's
originating station from the PNR boarding station and include their scheduled
dates and times when available.

## PNR alerts

After **Turn on alerts**, each upcoming PNR checked on that phone is watched by the server.
`api/check-alerts.js` runs every 15 minutes, so on Vercel's free plan an alert can come up to
about 30 minutes after a change. The PNR, its status and the phone's push address are encrypted
in the database, without names or mobile numbers. Each PNR is deleted a few hours after its
journey ends, or at once when it is removed or alerts are turned off. iPhones need the app added
to the Home Screen first.

Alerts need Turso and `ALERTS_SECRET` (see [VERCEL_DEPLOYMENT.md](./VERCEL_DEPLOYMENT.md)).
Without them, the site offers alerts only while the page is open.

## Share from WhatsApp

Once the app is installed (Chrome menu, Install app), it appears in the Android
share sheet. Share a WhatsApp message, screenshot, PDF, or chat export
(`.txt` or `.zip`) to Rail Journey and choose **PNR status** or **Quota form**. The PNR
is found on the device, and that page opens with its details. Screenshots and scanned PDFs
are read with Tesseract OCR and PDFs with pdf.js, both bundled in
`public/vendor` (Apache-2.0) and run in the browser. A picture with no
readable PNR is sent through `/api/ocr` to OCR.space, with Azure Vision for
second readings and as backup, within its free monthly allowance (set `AZURE_VISION_KEY`, `AZURE_VISION_ENDPOINT` and `OCR_SPACE_API_KEY`
on the server).
A number read from a picture fills the form by itself only when
its booking matches the document; otherwise the person confirms it. If more than one number is found, you choose the PNR. Installed
apps pick up the share option after Chrome refreshes the app manifest, which
can take a day; reinstalling applies it immediately. iOS does not support
share targets for web apps.

WhatsApp does not offer message text to the share sheet, so for a single message
copy it and tap **Paste copied WhatsApp message** (or paste it straight into the
PNR box). Images, PDFs and exported chats still use the share sheet.

## Install

The website can be installed from a supported browser as a PWA (Chrome menu, Install app).
There is no Play Store app. An Android APK is on the [releases page](https://github.com/126110005-beep/pnr12345/releases/latest).

## Tests

```powershell
npm test
ntes_service/venv/Scripts/python.exe -m unittest discover -s ntes_service
```

GitHub Actions runs both suites on every push and pull request
(`.github/workflows/test.yml`). Vercel deploys separately and does not wait for them.

## Live site check

GitHub runs `scripts/check-live.js` every 3 hours. It tests the website, train
tracking and PNR lookup, and GitHub emails you if one keeps failing. Run it
yourself with `node scripts/check-live.js`. GitHub pauses scheduled checks after
60 days without repository activity; turn it back on from the Actions tab.

## Deployment

See [VERCEL_DEPLOYMENT.md](./VERCEL_DEPLOYMENT.md) for the site and NTES
adapter deployment setup.

## License and third-party material

The project source code is available under the MIT License in [LICENSE](./LICENSE).
Third-party datasets, logos, and other assets remain subject to their own
licenses and terms. The station dataset's source/license information is noted
in its source comment; verify each third-party asset's terms before reuse.

`data/platforms.json` is made from OpenStreetMap by `node scripts/update-platforms.js`. It is
© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and available under the
Open Database License, not the MIT License.

Rail Journey is an independent utility and is not an official Indian Railways
or IRCTC application.
