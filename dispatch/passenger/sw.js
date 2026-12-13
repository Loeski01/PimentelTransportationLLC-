const cacheName = 'passenger-shell-v10:' + new URL(self.registration.scope).pathname;
const shell = ['', 'screen.js', 'screen.css'].map(file => new URL(file, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith('passenger-shell-') && key !== cacheName && key.endsWith(new URL(self.registration.scope).pathname)) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !shell.includes(event.request.url)) return;
  event.respondWith(fetch(event.request).then(async response => {
    if (response.ok) {
      const cache = await caches.open(cacheName);
      await cache.put(event.request, response.clone()).catch(() => {});
    }
    return response;
  }, () => caches.match(event.request)));
});
