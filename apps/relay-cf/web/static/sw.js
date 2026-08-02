/**
 * tether service worker — makes the console installable and lets the shell open
 * offline. Strategy: network first for static assets, falling back to the cache
 * (so a new deploy is never held back by a stale copy); /ws /api /p are left
 * alone (there is nothing to cache about a live channel or a tunnel).
 */
// Bump the version to invalidate every old cache (activate clears other names).
const CACHE = 'tether-v3';
// Only pre-cache things whose path is stable: JS/CSS are hashed build output,
// their names change every deploy, so the network-first handler below covers
// them instead. (v1 listed a /app.js that no longer existed — one 404 in
// addAll fails the whole install.)
const SHELL = ['/app', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      // One asset failing to fetch should not take the whole install down.
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (/^\/(ws|api|p)(\/|$)/.test(url.pathname)) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: url.pathname === '/app' })),
  );
});
