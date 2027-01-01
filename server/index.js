import express from 'express';
import { timingSafeEqual, createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const mediaDir = process.env.MEDIA_DIR || path.join(root, 'media');
const distDir = path.join(root, 'dist');
const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '0.0.0.0';
const VIDEO_EXT = /\.(mp4|m4v|webm)$/i;

mkdirSync(mediaDir, { recursive: true });

const app = express();
app.disable('x-powered-by');

const digest = (s) => createHash('sha256').update(s).digest();

if (process.env.APP_PASSWORD) {
  const expected = digest(process.env.APP_PASSWORD);
  app.use((req, res, next) => {
    const [scheme, token] = (req.headers.authorization || '').split(' ');
    if (scheme === 'Basic' && token) {
      // Any user name is accepted; only the password is checked.
      const decoded = Buffer.from(token, 'base64').toString();
      const password = decoded.slice(decoded.indexOf(':') + 1);
      if (timingSafeEqual(digest(password), expected)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="Learning Room"').status(401).send('Password required');
  });
}

app.use((_req, res, next) => {
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});

app.get('/api/info/:youtubeId', async (req, res) => {
  const { youtubeId } = req.params;
  if (!/^[\w-]{11}$/.test(youtubeId)) return res.status(400).json({ error: 'Not a YouTube video ID' });

  const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${youtubeId}`);
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${watch}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (r.status === 401 || r.status === 403) {
      return res.status(422).json({ error: 'This video is private or does not allow embedding' });
    }
    if (r.status === 400 || r.status === 404) return res.status(404).json({ error: 'Video not found' });
    if (!r.ok) return res.status(502).json({ error: `YouTube answered ${r.status}` });
    const data = await r.json();
    res.json({ title: data.title, author: data.author_name, thumbnail: data.thumbnail_url });
  } catch {
    res.status(502).json({ error: 'Could not reach YouTube' });
  }
});

// YouTube's player API loader, served from here so the app works where www.youtube.com is
// blocked by DNS. The script it pulls in is redirected to youtube-nocookie.com, like the embed.
app.get('/api/youtube-iframe-api.js', async (_req, res) => {
  try {
    const r = await fetch('https://www.youtube.com/iframe_api', { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`YouTube answered ${r.status}`);
    const loader = (await r.text()).replace(
      /(scriptUrl\s*=\s*'https:\\?\/\\?\/www\.)youtube\.com/,
      '$1youtube-nocookie.com',
    );
    res.set('Cache-Control', 'public, max-age=3600').type('text/javascript').send(loader);
  } catch {
    res.status(502).type('text/plain').send('Could not reach YouTube');
  }
});

app.get('/api/media', async (_req, res) => {
  const entries = await readdir(mediaDir, { withFileTypes: true });
  res.json(
    entries
      .filter((e) => e.isFile() && VIDEO_EXT.test(e.name))
      .map((e) => ({ name: e.name, url: `/media/${encodeURIComponent(e.name)}` }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
  );
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// express.static answers Range requests, which seeking needs.
app.use('/media', express.static(mediaDir, { index: false, fallthrough: false }));

if (existsSync(distDir)) app.use(express.static(distDir));

app.use((err, _req, res, _next) => {
  res.status(err.status || 500).send(err.status === 404 ? 'Not found' : 'Server error');
});

app.listen(PORT, HOST, (error) => {
  if (error) throw error;
  console.log(`Learning Room server on http://localhost:${PORT}`);
});
