import express from 'express';
import { existsSync, mkdirSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { safeEqual, sha256 } from './crypto.js';
import { createPremium } from './premium.js';
import { createLimiter, ipKey } from './rateLimit.js';
import * as youtube from './youtube.js';

const VIDEO_EXT = /\.(mp4|m4v|webm)$/i;
const PREMIUM_ROUTES = ['/auth', '/account', '/billing', '/curriculum', '/entitlement'];

/** Without a db the premium routes do not exist and the app is the free, local-only one. */
export function createApp({ appPassword, mediaDir, distDir, db, trustProxy = 'loopback', log = console.log, ...premiumOptions }) {
  mkdirSync(mediaDir, { recursive: true });
  const app = express();
  app.disable('x-powered-by');
  // By default only a proxy on this machine is believed.
  app.set('trust proxy', trustProxy);

  app.use((req, res, next) => {
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.set('X-Content-Type-Options', 'nosniff');
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  if (appPassword) {
    const expected = sha256(appPassword);
    app.use((req, res, next) => {
      // Razorpay cannot send the site password; this route checks its own signature.
      if (db && req.method === 'POST' && req.path === '/api/billing/webhook') return next();
      const [scheme, token] = (req.headers.authorization || '').split(' ');
      if (scheme === 'Basic' && token) {
        // Any user name is accepted; only the password is checked.
        const decoded = Buffer.from(token, 'base64').toString();
        if (safeEqual(sha256(decoded.slice(decoded.indexOf(':') + 1)), expected)) return next();
      }
      res.set('WWW-Authenticate', 'Basic realm="Learning Room"').status(401).send('Password required');
    });
  }

  app.get('/api/info/:youtubeId', async (req, res) => {
    const { youtubeId } = req.params;
    if (!/^[\w-]{11}$/.test(youtubeId)) return res.status(400).json({ error: 'Not a YouTube video ID' });

    const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${youtubeId}`);
    try {
      const r = await fetch(`${youtube.HOST}/oembed?format=json&maxwidth=1600&maxheight=1600&url=${watch}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (r.status === 401 || r.status === 403) {
        return res.status(422).json({ error: 'This video is private or does not allow embedding' });
      }
      if (r.status === 400 || r.status === 404) return res.status(404).json({ error: 'Video not found' });
      if (!r.ok) return res.status(502).json({ error: `YouTube answered ${r.status}` });
      const data = await r.json();
      // Width over height: 16/9, 4/3, 9/16 for a Short and so on.
      const embed = data.width > 0 && data.height > 0 ? data.width / data.height : null;
      const aspect = (await youtube.frameAspect(youtubeId)) ?? embed;
      res.json({ title: data.title, author: data.author_name, thumbnail: data.thumbnail_url, aspect });
    } catch {
      res.status(502).json({ error: 'Could not reach YouTube' });
    }
  });

  // YouTube's player API loader, served from here so the app works where www.youtube.com is
  // blocked by DNS. The script it pulls in is redirected to youtube-nocookie.com, like the embed.
  app.get('/api/youtube-iframe-api.js', async (_req, res) => {
    try {
      const r = await fetch(youtube.LOADER_URL, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`YouTube answered ${r.status}`);
      const loader = (await r.text()).replace(
        /(scriptUrl\s*=\s*'https:\\?\/\\?\/)(?:www\.youtube\.com|youtube\.googleapis\.com)/,
        '$1www.youtube-nocookie.com',
      );
      res.set('Cache-Control', 'public, max-age=3600').type('text/javascript').send(loader);
    } catch {
      res.status(502).type('text/plain').send('Could not reach YouTube');
    }
  });

  const limitLookups = createLimiter(120, 60_000);

  /** Runs one search or listing request and turns its failure into a readable answer. */
  const lookup = async (req, res, job) => {
    const wait = limitLookups(ipKey(req.ip));
    if (wait) return res.set('Retry-After', String(wait)).status(429).json({ error: 'Too many searches. Wait a minute.' });
    try {
      res.json(await job());
    } catch (e) {
      if (e.notFound) return res.status(404).json({ error: e.message });
      log(`youtube lookup failed: ${e.message}`);
      res.status(502).json({ error: 'Could not reach YouTube' });
    }
  };
  /** The token for the following page, as YouTube issued it. */
  const pageToken = (v) => (typeof v === 'string' && /^[\w%=.-]{1,6000}$/.test(v) ? v : undefined);

  app.get('/api/youtube/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const type = req.query.type ?? 'video';
    if (!q || q.length > 200) return res.status(400).json({ error: 'Enter something to search for' });
    if (!youtube.SEARCH_TYPES.includes(type)) return res.status(400).json({ error: 'Unknown result type' });
    return lookup(req, res, () => youtube.search(q, type, pageToken(req.query.page)));
  });

  app.get('/api/youtube/list/:id', (req, res) => {
    const { id } = req.params;
    if (!youtube.isListId(id)) return res.status(400).json({ error: 'Not a playlist or channel ID' });
    return lookup(req, res, () => youtube.listVideos(id, pageToken(req.query.page)));
  });

  const premium = db ? createPremium({ db, log, ...premiumOptions }) : null;
  const ownFilesOnly = premium ? premium.ownFilesOnly : (_req, _res, next) => next();

  app.get('/api/media', ownFilesOnly, async (_req, res) => {
    const entries = await readdir(mediaDir, { withFileTypes: true });
    res.json(
      entries
        .filter((e) => e.isFile() && VIDEO_EXT.test(e.name))
        .map((e) => ({ name: e.name, url: `/media/${encodeURIComponent(e.name)}` }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    );
  });

  if (premium) {
    app.use('/api', (req, res, next) =>
      PREMIUM_ROUTES.some((p) => req.path === p || req.path.startsWith(`${p}/`)) ? premium.router(req, res, next) : next(),
    );
  } else {
    app.get('/api/account', (_req, res) => res.json({ enabled: false, account: null, ownFiles: true, payments: false, pricePaise: null }));
  }

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // express.static answers Range requests, which seeking needs.
  app.use('/media', ownFilesOnly, express.static(mediaDir, { index: false, fallthrough: false }));

  if (existsSync(distDir)) app.use(express.static(distDir));

  app.use((err, req, res, _next) => {
    const status = err.status || 500;
    // Parser messages can quote the request body, so only our own faults are logged in full.
    if (status >= 500) log(`error on ${req.method} ${path.posix.normalize(req.path)}: ${err.stack}`);
    const message =
      status === 413 ? 'Too large' : status === 404 ? 'Not found' : status === 403 ? 'Forbidden' : status < 500 ? 'Bad request' : 'Server error';
    if (req.originalUrl.startsWith('/api')) res.status(status).json({ error: message });
    else res.status(status).send(message);
  });

  return app;
}
