const CACHE_NAME = 'pnr-app-static-v22';
const APP_ASSETS = [
  '/index.html',
  '/requisition.html',
  '/journey-tools.html',
  '/journey-tools.css',
  '/journey-tools.js',
  '/train-enquiries.html',
  '/train-enquiries.css',
  '/train-enquiries.js',
  '/status.css',
  '/requisition.css',
  '/history.css',
  '/status.js',
  '/requisition.js',
  '/officer.html',
  '/officer.css',
  '/officer.js',
  '/history.js',
  '/icons.js',
  '/icons.css',
  '/premium.css',
  '/navigation.js',
  '/pwa.js',
  '/manifest.webmanifest',
  '/app-icon.svg',
  '/app-icon-192.png',
  '/app-icon-512.png',
  '/irlogo.png?v=865ca9d',
  '/privacy.html',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith('pnr-app-static-') && key !== CACHE_NAME)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then(async response => {
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      }).catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        const form = await caches.match('/requisition.html');
        return form || new Response('Offline. Reconnect to load the app.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
    );
    return;
  }

  event.respondWith(
    fetch(request).then(async response => {
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(request);
      return cached || Response.error();
    })
  );
});
