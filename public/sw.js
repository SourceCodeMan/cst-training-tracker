// Offline support for range days with bad Wi-Fi.
// Network first for everything (so data is never stale while online); when the network is gone,
// fall back to the last copy. API responses are cached only for GETs that succeeded.
const VERSION = 'rangelogix-v14';
const SHELL = ['/', '/index.html', '/styles.css', '/manifest.webmanifest', '/icon.svg', '/favicon.svg', '/img/hero.svg', '/js/main.js', '/js/api.js', '/js/util.js',
  '/js/views/auth.js', '/js/views/person.js', '/js/views/board.js', '/js/views/church.js', '/js/views/range.js', '/js/views/admin.js', '/js/views/marketing.js', '/js/views/sessions.js', '/js/views/legal.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('.csv')) return; // downloads always go to the network
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    } catch (err) {
      const isApi = url.pathname.startsWith('/api/');
      const hit = await caches.match(req, { ignoreSearch: !isApi });
      if (hit && isApi) { // tell the page this is saved data, not live
        const headers = new Headers(hit.headers); headers.set('x-cst-cache', '1');
        return new Response(await hit.blob(), { status: hit.status, headers });
      }
      if (hit) return hit;
      if (req.mode === 'navigate') { const shell = await caches.match('/index.html'); if (shell) return shell; }
      throw err;
    }
  })());
});
