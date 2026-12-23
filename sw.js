/* Keeps a copy of the app so it still opens with no signal or a poor one.
   Prefers the network, but will not wait long for it once a copy is on the phone. */
const CACHE = 'grimoire-v5';
const FILES = ['./', 'index.html', 'style.css', 'data.js', 'engine.js', 'catalog.js', 'sheet.js', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
const WAIT = 4000;
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });
    const network = fetch(req).then((res) => {
      if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    e.waitUntil(network);
    if (!cached) {
      const res = await network;
      if (res) return res;
      const home = req.mode === 'navigate' ? await cache.match('index.html') : null;
      return home || Response.error();
    }
    const fast = await Promise.race([network, new Promise((r) => setTimeout(() => r(null), WAIT))]);
    return fast || cached;
  })());
});
