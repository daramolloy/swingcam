// swingcam service worker: precache everything on install (app shell, pose model, MediaPipe
// and OpenCV WASM), so the app works offline after the first load. Pages are network-first
// (3 s timeout, then the cache), so a new build's index.html arrives as soon as it is deployed;
// everything else is cache-first. A new worker takes over at once (skipWaiting + clients.claim)
// and src/pwa/update.ts reloads the page once when that happens.
// The build writes the file list and version below (vite.config.ts, swingcam-precache).
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `swingcam-${VERSION}`;
// the app's own files by path: only these (and page loads) are answered from here
const APP_FILES = new Set(PRECACHE.map((p) => new URL(p, self.registration.scope).pathname));

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('swingcam-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // the GSPro relay status is live, never cached (a cached copy would claim a relay that is gone)
  if (url.pathname.endsWith('/swingcam-relay.json')) return;
  // anything that is not one of the app's files goes to the network untouched (not cached, not
  // re-fetched from here): the worker only serves what it precached, plus page loads
  if (req.mode !== 'navigate' && !APP_FILES.has(url.pathname)) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (req.mode === 'navigate') {
        try {
          const res = await Promise.race([
            fetch(req, { cache: 'no-store' }),
            new Promise((_, j) => setTimeout(() => j(new Error('timeout')), 3000)),
          ]);
          if (res.ok) return res;
        } catch {
          /* offline or slow: the cached page */
        }
        const hit = (await cache.match(req, { ignoreSearch: true, ignoreVary: true })) || (await cache.match('./', { ignoreVary: true }));
        if (hit) return hit;
      } else {
        const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
        if (hit) return hit;
      }
      try {
        const res = await fetch(req);
        if (res.ok && res.type === 'basic') cache.put(req, res.clone());
        return res;
      } catch (err) {
        const fallback = await cache.match('./', { ignoreVary: true });
        if (fallback && req.mode === 'navigate') return fallback;
        throw err;
      }
    })(),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});
