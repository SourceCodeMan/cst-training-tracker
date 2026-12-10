// Keep the public shell available offline. Never retain signed-in API responses.
const VERSION = 'cst-v13';
const SHELL = ['/', '/index.html', '/styles.css', '/manifest.webmanifest', '/icon.svg', '/favicon.svg', '/img/hero.svg', '/js/main.js', '/js/api.js', '/js/util.js',
  '/js/views/auth.js', '/js/views/person.js', '/js/views/board.js', '/js/views/church.js', '/js/views/range.js', '/js/views/admin.js', '/js/views/marketing.js', '/js/views/sessions.js', '/js/views/legal.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => /^cst-v\d+$/.test(k) && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  e.respondWith((async () => {
    try {
      return await fetch(req);
    } catch (err) {
      const cache = await caches.open(VERSION);
      const hit = await cache.match(url.pathname);
      if (hit) return hit;
      throw err;
    }
  })());
});
