const cacheName = 'passenger-shell-v16';
const shell = ['', 'screen.js?v=20261208goldbuttons', 'screen.css?v=20261208goldbuttons', ...(self.registration.scope.endsWith('/vehicle-1/') ? ['/passenger-assets/suburban1-suburban-boston.webp'] : [])].map(file => new URL(file, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('passenger-shell-') && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !shell.includes(event.request.url)) return;
  event.respondWith(fetch(event.request, { cache: 'no-store' }).then(async response => {
    if (response.ok) {
      const cache = await caches.open(cacheName);
      await cache.put(event.request, response.clone()).catch(() => {});
    }
    return response;
  }, () => caches.match(event.request)));
});
