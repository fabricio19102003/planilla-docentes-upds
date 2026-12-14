# SIPAD as an installable PWA

SIPAD becomes one installable app «SIPAD» with UPDS icons, an app-shell service worker that never caches user data, a «Sin conexión» screen and an update prompt after deploys.
Branch `feat/pwa` from master 6d54df3 (production). Delivery: work-unit commits; PR, merge and deploy only when the user asks. No backend change, no migration, no new dependency (hand-written service worker). Runner: frontend `npm run test:*`, `npx tsc -b`, `npm run lint`, `npm run build`, `npx playwright test`.

## Specs

- **S1 · One app.** "necesito que me ayudes a reisar que ya podamos convertir a sipad en una pwa". User decision «Una sola "SIPAD"»: one web app manifest
  at the root (`name` «SIPAD — UPDS», `short_name` «SIPAD», `start_url` "/", `scope` "/", `display` standalone, `lang` es, theme and background
  colours from SIPAD tokens, icons 192, 512, 512 maskable, plus 180 apple-touch-icon); opening the installed app lands each user in their portal
  through the existing routing (staff /, teacher /portal, student /estudiante via its own session).
- **S2 · Icons.** User decision «Logo UPDS que ya usan»: build the icon set from the UPDS logo already present in SIPAD's frontend (or the exam
  system's UPDS logo if SIPAD has none) — PNGs 192/512/512-maskable(safe zone)/180, and a branded favicon replacing Vite's default.
- **S3 · Offline = message only.** User decision «Pantalla "Sin conexión"»: the service worker caches only the app shell (index.html for
  navigations as a fallback, hashed /assets/* at runtime cache-first, icons, manifest, offline page); it NEVER caches /api/*, /uploads/*,
  /health, /ready, any request with an Authorization header, non-GET requests or cross-origin requests. Navigations are network-first; when
  offline they show the «Sin conexión» page (Spanish, UPDS branding, retry). Old caches are removed on activate.
- **S4 · Updates.** After a deploy the new service worker waits; the app shows a clear «Hay una nueva versión de SIPAD» prompt with
  «Actualizar» that activates it and reloads (no blind skipWaiting); a stale chunk after a deploy never leaves a blank screen.
- **S5 · Privacy on shared devices.** Logout (staff/teacher and student) clears the React Query cache and asks the service worker to clear its
  runtime caches; no user data is ever persisted by the PWA.
- **S6 · Serving and metadata.** index.html: `<link rel="manifest">`, `theme-color` for light and dark, apple-touch-icon and Apple metas,
  `lang="es"`. nginx (deploy/nginx/app-nginx.conf): `/sw.js` and the manifest served with no-store/no-cache and the manifest with
  `application/manifest+json`. The service worker registers only in production builds (dev and e2e unaffected).

## Tasks

- T1 · S1-S6 · manifest, icons, sw.js, offline page, registration + update prompt, logout cleanup, index.html, nginx; tests · worker · commit —
- T2 · all · verify on a production build (installability in Chromium, offline, update flow, no API caching) · verify · —

## Log

- L1 (user, verbatim): "ok perfecto ahora nececesito que me ayudes a reisar que ya podamos convertir a sipad en una pwa"
- L2 (decisions): «Una sola "SIPAD"»; «Pantalla "Sin conexión"»; «Logo UPDS que ya usan».
- L3 (evidence): no manifest/SW/icons today (only Vite's favicon.svg); /manifest.*, /sw.js return index.html 200 (SPA fallback); prod
  headers: HTTPS+HSTS, index.html no-cache, /assets immutable 1y, no CSP; app nginx mime.types lacks webmanifest; tokens in localStorage
  (auth_token, student_token) sent as Bearer → an API-caching SW would leak data between users; staff logout does not clear the query cache.
- L4 (decision): the user provided official logos in /home/pedro/Imágenes/Logos ("puedes usar el logo que mejor te parezca"); chosen: logo-upds-blanco.png cropped to the isotype only (wordmark unreadable at icon sizes), white on SIPAD brand blue.
- L5 (verify T2, real nginx 1.27.4/1.27.5): S2/S3/S5/S6 PASS (no user data cached; headers correct; logout clears; dev unaffected). FAIL S1: a student with a valid student_token opening start_url "/" lands on the staff /login instead of /estudiante. FAIL S4: with two SIPAD tabs, after tab 1 accepts the update, tab 2 keeps the prompt and «Actualizar» does nothing (applyUpdate posts SKIP_WAITING to an already-active worker, no second controllerchange; registerServiceWorker.ts:71-82). Advisory: BUILD_ID hashes only dist/index.html, so a deploy changing only icons/manifest/offline page never installs a new worker; a renamed placeholder stamps nothing silently.
