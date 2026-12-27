# Rail Journey

Unofficial Indian Railways utility with three features only: PNR status, the NS 871(A)
emergency quota form, and Track Train. Do not add features unless asked.

## Stack and layout

- `server.js`: Express API and security headers. `rail-enquiries.js`: calls the train service.
  `turso-cache.js`: shared cache (`@libsql/client`, remote only, keys hashed).
- `public/`: plain HTML, CSS and JavaScript. No framework, TypeScript, Tailwind or build step.
- `service-worker.template.js`: offline and share-to-app support (kept outside `public/`).
- `ntes_service/`: Flask adapter for the unofficial `ntes-client` library.
- Hosting: two Vercel projects, the site and the train service. A push to `main` deploys both.

## Commands

- Run locally: `npm run dev`
- Site tests: `npm test`
- Train service tests: `ntes_service/venv/Scripts/python.exe -m unittest discover -s ntes_service`
- Live site check: `node scripts/check-live.js`
- Test without touching the real database: set `USE_MOCK=true` and blank `TURSO_DATABASE_URL`
  and `TURSO_AUTH_TOKEN`. The local `.env` database is not the live one.

## Rules

- Ask before pushing. A push goes live.
- The default signer details in `public/requisition.js` stay as they are (owner's decision).
- Never put secrets, personal details or real PNRs in the code, tests or logs. The repo is public.
- Run both test suites before committing. Add a test with every bug fix.
- The security policy blocks inline scripts, styles and event handlers, and other sites.
  Headers are in both `server.js` and `vercel.json`; keep them the same. Vercel serves
  `public/` itself, so headers for those files only come from `vercel.json`.
- A new file in `public/` that pages need offline goes in `APP_ASSETS` in the service worker.
- New on-screen text needs a Hindi entry in `public/i18n.js`. The printed form stays in English.
- Keep screen text at 12px or larger, and check light and dark themes at phone width.
- Python and Node versions are fixed on purpose. Change them only as a deliberate upgrade.

## Which skill to use

| Task | Skill |
|---|---|
| Change how a page looks | `frontend-design`: keep the current navy and gold style, no redesign unless asked |
| Review a page | `web-design-guidelines`, `accessibility` |
| Phone and installed-app behaviour | `mobile-native` |
| Speed and search | `performance`, `core-web-vitals`, `seo` |
| Full review | `web-quality-audit`, `best-practices` |
| API changes | `api-and-interface-design` |
| Security | `security-and-hardening`, `client-side-security` |
| Database | `turso-cloud` |
| Hosting and caching | `vercel-functions`, `cdn-caching`, `env-vars` |
| Bugs and tests | `debugging-and-error-recovery`, `test-driven-development` |
| GitHub workflows and monitoring | `ci-cd-and-automation`, `observability-and-instrumentation` |
| Browser testing | `webapp-testing` (needs Playwright for Python, which is not installed) |

Where a skill suggests a framework, build tool or new paid service, follow this file instead.
The script in `web-quality-audit` needs `jq`, which is not installed.

Skip plugins made for Next.js, Tailwind, Supabase, Docker, Three.js, TypeScript or Prisma:
this project uses none of them.
