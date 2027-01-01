# Learning Room

A distraction-free video player for kids. Parents choose every lesson; there are no recommendations, links or YouTube controls. Runs on a VPS without yt-dlp.

## Run

Needs Node 22.18 or newer.

```bash
npm install
npm run dev                  # development, http://localhost:5173
npm run build && npm start   # production, http://localhost:3001
npm test
```

Open **Parent Mode** (top right). The PIN is `1234`; change it under Settings.

### Finding videos

In Parent Mode, search YouTube for videos, playlists or channels and press **+** to add them to the chosen course or playlist. A course receives a playlist or channel as a new playlist; a playlist receives the videos at its end. At most 200 videos are taken at a time (the newest, for a channel).

All of this goes through the server, which uses `www.youtube-nocookie.com` and `youtube.googleapis.com`, never `www.youtube.com` or `m.youtube.com`. The viewer's browser loads the player from `www.youtube-nocookie.com` and thumbnails from `i.ytimg.com` and `yt3.ggpht.com`, so those must not be blocked. The "Use this browser's YouTube sign-in" setting does need `www.youtube.com`.

Search uses YouTube's internal web API with Restricted Mode on. It needs no key, but YouTube can change it without notice; pasting links still works if search stops.

## Install as an app

The built app (`npm run build`, then `npm start`) can be installed. `npm run dev` cannot.

- **Computer (Chrome, Edge):** click the install icon in the address bar.
- **Android (Chrome):** menu, then "Install app" or "Add to Home screen".
- **iPhone, iPad (Safari):** Share, then "Add to Home Screen".

Browsers only allow this on `https://` addresses and on `localhost`, so phones need the deployed site, not `http://<computer's IP>:3001`. The installed app opens without a connection and shows the lessons, but videos still need the server and internet.

## Deploy on a VPS

```bash
npm ci && npm run build
APP_PASSWORD='choose-one' PORT=3001 HOST=127.0.0.1 npm start
```

Put a reverse proxy with HTTPS in front. With [Caddy](https://caddyserver.com), the whole config is:

```
learn.example.com {
    reverse_proxy 127.0.0.1:3001
}
```

Settings go in `.env`: copy `.env.example`, fill it in, and `chmod 600 .env`. To keep the app running, create `/etc/systemd/system/learning-room.service`, then `systemctl enable --now learning-room`:

```ini
[Unit]
Description=Learning Room
After=network.target

[Service]
WorkingDirectory=/opt/learning-room
ExecStart=/usr/bin/node server/index.js
EnvironmentFile=/opt/learning-room/.env
User=www-data
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3001 | Listen port |
| `HOST` | 0.0.0.0 | Listen address |
| `TRUST_PROXY` | `loopback` | Proxies whose `X-Forwarded-*` headers are believed |
| `APP_PASSWORD` | none | Password for the whole site (any user name) |
| `MEDIA_DIR` | `./media` | Folder of your own videos |
| `SERVER_PEPPER` | none | Turns on accounts and cloud sync. At least 32 characters; `openssl rand -hex 32`. Changing it makes every passkey and session invalid |
| `DB_FILE` | `./data/learning-room.db` | SQLite database. The service user must be able to write to its folder |
| `OWNER_TOKEN_HASH` | none | Hash of the owner passkey, from `npm run owner-passkey` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | none | API keys from the Razorpay dashboard |
| `RAZORPAY_WEBHOOK_SECRET` | none | The secret you choose when adding the webhook (not the key secret) |
| `RAZORPAY_PLAN_ID` | none | The monthly plan from the Razorpay dashboard; it holds the price |
| `PREMIUM_GRACE_DAYS` | 3 | Extra days of premium while Razorpay retries a failed renewal |
| `ENTITLEMENT_PRIVATE_KEY` | none | Signs the premium status for the Android app; from `npm run entitlement-key` |
| `BACKUP_DIR`, `BACKUP_DAYS` | none, 14 | Where `npm run backup` writes, and how long copies are kept |

## Deploy with Docker

`docker-compose.yml` runs the app behind Nginx Proxy Manager, on its `npm_default` network, with no host port. It needs Docker Compose 2.24 or newer.

```bash
cp .env.example .env && chmod 600 .env   # fill in what you need
docker compose up -d --build
```

In Nginx Proxy Manager, add a proxy host to `http://yt-player:3001` with an SSL certificate. Accounts need HTTPS.

To turn on sync, set `SERVER_PEPPER` in `.env` and run `docker compose up -d`. Then make the owner passkey, put the printed hash in `.env` as `OWNER_TOKEN_HASH`, and run `docker compose up -d` again:

```bash
docker compose exec yt-player npm run owner-passkey
```

The database is in the `data` volume. `docker compose down` keeps it; `docker compose down -v` deletes it.

Back up with a nightly line in the host's crontab:

```
15 3 * * * cd /path/to/yt-player && docker compose exec -T yt-player npm run -s backup
```

The `backups` volume is on the same disk as the database, so copy it elsewhere too (`docker compose cp yt-player:/backups ./backups-copy`), or mount another disk at `/backups` that user ID 1000 can write to.

To restore a backup (replace `FILE` with its name):

```bash
docker compose stop
docker compose run --rm yt-player sh -c 'rm -f /data/learning-room.db-wal /data/learning-room.db-shm && cp /backups/FILE /data/learning-room.db'
docker compose up -d
```

## Accounts and cloud sync (optional)

Without `SERVER_PEPPER` there are no accounts and nothing is stored on the server. With it, Parent Mode gets an "Account and cloud sync" section. Accounts work only over HTTPS (or on localhost).

- **Passkeys.** A customer gets one random passkey and gives no email, phone or name. The server keeps only a keyed hash, so a lost passkey cannot be recovered.
- **What is stored.** Folders, YouTube IDs, notes and progress. The PIN and other settings stay on each device.
- **Two devices changed at once.** The parent is asked in Parent Mode: merge, keep this device's copy, or use the cloud copy.

### Owner

```bash
npm run owner-passkey        # after setting SERVER_PEPPER; prints a passkey and its hash
```

Put the hash in `.env` and restart. The owner syncs without paying and may use `media/` files and direct links.

**Setting `OWNER_TOKEN_HASH` closes `media/` to everyone else**, so a child's device must be logged in as the owner to play your own files. Without it, visitors who are not logged in can open them, as in the free mode. Logged-in customers never can.

### Razorpay

Premium is a monthly subscription.

1. In the dashboard, with Subscriptions enabled on the account, make a plan: monthly, in INR.
2. Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` and `RAZORPAY_PLAN_ID`. Start with test-mode keys.
3. Add a webhook to `https://learn.example.com/api/billing/webhook` with the same secret and the events `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `refund.processed` and `payment.dispute.created`. Keep `order.paid` and `payment.captured` if you ever took one-time payments.
4. Subscribe once in test mode and check the log for `webhook … applied`.

- Premium starts when checkout succeeds, but lapses after 72 hours if no charge is confirmed by webhook, so a wrong webhook address cuts off paying customers.
- Premium lasts to the end of the paid month. A failed renewal gets `PREMIUM_GRACE_DAYS` more. Cancelling keeps the paid time.
- A refund or dispute of the latest month ends premium at once. It does not cancel the subscription: cancel it too, or next month's charge restores premium.
- A subscription ends by itself after 120 months, as Razorpay requires a number of cycles.
- One-time payments made before subscriptions keep premium for good.

**Cancelling for someone who lost their passkey:** they cannot log in. Find the payment by its ID in the Razorpay dashboard (Transactions, then the linked subscription) and cancel the subscription there. They can also revoke the mandate in their UPI app or bank.

### Android app

Run `npm run entitlement-key`, put the private key in `.env`, and give the public key to the app build. The app signs in with a passkey and then holds its own token; Parent Mode → Account lists the devices and can sign them out. A new passkey signs all of them out.

### Deleting an account

Parent Mode → Delete account, or `DELETE /api/account` with the session cookie and `Content-Type: application/json`. A subscription is cancelled first; if Razorpay cannot be reached nothing is deleted. This then removes the account, its curriculum, its sessions and its app tokens. Payment records (Razorpay IDs, amount, status) are kept for tax purposes. Backups still hold the deleted data until they expire after `BACKUP_DAYS`.

### Backups

Set `BACKUP_DIR` to another disk or a mounted remote, then add a nightly line to the service user's crontab:

```
15 3 * * * cd /opt/learning-room && npm run -s backup
```

To restore: stop the service, delete `learning-room.db-wal` and `learning-room.db-shm` beside the database, copy the backup over `learning-room.db`, start the service. Keep a copy of `SERVER_PEPPER` somewhere else too: without it the passkeys in a backup are useless.

Run `npm audit` before each release.

## Your own videos

Copy `.mp4` or `.webm` files into `media/` (for example with `scp`), then add them in Parent Mode. H.264 + AAC plays everywhere. These involve no YouTube at all.

## What to know

- **Data lives in the browser** unless cloud sync is on. Each device has its own curriculum and progress. To copy a curriculum to another device, use Export then Import.
- **The PIN only deters children.** It is stored in the browser. Use `APP_PASSWORD` to keep strangers out.
- **Ads.** YouTube may show ads inside an embedded video, and no embed can remove them. Clicks are blocked, so an ad plays to its end. The "Use this browser's YouTube sign-in" setting can avoid them for Premium accounts.
- **Terms.** Cropping and covering the YouTube player goes against YouTube's embedded-player rules. YouTube could change the player in a way that breaks the crop, or act against a site that does this. Your own files have neither problem.
- **Captions** inside the video picture still show. Subtitles chosen through YouTube's menu are not available, because that menu is hidden.
- A few videos forbid embedding; Parent Mode reports these when you add them.
