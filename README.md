# Learning Room

A distraction-free video player for kids. Parents choose every lesson; there are no recommendations, links or YouTube controls. Runs on a VPS without yt-dlp.

## Run

Needs Node 22 or newer.

```bash
npm install
npm run dev                  # development, http://localhost:5173
npm run build && npm start   # production, http://localhost:3001
npm test
```

Open **Parent Mode** (top right). The PIN is `1234`; change it under Settings.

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

To keep it running, create `/etc/systemd/system/learning-room.service`, then `systemctl enable --now learning-room`:

```ini
[Unit]
Description=Learning Room
After=network.target

[Service]
WorkingDirectory=/opt/learning-room
ExecStart=/usr/bin/node server/index.js
Environment=PORT=3001 HOST=127.0.0.1
Environment=APP_PASSWORD=choose-one
User=www-data
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 3001 | Listen port |
| `HOST` | 0.0.0.0 | Listen address |
| `APP_PASSWORD` | none | Password for the whole site (any user name) |
| `MEDIA_DIR` | `./media` | Folder of your own videos |

## Your own videos

Copy `.mp4` or `.webm` files into `media/` (for example with `scp`), then add them in Parent Mode. H.264 + AAC plays everywhere. These involve no YouTube at all.

## What to know

- **Data lives in the browser.** Each device has its own curriculum and progress. To copy a curriculum to another device, use Export then Import.
- **The PIN only deters children.** It is stored in the browser. Use `APP_PASSWORD` to keep strangers out.
- **Ads.** YouTube may show ads inside an embedded video, and no embed can remove them. Clicks are blocked, so an ad plays to its end. The "Use this browser's YouTube sign-in" setting can avoid them for Premium accounts.
- **Terms.** Cropping and covering the YouTube player goes against YouTube's embedded-player rules. YouTube could change the player in a way that breaks the crop, or act against a site that does this. Your own files have neither problem.
- **Captions** inside the video picture still show. Subtitles chosen through YouTube's menu are not available, because that menu is hidden.
- A few videos forbid embedding; Parent Mode reports these when you add them.
