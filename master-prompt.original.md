Build a local, 100% distraction-free educational video player inspired by the Khan Academy learning interface. This app is strictly for kids' education: zero YouTube branding, zero external links, zero algorithmic recommendations, and full parental control over the curriculum structure.

\### 1. Project Setup & Tech Stack

\- Work in the current directory `C:\Users\Reuben\Claude Workspace\yt-player`).

\- \*\*Frontend:\*\* \*\*Vite + React + TypeScript + Tailwind CSS\*\* with \*`lucide-react`\*\* for clean, friendly icons.

\- \*\*Backend:\*\* Lightweight \*\*local Node.js / Express server\*\* `server/index.js`) using \*`yt-dlp`\*\* to extract and stream clean video files directly to a native HTML5 `<video>` tag.

\- \*\*Dev Workflow:\*\* Configure Vite's dev proxy `vite.config.ts`) so `/api/*` forwards to the Express server. Use `concurrently` so a single `npm run dev` command starts both the backend and frontend together.

\- \*\*Persistence:\*\* Store all curriculum data, settings, and watch progress in \*`localStorage`\*\* (with JSON Export / Import for backups).

\### 2. Local Backend Proxy (Zero-YouTube Native Stream)

Because browser Same-Origin Policy blocks intercepting video streams from a YouTube iframe directly, handle stream extraction on the local Express backend:

\- \*\*Prerequisite check:\*\* On startup, verify that `yt-dlp` is installed and accessible on the system `PATH` (log a clear error message if missing, e.g., `winget install yt-dlp.yt-dlp`).

\- \*\*Endpoints in `server/index.js`:\*\*

  1\. `GET /api/info/:youtubeId` — Calls `yt-dlp -j --no-playlist https://www.youtube.com/watch?v={id}` to fetch the video's title, duration, and thumbnail URL for easy curation in Parent Mode.

  2\. `GET /api/stream/:youtubeId` — Supports \*\*HTTP Range requests\*\* (required for scrubbing/seeking) and serves the video cleanly to the browser's native `<video>` element:

     - \*\*Cached / Offline-Friendly (Recommended):\*\* On first play (or via a "Download for Offline" button in Parent Mode), download the video to `./cache/{youtubeId}.mp4` using `yt-dlp -f "best[ext=mp4]/best"` and serve the local file with range-streaming support.

     - \*\*Fallback / Live Proxy:\*\* If not cached, extract the direct media URL via `yt-dlp -f "best[ext=mp4]/best" -g` and proxy the HTTP stream with proper `Range` and `Content-Type: video/mp4` headers.

\### 3. Data Model (Hierarchical / Nested Curriculum)

Design a recursive tree structure that supports:

\- \*\*Course / Folder (Playlist of Playlists):\*\* Can contain nested Folders, Playlists, or individual Videos.

\- \*\*Playlist:\*\* An ordered list of Videos (can be manually added by video URL/ID or bulk-imported).

\- \*\*Video:\*\* Stores `id`, `title`, `youtubeId`, `description` (optional parent notes), `duration` (optional), and `completed` status.

\- Include a clean \*\*starter sample curriculum\*\* (e.g., "Math Basics", "Science Explorers") with a couple of educational YouTube video IDs so the UI looks great on first launch.

\### 4. Native HTML5 `<video>` Player (100% YouTube-Free)

Do \*\*not\*\* use the YouTube IFrame API or any `youtube.com` embed code in the browser. Render a \*\*native HTML5 `<video src="/api/stream/{youtubeId}">` player\*\* wrapped in a custom, kid-friendly UI:

\- \*\*Zero YouTube Association:\*\* No YouTube logo, watermark, title links, end cards, pause-screen suggestions, autoplay, or external links can ever appear.

\- \*\*Custom Control Bar:\*\*

  - Play / Pause button (clicking the video surface also toggles Play / Pause)

  - Progress scrubber bar (seekable) with current time / total duration

  - Volume / Mute toggle

  - Playback speed selector `0.75x`, `1x`, `1.25x`, `1.5x`)

  - Fullscreen toggle (on the wrapper container so custom controls remain intact)

\- \*\*End & Loading States:\*\*

  - Show a clean loading spinner while the backend fetches or caches a video for the first time.

  - On `onEnded`, display a clean, custom \*\*"Lesson Complete!"\*\* overlay with two options: \*\*"Replay Lesson"\*\* and \*\*"Next Lesson →"\*\* (if one exists in the current playlist). Never auto-advance or autoplay.

\### 5. Khan Academy–Style UI / UX

\- \*\*Layout:\*\*

  - \*\*Left Sidebar (Collapsible):\*\* Shows the current Course/Playlist tree. Nested folders/playlists expand and collapse cleanly with chevron icons. Each video shows a circle/checkmark status icon `completed` turns green, `in progress` is highlighted). Includes a subtle progress bar at the top of the course (e.g., `3 / 8 lessons completed`).

  - \*\*Main Content Area (Right):\*\*

    - Breadcrumb navigation at the top (e.g., `All Courses > Math > Fractions > Intro to Fractions`).

    - The 16:9 Native Video Player container.

    - Below the player: Lesson title, parent notes/description, a \*\*"Mark as Completed"\*\* toggle button, and \*\*"← Previous"\*\* / \*\*"Next →"\*\* navigation buttons.

\- \*\*Visual Design:\*\*

  - Clean, calm, high-readability aesthetic inspired by Khan Academy (soft off-white background `#F7F8FA`, crisp white cards, deep navy/slate text, gentle teal/blue `#1865F2` accent color, and encouraging green `#00A60E` for completed lessons).

  - Zero ads, zero external links, zero popups.

\### 6. Parent Mode (Curator / Admin Dashboard)

\- Add a subtle lock icon button \*\*"Parent Mode"\*\* in the top-right header.

\- Protect it with a simple configurable \*\*PIN\*\* (default: `1234`, changeable in settings) so kids don't accidentally edit or delete courses.

\- Inside Parent Mode, provide:

  - \*\*Curriculum Builder:\*\* Create, rename, reorder (Up/Down buttons), and delete Courses/Folders, Playlists, and Videos at any nesting depth.

  - \*\*Smart Link Parser:\*\* Paste any YouTube URL format `youtube.com/watch?v=...`, `youtu.be/...`, `youtube.com/embed/...`, `youtube.com/shorts/...`, or raw 11-char ID) and automatically extract the `youtubeId` and fetch metadata via `/api/info/:youtubeId`.

  - \*\*Bulk Add:\*\* Allow pasting multiple YouTube URLs (one per line) to quickly populate a playlist.

  - \*\*Offline Cache Control:\*\* Optional "Download for Offline" button per video/playlist to pre-populate `./cache/`.

  - \*\*Backup & Restore:\*\* Export the entire curriculum + settings to a `.json` file, and Import from a `.json` file.

  - \*\*Progress Reset:\*\* Option to reset completion checkmarks for a course or globally.

\### 7. Build & Verification Steps

1\. Scaffold both the Express server and Vite React app cleanly in the current directory.

2\. Keep modules clean and separated:

   - `server/index.js` `yt-dlp` info & range-streaming/caching endpoints)

   - `src/types/curriculum.ts` (recursive data types & helpers)

   - `src/utils/youtube.ts` (URL parsing & `/api/info` helper)

   - `src/components/VideoPlayer.tsx` (native HTML5 `<video>` player + custom controls + overlays)

   - `src/components/Sidebar.tsx` (nested Khan Academy-style navigation tree)

   - `src/components/ParentModal.tsx` (PIN gate, curriculum editor, JSON import/export)

   - `src/App.tsx` (layout, state persistence, breadcrumbs, next/prev logic)

3\. Run `npm run build` to verify TypeScript compiles and the frontend builds with zero errors.
