// Whysper service worker.
//   - Web Push: shows notifications, focuses or opens windows on click.
//   - Install: pre-caches the app shell so the PWA boots offline.
//   - Fetch: network-first for navigations (with offline shell fallback),
//     cache-first for static same-origin assets. /api and /socket.io are
//     always passed through to the network.

const VERSION = 'whysper-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest',
               '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL);
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return;

  // SPA navigations: network-first, fall back to cached shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        // Only cache successful, same-origin (basic) responses — never
        // opaque redirects or error pages, which would poison the shell.
        if (fresh.ok && fresh.type === 'basic') {
          const cache = await caches.open(VERSION);
          cache.put('/index.html', fresh.clone());
        }
        return fresh;
      } catch {
        const cache = await caches.open(VERSION);
        return (await cache.match('/index.html')) || Response.error();
      }
    })());
    return;
  }

  // Static assets: cache-first, refresh in background.
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req);
    const networked = fetch(req).then(res => {
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    }).catch(() => cached);
    return (await cached) || (await networked) || Response.error();
  })());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try { payload = event.data.json(); } catch { payload = { title: 'Whysper', body: event.data.text() }; }
  const { title = 'Whysper', body = '', url = '/', tag } = payload;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if ('focus' in c) {
        try {
          await c.focus();
          if (c.url !== url) c.postMessage({ type: 'sw:navigate', url });
          return;
        } catch { /* fall through to openWindow */ }
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
