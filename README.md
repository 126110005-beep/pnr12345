# Rail Journey

Rail Journey is an open-source railway enquiry utility. It includes PNR
status lookup, train tracking (current position, distance covered and upcoming stations) and an emergency quota requisition form.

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

## Share from WhatsApp

Once the app is installed (Chrome menu, Install app), it appears in the Android
share sheet. Share a WhatsApp message, screenshot, PDF, or chat export
(`.txt` or `.zip`) to Rail Journey: the PNR is found on the device, details
are fetched, and the requisition form is filled. Screenshots and scanned PDFs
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
