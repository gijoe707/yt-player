# Distraction-free video player for kids (VPS-hostable)

Build a distraction-free educational video player with a Khan Academy-style interface. It is strictly for kids' education: no recommendations, no external links, no visible YouTube branding or controls, and full parental control over the curriculum. It must run on a VPS.

> Changed from the original (see `master-prompt.original.md`): **yt-dlp is gone.** It is blocked on server IPs unless given account cookies, which puts the account at risk. The server never fetches video from YouTube, for any account tier.

## 1. Stack

- Work in `C:\Users\Reuben\Claude Workspace\yt-player`.
- Frontend: Vite + React + TypeScript + Tailwind CSS, `lucide-react` icons.
- Backend: small Node.js / Express server (`server/index.js`).
- `npm run dev` starts both (Vite proxies `/api` and `/media`). `npm run build && npm start` serves the built app from Express in production.
- Persistence: curriculum, settings and progress in `localStorage`, with JSON export / import. The free, local-only mode never needs the server. Section 9 adds optional server sync for paying users.

## 2. Video sources

Each video is one of two kinds.

**A. YouTube (embed).** Uses the official YouTube IFrame Player API in the viewer's browser, so playback comes from the viewer's own connection. Distractions are removed like this:

- `controls=0`, `disablekb=1`, `fs=0`, `rel=0`, `iv_load_policy=3`, `playsinline=1`; `youtube-nocookie.com` by default.
- The iframe is three times as tall as the visible 16:9 box and centred, so the title bar, logo and "More videos" shelf fall outside it. For a video narrower than 16:9 the iframe is narrowed to match, so nothing of the picture is cut off.
- A shield covers the iframe, so nothing inside YouTube can be clicked or tapped.
- An opaque cover hides the frame before the first play, while paused and after the end.
- Optional per-video trim (start / end seconds) to cut intros and creator end-screen cards.
- If the browser refuses to start playback from our button (possible on iOS), let one tap reach the video.

Known limits, to be stated in the README: YouTube may play ads, which an embed cannot remove (a setting switches to `youtube.com` so a signed-in Premium account can apply); some videos forbid embedding; covering and cropping the player goes against YouTube's embedded-player terms.

**B. Own file (no YouTube at all).** MP4 / WebM files the operator copies into `./media/` on the server, or any direct video URL. Played in a native `<video>` element. No ads, no branding.

## 3. Server

- `GET /api/info/:youtubeId`: title and thumbnail from YouTube's public oEmbed endpoint (no key, no cookies). Reports clearly when a video is missing or not embeddable. Only a valid 11-character ID is accepted.
- `GET /api/youtube/search` and `GET /api/youtube/list/:id`: search for videos, playlists and channels, and list their videos. Metadata only, Restricted Mode on, rate limited, and no request to `www.youtube.com` or `m.youtube.com` (networks may block them).
- `GET /api/media`: lists video files in `./media/`.
- `/media/*`: serves those files with HTTP Range support.
- Optional `APP_PASSWORD` environment variable puts the whole site behind HTTP Basic auth. (Premium accounts in section 9 log in on top of it. Only the Razorpay webhook, which checks its own signature, is let through without it.)
- Apart from the premium endpoints in section 9, no endpoint writes to the server.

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
- Premium UI (section 9) is confined to a Settings / Account panel behind Parent Mode. It never shows upsell banners in the child's view.

## 7. Parent Mode

Lock button top right, PIN gate (default `1234`, changeable). Inside:

- Two tabs, Lessons and Settings & account, so little scrolling is needed. Lessons shows the curriculum tree beside the add tools (one at a time on a phone).
- Search with a results list and a + button for videos, playlists and channels.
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

## 9. Premium Accounts & Server-Side Curriculum Sync (Razorpay)

Add an optional **Premium Cloud Sync** tier. A paying user's curriculum (folders, playlists, YouTube links, notes, progress) is saved on the server so it follows them across devices. The free local mode stays fully working and unchanged.

### 9.0 Scope and principles

- **Metadata only for customers.** The server stores curriculum JSON, YouTube IDs and progress. It never downloads, caches or proxies video for customer accounts. This applies to everyone except the owner's own files (9.6).
- **Zero personal data.** No email, phone, name or password is asked for or stored. Razorpay collects any payer details on its own checkout; we keep only its order and payment IDs.
- **Off by default.** Without `SERVER_PEPPER` the premium routes do not exist.
- **Free mode is untouched.** Without an account, the app behaves exactly as sections 1–8 describe.
- **Sections 1 and 3 are amended** by this section: the server now accepts writes, but only on the premium routes listed below.

### 9.1 Passkey accounts

- **Creation:** `POST /api/auth/create-passkey` generates a random 256-bit token with `crypto.randomBytes(32)`, encoded as base32 in groups of four for readability (e.g. `K7QM-2XDP-...`). Never use MD5, or any value that is not cryptographically random.
- **Storage:** the server stores only `HMAC-SHA256(SERVER_PEPPER, token)` in `accounts.token_hash`. The raw token is never stored or logged. Because the token already has 256 bits of entropy, a fast keyed hash is enough; a slow KDF such as Argon2 adds nothing here.
- **Lookup:** the client sends the token once, at login. The server computes the HMAC and looks up the row. Compare with `crypto.timingSafeEqual`.
- **One-time save screen:** after creation, show a full-screen "Save this passkey" step with:
  - the passkey in large monospace text,
  - a **Copy** button and a **Download .txt** button,
  - a warning that losing it means losing access to the saved curriculum, and that it cannot be recovered,
  - a required checkbox ("I have saved my passkey"). The Continue button stays disabled until it is ticked.
- **Sessions:** the passkey is sent only at login. Login returns a session cookie (`HttpOnly`, `Secure`, `SameSite=Strict`, 30-day expiry). Later requests use the cookie, so the passkey does not sit in JavaScript or in every request. Log out clears the cookie.
- **Rotation:** a logged-in user can rotate the passkey (`POST /api/auth/rotate`). This issues a new token and invalidates the old one and all other sessions.
- **Account deletion:** `DELETE /api/account` removes the account, its curriculum and its sessions, and states that payment records are kept for legal tax purposes. Required under India's DPDP Act for user-initiated erasure.

### 9.2 Payments (Razorpay)

> Premium is now a monthly subscription. Section 10.2 replaces the one-time order described here.

All Razorpay secrets are server-side environment variables: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`. The price is set by `PREMIUM_PRICE_PAISE` (integer paise, INR; e.g. 49900 = ₹499). Never put the secret or price logic in the client.

1. **Create order:** `POST /api/billing/create-order` (requires a session). Creates a Razorpay order with amount from `PREMIUM_PRICE_PAISE`, currency `INR`, and a `receipt` of the form `acct_<accountId>_<timestamp>`, kept under the 40-character limit. Rate-limited (see 9.5).
2. **Checkout:** the client opens Razorpay Checkout with the returned `order_id` and public `key_id` only.
3. **Verify:** `POST /api/billing/verify` receives `razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`. The server checks `HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)` against the signature with `timingSafeEqual`. On success it records the payment and sets `premium_status` to active. This is a fast path for the UI only.
4. **Webhook (source of truth):** `POST /api/billing/webhook` reads the **raw request body** (Express raw parser on this route only). It verifies `X-Razorpay-Signature` as `HMAC-SHA256(raw_body, RAZORPAY_WEBHOOK_SECRET)`. It handles `order.paid` and `payment.captured` idempotently: each event ID is stored in `webhook_events` with a unique key, and a repeat is acknowledged with 200 and ignored. Premium is granted only after this confirmation, or after a verified signature from step 3 that the webhook later confirms (it lapses after 72 hours without one).
5. **Refunds and disputes:** `refund.processed` and `payment.dispute.created` revoke premium. Revocation also goes through the idempotent event table.
6. **Unpaid state:** accounts without confirmed payment can log in and see their Account panel with an upgrade button, but every curriculum route returns `402`.

### 9.3 Server API

Tables (SQLite via `better-sqlite3`, or Postgres if the VPS setup prefers it):

- `accounts`: `id`, `token_hash` (unique), `role` (`owner` | `customer`), `premium_status` (`none` | `active` | `revoked`), `created_at`.
- `sessions`: `id`, `account_id`, `session_hash`, `expires_at`.
- `payments`: `id`, `account_id`, `razorpay_order_id` (unique), `razorpay_payment_id`, `amount_paise`, `currency`, `status`, `verified_at`.
- `webhook_events`: `event_id` (primary key), `type`, `received_at`.
- `curricula`: `account_id` (primary key), `payload_json`, `version` (integer), `updated_at`.

Endpoints:

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/auth/create-passkey` | none (rate-limited) | Issue a new passkey and session, with the one-time save step |
| POST | `/api/auth/login` | none (rate-limited) | Validate passkey, set session cookie, return `{ premium_status }` |
| POST | `/api/auth/logout` | session | Clear session |
| POST | `/api/auth/rotate` | session | Issue a new passkey, invalidate old one |
| GET | `/api/account` | none | Whether accounts are on, who is logged in, premium status, price |
| DELETE | `/api/account` | session | Delete account and curriculum |
| POST | `/api/billing/create-order` | session | Create Razorpay order |
| POST | `/api/billing/verify` | session | Verify checkout signature |
| POST | `/api/billing/webhook` | Razorpay signature | Idempotent event handling |
| GET | `/api/curriculum` | session + premium | Load `{ version, updatedAt, data }` |
| PUT | `/api/curriculum` | session + premium | Save, with version check (9.4) |

Status codes: `401` no or invalid session; `402` session valid but not premium; `403` action reserved for the owner role; `409` version conflict; `413` payload too large; `429` rate limited.

### 9.4 Curriculum sync

- **Schema:** the PUT body must pass the same `parseAppData` validation used for JSON import. Unknown fields are rejected, not stored. Settings, including the PIN, are not synced. Schema and count errors answer `400`.
- **Limits:** payload at most 512 KB; at most 2,000 nodes; depth at most 8; titles at most 200 characters; notes at most 2,000 characters.
- **YouTube only for customers:** premium curricula may contain only `youtubeId` sources (11-character ID regex). Own-file and direct-URL sources are rejected with `422`, because they would let a customer point the app at arbitrary hosts or files.
- **Versioning:** each save sends `baseVersion`. The server accepts it only if it matches the stored `version`, then increments `version`. Otherwise it returns `409` with the server copy. The client never silently overwrites newer server data.
- **First-sync rules:**
  - Server empty, local has data: upload local.
  - Server has data, local is empty (new device): download server copy.
  - Both have data and differ: show a choice, "Keep this device's copy", "Use the cloud copy", or "Merge" (merge adds items by ID and keeps the newer `completed` flag per video, by `completedAt`; for other differences this device's version is kept). Never choose for the user.
- **Save timing:** debounce PUTs to one per 3 seconds after the last change. Also save on tab hide.
- **Offline:** if a save fails, keep the local copy and retry with backoff. Show a small "Not saved to cloud yet" indicator.

### 9.5 Security hygiene

- **Rate limits:** auth endpoints 10 attempts per 15 minutes per IP and per passkey hash. `create-order` 20 per hour per account. Use in-memory limits; do not store IP addresses in the database.
- **Transport:** HTTPS only (Caddy, as in the README). Set `Strict-Transport-Security`, keep the existing `Referrer-Policy` and `nosniff` headers.
- **CSRF:** cookie routes accept only `application/json` bodies and `SameSite=Strict`. The webhook route is protected by signature, not cookie.
- **Logs:** never log tokens, session cookies, signatures or full request bodies. Log event IDs, route names and status codes only.
- **Secrets:** all secrets come from environment variables. `.env` is git-ignored. Provide `.env.example` with placeholder values only.
- **Backups:** nightly copy of the database file to a separate location; document restore in the README.
- **Dependencies:** run `npm audit` before each release.

### 9.6 Owner role

- The owner account is set up once by the operator. Its token hash is supplied as `OWNER_TOKEN_HASH`, so no owner token is stored in the repo.
- The owner may use the own-file features in section 2B: files in `./media/`, and direct URLs. These routes are `403` to customers. Once `OWNER_TOKEN_HASH` is set they are `401` to visitors without a login; without it, visitors keep the free-mode access.
- **Dropped:** the earlier idea of downloading YouTube `.mp4` files into `./cache/` is not part of this spec. It would fetch video from YouTube on the server, which section 2 rules out and which puts accounts at risk. If the operator wants offline lessons, they must supply their own video files.

### 9.7 Acceptance criteria

- A new user can create a passkey, save it through the one-time step, and log in on a second browser with it.
- Without a confirmed payment, `GET /api/curriculum` returns `402`.
- A test payment (Razorpay test mode) activates premium through the webhook. Replaying the same webhook event changes nothing.
- A forged webhook signature returns `401` and changes nothing.
- Two devices editing at once: the second save gets `409` and the user is offered the choice in 9.4. No data is lost.
- Sending a payload over 512 KB, or an own-file source, is rejected.
- Logs contain no tokens, cookies or signatures (grep the log file to confirm).
- Free mode still works with the server offline.
- The README documents every environment variable, the Razorpay webhook URL to configure in the dashboard, and the data-deletion route.

### 9.8 Tracking

Add these as tasks T21 onwards in `tasks.md`, one per subsection, and mark them done only after the acceptance criteria in 9.7 pass.

## 10. Android app

A native Android client for the same accounts and server, installed from an APK. It is not published on Google Play. Premium features depend on the account's status as held by the server, which is the only source of truth.

### 10.0 Before writing code

Read `server/premium.js`, `server/db.js`, `server/app.js`, `server/validate.js`, `src/utils/sync.ts`, `README.md` and `tasks.md`. Confirm that 10.1 still describes them, read the current Razorpay Subscriptions and Android SDK documentation, then propose a plan, including the choices marked **decide**. **Wait for approval.**

### 10.1 What exists today

- **Sign-in:** a passkey (section 9.1). Login sets a `__Host-` session cookie that lasts 30 days. The server stores only HMACs.
- **Premium:** `accounts.premium_status` (`none`, `active`, `revoked`), recomputed from `payments` on each request. The owner is always premium.
- **Payment:** a one-time Razorpay order, not a subscription. A webhook-confirmed payment never expires; only a refund or dispute revokes it. A checkout signature without its webhook lapses after 72 hours.
- **Expiry:** none is stored or returned. Section 10.2 adds it.
- **Premium features:** cloud sync (`/api/curriculum`) only. Own files are tied to the owner role, not to payment.

### 10.2 Monthly premium (changes section 9.2, web and app)

Premium becomes an auto-renewing monthly Razorpay subscription. Check event names, signature format and SDK use against Razorpay's current documentation.

- **Plan:** one monthly INR plan, set by `RAZORPAY_PLAN_ID`. The plan holds the price; it replaces `PREMIUM_PRICE_PAISE`.
- **Start:** `POST /api/billing/create-subscription` replaces `create-order`, and `/api/billing/verify` checks the subscription's checkout signature. One live subscription per account.
- **Source of truth:** the signed, idempotent webhook. Activation and each successful charge set the paid-until date to the end of the billed period. Events arriving late or out of order must not shorten or lengthen it wrongly.
- **Lapse:** premium is active until the paid-until date. A failed renewal, cancellation or halt ends it then. A refund or dispute revokes it at once. **Decide** on extra days while Razorpay retries a failed renewal (suggested: 3).
- **Cancel:** `POST /api/billing/cancel` stops renewal and keeps premium to the end of the paid period. Both web and app show the price, the next renewal date and a Cancel button.
- **Account deletion** cancels the subscription first. If Razorpay cannot be reached, do not delete; say so and let the user retry.
- **Lost passkey:** the user cannot log in to cancel, so the save screen says to cancel through Razorpay or the UPI / bank mandate, and the README tells the operator how to cancel by payment ID.
- **Existing one-time payers:** **decide**; suggested: they keep premium with no expiry.
- **Owner:** always premium, no subscription.

### 10.2A Server changes for the app

Each needs tests. The web app must keep working.

1. **Device tokens.** New table `device_tokens` (`id`, `account_id` with cascade delete, `token_hash` unique, `label`, `created_at`, `last_used_at`). The token is 256 random bits, stored as an HMAC with `SERVER_PEPPER`, shown to the app once, and revocable. **Decide** whether it expires after long disuse.
2. **Routes.** `POST /api/auth/device` (passkey and label, returns a token; same rate limits as login), `GET /api/auth/devices`, `DELETE /api/auth/devices/:id` (a token may also revoke itself). The web Account panel lists devices and can remove them. Sign-up from the app uses the existing `create-passkey` route, then `auth/device`.
3. **Header.** Send the token as `X-Device-Token`, not `Authorization`: `APP_PASSWORD` already uses `Authorization: Basic`, and the app must send both when it is set. Account, billing and curriculum routes and `/media` accept either a session cookie or a device token. A token that is sent but unknown answers `401`, so the app can tell "revoked" from "signed out".
4. **Revocation.** Passkey rotation, account deletion (including the owner, whose account row stays) and a changed `OWNER_TOKEN_HASH` delete device tokens as they delete sessions.
5. **Status.** `GET /api/entitlement` returns `{ accountId, role, premiumStatus, expiresAt, renews, issuedAt }` signed by the server (Ed25519; private key in an environment variable, public key built into the app). `expiresAt` is the paid-until date (`null` for the owner and any lifetime account); for a checkout not yet confirmed by webhook it is at most 72 h ahead.
6. **Docs.** New variables and webhook events in `.env.example` and `README.md`.

### 10.3 App

- Kotlin and Jetpack Compose, in `C:\Users\Reuben\Claude Workspace\yt-player-android`, outside this repo.
- Server address in one build config value. HTTPS only; cleartext traffic disabled.
- **Sign in** with the same passkey created on the web, typed or pasted. No separate app password.
- **Sign up** in the app too: create a passkey, then the one-time save step of section 9.1. The passkey works on the web.
- **Subscribe and cancel** in the app with the Razorpay Android SDK (10.7). Delete the account from the app.
- Device token (and `APP_PASSWORD`, if used) encrypted with an Android Keystore key and left out of backups.
- Works without an account as the free, local-only app.
- Child view as in sections 5 and 6: lesson tree, breadcrumbs, player, completion and progress. Never autoplay.
- Parent area behind a PIN (section 7): add by search or link, build and reorder the curriculum, reset progress, back up and restore in the web app's JSON format, sign up, sign in and out, subscribe, cancel and delete the account. Search uses the server's `/api/youtube/*` and `/api/info` routes; the app calls no YouTube API itself.

### 10.4 Premium and offline

- Fetch the entitlement on launch, on resume and before each premium action. Verify its signature. Never decide premium from a flag the device can edit.
- Offline: honour the last verified entitlement for up to `OFFLINE_GRACE_DAYS` (build config, default 7), never past `expiresAt`. A clock set back must not extend it: compare with `issuedAt`, the latest time seen and `elapsedRealtime`.
- `401`, `402` or a signed `revoked` ends premium at once. A network error does not.
- An offline device cannot learn of a renewal, so after `expiresAt` premium pauses until it connects.
- When premium lapses, keep all lessons and progress on the device and stop only cloud sync. Keep unsent changes so they can upload if premium returns.
- Cloud sync needs the network, so during the offline period changes are only queued.

### 10.5 Curriculum sync

Port the behaviour of section 9.4 and `src/utils/sync.ts`, with the same tests: `baseVersion` and `409`, the three-way first-sync choice, the merge rules, debounced saves and retry. Send only the fields `server/validate.js` accepts (it rejects unknown ones). Settings and the PIN are never synced. Only the owner may sync own-file lessons.

### 10.6 Playback

It must match the web app (section 2A and `src/components/engines.tsx`).

- YouTube: a WebView running the IFrame API, with the loader from the server's `/api/youtube-iframe-api.js` and the `youtube-nocookie.com` host. No request to `www.youtube.com` or `m.youtube.com`, which DNS may block.
- Same hiding: frame three times the box height, shield, cover before play, when paused (if set) and at the end, custom controls.
- No cropping: `/api/info/:id` returns `aspect`; narrow the frame when it is below 16:9.
- Block every WebView navigation and new window away from the player page. No JavaScript bridge to anything beyond player control.
- Give the page the server's origin as its base URL, or YouTube refuses to play (error 153).
- Own files play with Media3.

### 10.7 Payments and distribution

- **Gateway:** Razorpay. The app gets the public key ID and subscription ID from the server and opens the Razorpay Android SDK. No secret or price logic is in the app.
- After checkout the app sends the signature to `/api/billing/verify`, then reloads the entitlement. The app never grants premium from the SDK's success callback alone.
- Sign-up, payment, cancel and delete are only in the parent area, behind the PIN. The child view never shows upsell.
- Payer details are collected by Razorpay, not by the app or server.
- **Not on Google Play.** Ship a signed release APK with its keystore kept out of the repo. The README covers installing it and updating it. **Decide** where it is downloaded from and whether the app checks for updates.
- Still no ads, analytics or tracking SDKs, and collect no more data than sync and payment need. Report what the Razorpay SDK itself collects.

### 10.8 Done means

- Server changes are tested; existing tests and the web app still work.
- App tests cover active, expired (unconfirmed payment and offline period), revoked (device and passkey rotation), refunded, cancelled, failed-renewal and offline states, and clock rollback.
- A debug APK and a signed release APK build, with a README on configuring and running it.
- Playback checked on a real device or emulator, including a 4:3 video.
- A test-mode subscription, renewal and cancellation from both web and app. This needs a person with Razorpay test keys and Subscriptions enabled on the account.
- The report says plainly what could not be tested.
- Tracked in `tasks.md`, T33 onwards.
