const CACHE = 'tpc-offline-v2';
const NOTIFICATION_CACHE = 'tpc-notification-tags';
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['/offline.html', '/icon.svg'])));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE && k !== NOTIFICATION_CACHE).map((k) => caches.delete(k)),
        ),
      ),
  );
  self.clients.claim();
});
// Account pages and API responses are never cached. Offline mode only serves a reconnect screen.
self.addEventListener('fetch', (event) => {
  if (event.request.mode === 'navigate')
    event.respondWith(fetch(event.request).catch(() => caches.match('/offline.html')));
});

function gatheringPath(path) {
  return typeof path === 'string' && /^\/events\/[a-zA-Z0-9_%.-]+$/.test(path) ? path : null;
}

self.addEventListener('push', (event) => {
  if (!event.data) return;
  event.waitUntil(
    (async () => {
      const { title, body, path, tag } = event.data.json();
      if (
        !gatheringPath(path) ||
        typeof title !== 'string' ||
        typeof body !== 'string' ||
        typeof tag !== 'string' ||
        !/^[a-zA-Z0-9_-]{32}$/.test(tag)
      )
        return;
      const cache = await caches.open(NOTIFICATION_CACHE);
      const key = new URL(`/.notification-tags/${tag}`, self.location.origin).href;
      if (await cache.match(key)) return;
      await self.registration.showNotification(title, {
        body,
        tag,
        icon: '/icon-192.png',
        data: { path },
      });
      await cache.put(key, new Response(String(Date.now())));
      for (const entry of await cache.keys()) {
        const recorded = await cache.match(entry);
        if (recorded && Date.now() - Number(await recorded.text()) > 2 * 86400000)
          await cache.delete(entry);
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = gatheringPath(event.notification.data?.path);
  if (!path) return;
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find((client) => client.url === target);
      if (existing) return existing.focus();
      return self.clients.openWindow(target);
    })(),
  );
});
