// The build adds VERSION and FILES above this line (see vite.config.ts).
const CACHE = `learning-room-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // The API, media files and YouTube always go to the network.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    // "?signin" is left to the browser, which can then ask for APP_PASSWORD: a page served
    // through a worker may not get that prompt.
    if (url.searchParams.has('signin') || url.pathname !== '/') return;
    event.respondWith(
      fetch(request).then(
        (response) => (response.status === 401 ? Response.redirect('/?signin') : response),
        async () => (await caches.match('/index.html')) ?? Response.error(),
      ),
    );
  } else if (FILES.includes(url.pathname)) {
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
  }
});
