# Google Play preparation

## Current status

The website is a Progressive Web App (PWA), not an Android application. Its
manifest and service worker provide a browser-installable experience. A Google
Play release should use a Trusted Web Activity (TWA), which opens the HTTPS
website in a full-screen Android browser surface and verifies domain ownership
with Digital Asset Links.

This repository does not yet contain a generated Android project or signed
Android App Bundle. A stable production HTTPS origin is required before one can
be generated. Do not use a preview deployment URL: select a stable Vercel
production domain or a custom domain you control.

## Website and publisher prerequisites

1. Deploy both Vercel projects and verify real production configuration. The
   website needs `USE_MOCK=false`, `NTES_SERVICE_URL`, the matching
   `NTES_SERVICE_TOKEN`, Turso URL/token, and `OFFICER_PIN`.
2. Confirm the production website works over HTTPS and its
   `/manifest.webmanifest`, `/app-icon-192.png`, and `/app-icon-512.png` return
   successfully.
3. Review `/privacy.html`, replace the support-email placeholder with a
   monitored publisher address, and publish the final policy at the website's
   stable origin. Complete the Play Console Data safety and App content
   declarations accurately for the deployed services and data practices.
4. Install a supported JDK and Android SDK. Create a Google Play developer
   account and select the permanent application ID. The suggested ID is
   `com.railjourney.pnr`; verify availability and decide before creating the
   Play Console app because the ID cannot be changed after the first upload.

## Generate the Android TWA

From the repository root, replace `<production-domain>` with the HTTPS domain
you control:

```powershell
npx --yes @bubblewrap/cli init --manifest=https://<production-domain>/manifest.webmanifest --directory=android
```

During setup, use the permanent package ID, app name, icon, and signing-key
settings. Keep the upload keystore and its passwords private and backed up;
never commit them to Git. Then build from the generated project:

```powershell
Set-Location android
npx --yes @bubblewrap/cli build
```

Upload the generated signed Android App Bundle (`.aab`) to an internal Play
testing track first. Verify the app opens in a verified full-screen TWA, handles
offline/error states sensibly, and that every backend-backed feature uses the
production services.

## Configure Digital Asset Links

After enabling Play App Signing, copy the **App signing key certificate's
SHA-256 fingerprint** from Play Console (not just the local upload-key
fingerprint). Add these variables to the **site** Vercel project:

- `ANDROID_PACKAGE_NAME`: the exact Android application ID, e.g.
  `com.railjourney.pnr`
- `ANDROID_SHA256_CERT_FINGERPRINTS`: one or more colon-separated SHA-256
  certificate fingerprints, separated by commas if needed

Redeploy the site and verify
`https://<production-domain>/.well-known/assetlinks.json` returns a JSON array
with the package ID and Play App Signing fingerprint. If certificate
fingerprints change, update this setting and redeploy. A missing or invalid
configuration intentionally returns HTTP 503 rather than claiming verification
succeeded.

## Play Console submission checks

- Set the generated Android project's target SDK to API 36 or later, as
  required for new mobile apps and updates from August 31, 2026.
- Provide store listing text, screenshots, a high-resolution icon, content
  rating, and the required app-content declarations.
- Link the final privacy policy on the store listing and inside the app.
- Complete the Data safety form to cover local browser storage, PNR queries and
  server cache, requisition details stored in Turso, and relevant service
  providers. Confirm data types and retention against the final deployment.
- Ensure the app offers stable, useful mobile functionality beyond merely
  wrapping a static website. Google Play makes the final policy decision; a
  TWA build does not guarantee approval.

References: [Android Trusted Web Activities guide](https://developer.android.com/develop/ui/views/layout/webapps/guide-trusted-web-activities-version2),
[Bubblewrap CLI](https://github.com/GoogleChromeLabs/bubblewrap),
[Play target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878),
[Data safety form](https://support.google.com/googleplay/android-developer/answer/10787469),
and [functionality policy](https://support.google.com/googleplay/android-developer/answer/9898783).
