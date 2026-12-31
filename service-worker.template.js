const CACHE_NAME = 'pnr-app-static-__APP_VERSION__';
const SHARE_CACHE = 'pnr-share-inbox';
const APP_ASSETS = [
  '/index.html',
  '/requisition.html',
  '/track-train.html',
  '/pickup.html',
  '/pickup.css',
  '/pickup.js',
  '/pickup-rules.js',
  '/share-arrival.js',
  '/track-train.css',
  '/track-train.js',
  '/status.css',
  '/requisition.css',
  '/history.css',
  '/status.js',
  '/station-match.js',
  '/journey-rules.js',
  '/platform-map.js',
  '/platform-guide.js',
  '/journey-cards.js',
  '/requisition.js',
  '/push-alerts.js',
  '/saved-rules.js',
  '/history.js',
  '/icons.js',
  '/icons.css',
  '/premium.css',
  '/ui-polish.css',
  '/navigation.js',
  '/pwa.js',
  '/tabbar.js',
  '/theme.css',
  '/theme.js',
  '/analytics.js',
  '/i18n.js',
  '/requisition-steps.js',
  '/track-extras.js',
  '/pnr-extract.js',
  '/digits.js',
  '/vendor/digits/model.json',
  '/share-import.js',
  '/share.html',
  '/share.css',
  '/share-choice.js',
  '/manifest.webmanifest',
  '/app-icon.svg',
  '/app-icon-192.png',
  '/app-icon-512.png',
  '/irlogo.webp',
  '/fonts.css',
  '/fonts/fraunces-latin-ext-v40.woff2',
  '/fonts/fraunces-latin-v40.woff2',
  '/fonts/manrope-latin-ext-v23.woff2',
  '/fonts/manrope-latin-v23.woff2',
  '/privacy.html',
  '/privacy.css',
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

// Receives content shared from other apps (WhatsApp etc.) via the manifest share_target.
// Files stay on the device: they are parked in a temporary cache for the page to read.
async function receiveShare(request) {
  try {
    const form = await request.formData();
    const files = form.getAll('files').filter(file => file instanceof File);
    await caches.delete(SHARE_CACHE);
    const cache = await caches.open(SHARE_CACHE);
    await cache.put('/__share/meta', new Response(JSON.stringify({
      title: String(form.get('title') || ''),
      text: String(form.get('text') || ''),
      url: String(form.get('url') || ''),
      files: files.map(file => ({ name: file.name, type: file.type })),
    }), { headers: { 'Content-Type': 'application/json' } }));
    for (let i = 0; i < files.length; i += 1) {
      await cache.put('/__share/file/' + i, new Response(files[i], {
        headers: { 'Content-Type': files[i].type || 'application/octet-stream' },
      }));
    }
    return Response.redirect(new URL('/share.html', self.location.origin).href, 303);
  } catch (error) {
    return Response.redirect(new URL('/requisition.html?share=failed', self.location.origin).href, 303);
  }
}

// An alert from the server. Browsers require every push to show something.
self.addEventListener('push', event => {
  let alert = {};
  try { alert = event.data.json(); } catch (error) { /* shown with the general wording below */ }
  event.waitUntil(self.registration.showNotification(alert.title || 'PNR status changed', {
    body: alert.body || 'Open the app to see the latest status.',
    icon: '/app-icon-192.png',
    tag: alert.tag || 'pnr-alert',
    renotify: true, // a later change to the same PNR sounds again
    vibrate: [200, 100, 200],
    data: { url: alert.url || '/index.html' },
  }));
});

// Tapping a status alert opens that PNR, reusing an open window when there is one.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = (event.notification.data && event.notification.data.url) || '/index.html';
  const url = new URL(path, self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
    const open = windows.find(client => client.url === url);
    return open ? open.focus() : self.clients.openWindow(url);
  }));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share-target') {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Large reader files are versioned by deployment. Fetch only the engine this device uses.
  if (url.pathname.startsWith('/vendor/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok) {
        try { await cache.put(request, response.clone()); } catch { /* storage full */ }
      }
      return response;
    })());
    return;
  }

  if (request.mode === 'navigate') {
    // One copy per page: ?pnr= and ?train= only change what the page's script looks up.
    const page = url.pathname === '/' ? '/index.html'
      : url.pathname === '/train-enquiries.html' ? '/track-train.html' : url.pathname;
    event.respondWith(
      fetch(request).then(async response => {
        if (response.ok && !response.redirected) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(page, response.clone());
        }
        return response;
      }).catch(async () => {
        const cached = await caches.match(page);
        if (cached) return cached;
        const home = await caches.match('/index.html');
        return home || new Response('Offline. Reconnect to load the app.', {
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
