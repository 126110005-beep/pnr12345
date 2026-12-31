# Rail Journey

Rail Journey is an open-source railway enquiry utility, live at
[railjourney.app](https://railjourney.app). It works in English and Hindi.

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
Turso credentials in `.env` to enable shared response caching (keys are
hashed; PNR results expire after 10 minutes). Set `USE_MOCK=true` only for
sample data. Do not commit
`.env`, service credentials, or signing keys.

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

## Scan a ticket or share from WhatsApp

Choose **Read ticket image or PDF** on the status page or the PNR step of the quota form.
This works without installing the app. Files are limited to 25 MiB and PDFs to five pages.
For handwriting, crop to one row of ten digits with clear gaps and check every digit.

Once the app is installed (Chrome menu, Install app), it appears in the Android
share sheet. Share a WhatsApp message, screenshot, PDF, or chat export
(`.txt` or `.zip`) to Rail Journey and choose **PNR status** or **Quota form**. The PNR
is found on the device, and that page opens with its details. Screenshots and scanned PDFs
are read with Tesseract OCR and PDFs with pdf.js, both bundled in
`public/vendor` (Apache-2.0) and run in the browser.
Low-confidence images get contrast enhancement and another local reading. An isolated row
of ten separated handwritten digits can be suggested for confirmation. The model in
`public/vendor/digits` was trained on MNIST (LeCun, Cortes and Burges), packaged by
Juan Cazala in mnist@1.1.0. See `scripts/train-digits.py` for the optional rebuild.
The browser caches reader assets after use. Images and OCR text stay on the device.
Booking verification needs a connection and sends candidate PNRs to the site's PNR API.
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
There is no Play Store app.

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
