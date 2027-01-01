# Distraction-free video player for kids (VPS-hostable)

Build a distraction-free educational video player with a Khan Academy-style interface. It is strictly for kids' education: no recommendations, no external links, no visible YouTube branding or controls, and full parental control over the curriculum. It must run on a VPS.

> Changed from the original (see `master-prompt.original.md`): **yt-dlp is gone.** It is blocked on server IPs unless given account cookies, which puts the account at risk. The server now never fetches video from YouTube.

## 1. Stack

- Work in `C:\Users\Reuben\Claude Workspace\yt-player`.
- Frontend: Vite + React + TypeScript + Tailwind CSS, `lucide-react` icons.
- Backend: small Node.js / Express server (`server/index.js`).
- `npm run dev` starts both (Vite proxies `/api` and `/media`). `npm run build && npm start` serves the built app from Express in production.
- Persistence: curriculum, settings and progress in `localStorage`, with JSON export / import.

## 2. Video sources

Each video is one of two kinds.

**A. YouTube (embed).** Uses the official YouTube IFrame Player API in the viewer's browser, so playback comes from the viewer's own connection. Distractions are removed like this:

- `controls=0`, `disablekb=1`, `fs=0`, `rel=0`, `iv_load_policy=3`, `playsinline=1`; `youtube-nocookie.com` by default.
- The iframe is three times as tall as the visible 16:9 box and centred, so the title bar, logo and "More videos" shelf fall outside it.
- A shield covers the iframe, so nothing inside YouTube can be clicked or tapped.
- An opaque cover hides the frame before the first play, while paused and after the end.
- Optional per-video trim (start / end seconds) to cut intros and creator end-screen cards.
- If the browser refuses to start playback from our button (possible on iOS), let one tap reach the video.

Known limits, to be stated in the README: YouTube may play ads, which an embed cannot remove (a setting switches to `youtube.com` so a signed-in Premium account can apply); some videos forbid embedding; covering and cropping the player goes against YouTube's embedded-player terms.

**B. Own file (no YouTube at all).** MP4 / WebM files the parent copies into `./media/` on the server, or any direct video URL. Played in a native `<video>` element. No ads, no branding.

## 3. Server

- `GET /api/info/:youtubeId`: title and thumbnail from YouTube's public oEmbed endpoint (no key, no cookies). Reports clearly when a video is missing or not embeddable. Only a valid 11-character ID is accepted.
- `GET /api/media`: lists video files in `./media/`.
- `/media/*`: serves those files with HTTP Range support.
- Optional `APP_PASSWORD` environment variable puts the whole site behind HTTP Basic auth.
- No endpoint writes to the server.

## 4. Data model

A recursive tree:

- **Folder / course:** contains folders, playlists or videos.
- **Playlist:** ordered list of videos.
- **Video:** `id`, `title`, source (`youtubeId` or file URL), optional `description`, `duration`, `trimStart`, `trimEnd`, and `completed`.

Include a small starter curriculum ("Math Basics", "Science Explorers") using videos verified to be embeddable.

## 5. Player

One custom control bar for both source kinds: play / pause (clicking the picture also toggles), seek bar with current and total time, volume / mute, speed (0.75x, 1x, 1.25x, 1.5x), fullscreen of the wrapper. Loading spinner. Clear error message if a video cannot play. At the end show "Lesson Complete!" with **Replay Lesson** and **Next Lesson →** (if there is one in the same list). Never autoplay or auto-advance.

## 6. UI

- Collapsible left sidebar with the tree, chevrons, status icons (completed green, in progress highlighted) and a course progress bar ("3 / 8 lessons completed").
- Main area: breadcrumbs, 16:9 player, title, parent notes, "Mark as Completed" toggle, Previous / Next.
- Calm high-readability look: background `#F7F8FA`, white cards, navy/slate text, accent `#1865F2`, completed `#00A60E`.
- Usable on a tablet. No ads of our own, external links or popups.

## 7. Parent Mode

Lock button top right, PIN gate (default `1234`, changeable). Inside:

- Curriculum builder: create, rename, reorder (up / down), delete at any depth.
- Link parser: `watch?v=`, `youtu.be/`, `/embed/`, `/shorts/`, `/live/`, raw 11-character ID; fetches the title automatically.
- Bulk add: one link per line.
- Add own file from `./media/` or by URL.
- Backup / restore as `.json`.
- Reset progress for one course or everything.

The PIN is a guard against children, not security: it lives in the browser.

## 8. Build and verify

- Modules: `server/index.js`, `src/types/curriculum.ts`, `src/utils/youtube.ts`, `src/components/{VideoPlayer,Sidebar,ParentModal}.tsx`, `src/App.tsx`.
- `npm run build` has zero errors; unit tests pass; check the real app in a browser.
- Track work in `tasks.md`.
- README with run and VPS deployment steps.
