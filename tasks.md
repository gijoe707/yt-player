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

## Needs a person (could not be checked here)
- [ ] T18 Seek, replay and resume on a YouTube lesson in a normal browser. Automated Chrome stalls or errors after a seek, also with a bare YouTube embed.
- [ ] T19 Try on the kid's tablet (especially iPad: tap-to-start and no native fullscreen on iPhone)
- [ ] T20 Deploy to the VPS and check playback and ads from there
