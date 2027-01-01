Build an Android app for "Learning Room", a distraction-free video player for children. The existing web app and server are in C:\\Users\\Reuben\\Claude Workspace\\yt-player (Vite + React + TypeScript client, Express 5 server, SQLite). The Android app's premium features must depend on the account's subscription status as held by that server. The server is the only source of truth.

First, before writing code:

- Read the server's account, session, payment and curriculum-sync code, the README and tasks.md.
- Report how accounts sign in, how premium status is stored and expires, and whether payment is a one-time order or a recurring subscription. Do not assume.
- List the server changes the app needs and propose a plan. Wait for approval.

App requirements:

- Kotlin and Jetpack Compose, in a new folder outside the yt-player repo.
- Server address set in one build config value; HTTPS only.
- Sign in with the same passkey created on the website, or create a new one in the app. Reuse the existing scheme; if the browser cookie session does not suit a native app, propose a revocable per-device token. Store credentials with the Android Keystore.
- Fetch the premium status (status and expiry) on launch, on resume and before premium actions. Never decide it from anything the device can edit.
- Offline: honour the last verified status for up to 7 days, never past its expiry. Make the period configurable.
- When premium lapses, keep the child's lessons and progress on the device and turn off only the premium features. State which those are.
- Sync the curriculum using the server's existing rules, including version conflicts.
- Playback must match the web app: no YouTube title bar, suggestions or links out, no cropping of non-16:9 videos, and it must work where www.youtube.com and m.youtube.com are blocked by DNS.
- Parent area behind a PIN.
- Premium is a monthly auto-renewing subscription, paid through Razorpay. The app can subscribe and cancel, as can the website.

Payments and distribution:

- Use the Razorpay Android SDK. The server's webhook, not the app, decides whether premium is active.
- Sign-up and payment are only in the parent area. No upsell in the child's view.
- This app is not published on Google Play. Ship a signed APK.
- No ads, no tracking SDKs, minimum data collection.

Done means:

- Server changes have tests, and the existing tests and web app still work.
- App tests cover active, expired, revoked, refunded, cancelled, failed-renewal and offline states.
- A debug APK and a signed release APK build, with a README on configuring and running it.
- You say plainly what you could not test.
