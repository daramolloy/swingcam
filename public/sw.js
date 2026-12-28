// swingcam service worker: precache everything on install (app shell, pose model, MediaPipe
// and OpenCV WASM), then serve cache-first, so the app works offline after the first load.
// The build writes the file list and version below (vite.config.ts, swingcam-precache).
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `swingcam-${VERSION}`;

// The first install activates at once. An update waits until the page asks (the user tapped
// "Update" in the app: src/device/pwa.ts), so it never reloads the page in the middle of a swing.
self.addEventListener('install', (e) => {
  const first = !self.registration.active;
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' }))))
      .then(() => (first ? self.skipWaiting() : undefined)),
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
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
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (req.mode === 'navigate') {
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
