# Tasks

Source: `master-prompt.md`. `[x]` = done and verified.

## Setup
- [x] T1 Rewrite the prompt to drop yt-dlp (original kept as `master-prompt.original.md`)
- [x] T2 Scaffold Vite + React + TS + Tailwind, Express, `npm run dev` / `build` / `start`

## Server
- [x] T3 `/api/info/:youtubeId` via oEmbed, with ID validation
- [x] T4 `/api/media` and `/media/*` with Range support
- [x] T5 Optional `APP_PASSWORD`, serve `dist/` in production

## Data
- [x] T6 Recursive curriculum types and helpers, URL parser
- [x] T7 localStorage persistence, import validation, starter curriculum (videos verified embeddable)
- [x] T8 Unit tests for helpers and parser

## Player
- [x] T9 YouTube engine: cropped iframe, shield, opaque covers, trim, tap fallback, retry (seek and tap fallback: see T18, T19)
- [x] T10 File engine: native `<video>`
- [x] T11 Control bar, spinner, errors, "Lesson Complete!" overlay

## UI
- [x] T12 Sidebar tree with status and progress
- [x] T13 Layout: breadcrumbs, lesson details, mark complete, previous / next, responsive
- [x] T14 Parent Mode: PIN, builder, link parser, bulk add, own files, backup, reset, settings

## Verify and ship
- [x] T15 `npm run build` and tests clean
- [x] T16 Browser check of the built app in automated Chrome: YouTube play, pause, trimmed end, Next Lesson; own file; Parent Mode; narrow screen
- [x] T17 README with VPS deployment

## Parent Mode search
- [x] T29 Search and list videos, playlists and channels without `www.youtube.com`; + to add
- [x] T30 Parent Mode in tabs and panes; checked in headless Edge at desktop and phone widths

## Needs a person (could not be checked here)
- [ ] T18 Seek, replay and resume on a YouTube lesson in a normal browser. Automated Chrome stalls or errors after a seek, also with a bare YouTube embed.
- [ ] T19 Try on the kid's tablet (especially iPad: tap-to-start and no native fullscreen on iPhone)
- [ ] T20 Deploy to the VPS and check playback and ads from there

## Premium cloud sync (master-prompt section 9)
- [x] T21 Passkey accounts: 256-bit token, HMAC storage, one-time save screen, session cookie, rotation, account deletion (9.1)
- [ ] T22 Razorpay payments: create order, verify signature, idempotent webhook, refund and dispute handling (9.2). Built; tests and a browser run pass with a stand-in for Razorpay. Open until T28.
- [x] T23 Server database and API: tables, endpoints, status codes (9.3)
- [x] T24 Curriculum sync: schema validation, size limits, YouTube-only sources, version conflicts, first-sync choice, offline retry (9.4)
- [x] T25 Security hygiene: rate limits, HTTPS headers, CSRF guard, log redaction, secrets, backups, npm audit (9.5)
- [x] T26 Owner role: `OWNER_TOKEN_HASH`, own-file routes restricted to owner (9.6)
- [ ] T27 Acceptance criteria from 9.7 all pass, README documents env vars, webhook URL and data deletion (9.7). README done and every criterion passes except a real test-mode payment. Open until T28.
- [ ] T28 Needs a person: make one payment with Razorpay test-mode keys on the HTTPS site, then a refund, and check the webhook in the log
- [x] T31 Videos that are not 16:9 are no longer cropped at top and bottom
- [x] T32 Installable as an app (PWA): manifest, icons, service worker
- [ ] T33 Premium as a monthly Razorpay subscription: create, webhook, cancel, cancel before account deletion (10.2). Built and tested against a stand-in; open until a test-mode subscription has been paid, renewed and cancelled.
- [x] T34 App device tokens, `X-Device-Token`, device list in the Account panel (10.2A 1-4)
- [x] T35 Signed premium status `/api/entitlement` (10.2A 5-6)
- [x] T36 Web Account panel for monthly premium: price, renewal date, cancel
- [x] T37 Android app (master-prompt 10.3 to 10.7), in ../yt-player-android
- [ ] T38 Android: release build against the real server, and a test-mode payment from the app (needs a person, see BACKLOG.md)
