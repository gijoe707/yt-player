# Backlog: needs your attention

## Web and server

- [ ] Razorpay: enable Subscriptions, create a monthly INR plan, and set test keys, webhook secret and `RAZORPAY_PLAN_ID` in `.env`. Replace `PREMIUM_PRICE_PAISE` there: with the other Razorpay variables set and no plan ID, the server now refuses to start.
- [ ] Choose the monthly price (it is set in the Razorpay plan).
- [ ] On the deployed HTTPS site: subscribe in test mode, see a renewal, cancel, and refund once. Event names and signature format follow Razorpay's docs but have only met a stand-in (T33, also T28).
- [ ] Add the subscription events to the webhook in the Razorpay dashboard (list in README).
- [ ] Run `npm run entitlement-key`; the private key goes in the server's `.env`, the public key in the app build.
- [ ] Confirm the choices made: 3 grace days; one-time payers keep premium; app tokens never expire (10 per account); 120 monthly cycles.
- [ ] Ask Razorpay whether an app installed outside Google Play needs approval before live payments.

## Android app

- [ ] Set `serverUrl` (https) and `entitlementPublicKey` in `../yt-player-android/local.properties`, then rebuild the release APK. The one built now has a placeholder address: YouTube videos play in it, but search, sign-in, premium and sync will not work.
- [ ] Back up `%USERPROFILE%\.android\learning-room-release.jks` and `../yt-player-android/keystore.properties`. Without both, no update can be installed over an existing copy.
- [ ] Put `ENTITLEMENT_PRIVATE_KEY` on the server, or the app signs in but never shows premium.
- [ ] With Razorpay test keys, pay and cancel once from the app. Only the checkout sheet opening was tried (with a fake key); the success callback has never run.
- [ ] Check what the Razorpay Android SDK collects, against the "minimum data, no tracking" rule.
- [ ] Decide where the APK is downloaded from.
- [ ] `../yt-player-android` is not a git repository yet. Say if it should be one, and where to push it.
- [ ] Not tried on a device: own video files (owner), a site with `APP_PASSWORD`, backup and restore, PIN change, adding a whole playlist or channel, a tablet layout, a conflict between two devices.
