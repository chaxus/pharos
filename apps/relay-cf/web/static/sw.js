/**
 * tether service worker —— 让 PWA 可安装 + 断网时至少能打开壳。
 * 策略：静态资源网络优先、失败回缓存 (部署新版不会被旧缓存卡住);
 * /ws /api /p 一律不碰 (实时通道和隧道没有缓存的意义)。
 */
// 换版本号即可让旧缓存整体作废(activate 里会清掉不同名的 cache)
const CACHE = 'tether-v2';
// 只预缓存**路径固定**的东西:JS/CSS 是带 hash 的构建产物,名字每次都变,
// 预缓存没意义,交给下面 fetch 里的网络优先策略即可。
// (v1 曾把已不存在的 /app.js 列进来,addAll 一个 404 就让整个 install 失败。)
const SHELL = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      // 单个资源取不到不该拖垮整次安装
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
      .catch(() => caches.match(e.request, { ignoreSearch: url.pathname === '/' })),
  );
});
