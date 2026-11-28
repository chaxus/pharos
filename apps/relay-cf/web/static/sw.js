/**
 * agents service worker — makes the console installable and lets the shell open
 * offline. Strategy: network first for static assets, falling back to the cache
 * (so a new deploy is never held back by a stale copy); /ws /api /p are left
 * alone (there is nothing to cache about a live channel or a tunnel).
 */
// Bump the version to invalidate every old cache (activate clears other names).
const CACHE = 'agents-v3';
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

/** Web Push — payload is JSON { title, body, sessionId, deviceId, choiceId?, options? }. */
self.addEventListener('push', (e) => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch {
    data = { body: e.data ? e.data.text() : '' };
  }
  const title = data.title || 'agents';
  const body = data.body || '';
  const actions = [];
  if (data.choiceId && Array.isArray(data.options)) {
    for (const opt of data.options.slice(0, 2)) {
      const key =
        String(opt)
          .trim()
          .match(/^([A-Za-z]|\d+)/)?.[1] || opt.slice(0, 8);
      actions.push({ action: `answer:${key}`, title: String(opt).slice(0, 40) });
    }
  } else if (data.requestId) {
    actions.push({ action: 'perm:allow', title: 'Allow' });
    actions.push({ action: 'perm:deny', title: 'Deny' });
  }
  e.waitUntil(
    self.registration.showNotification(title, {
      body,
      data,
      actions,
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const action = e.action || '';
  e.waitUntil(
    (async () => {
      if (action.startsWith('answer:') && data.choiceId && data.deviceId && data.sessionId) {
        const answer = action.slice('answer:'.length);
        await fetch('/api/push/answer', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            deviceId: data.deviceId,
            sessionId: data.sessionId,
            choiceId: data.choiceId,
            answer,
          }),
        });
      } else if (
        (action === 'perm:allow' || action === 'perm:deny') &&
        data.requestId &&
        data.deviceId &&
        data.sessionId
      ) {
        await fetch('/api/push/answer', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            deviceId: data.deviceId,
            sessionId: data.sessionId,
            requestId: data.requestId,
            allow: action === 'perm:allow',
          }),
        });
      }
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of clients) {
        if ('focus' in c) {
          await c.focus();
          return;
        }
      }
      await self.clients.openWindow('/app');
    })(),
  );
});
