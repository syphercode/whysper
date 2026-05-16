// SyberChat service worker — Web Push handler only (no offline caching yet).

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try { payload = event.data.json(); } catch { payload = { title: 'SyberChat', body: event.data.text() }; }
  const { title = 'SyberChat', body = '', url = '/', tag } = payload;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: '/favicon.ico',
      badge: '/favicon.ico',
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
      // Reuse an existing tab when possible.
      if ('focus' in c) {
        try {
          await c.focus();
          if (c.url !== url) {
            // Navigate by posting a message — main thread handles hash routing.
            c.postMessage({ type: 'sw:navigate', url });
          }
          return;
        } catch { /* fall through to open new */ }
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
