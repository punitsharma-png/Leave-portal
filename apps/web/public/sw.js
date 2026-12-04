/*
 * Leave Portal service worker: push notifications only.
 *
 * Deliberately no "fetch" handler and no cache: pages and data always come from the network, so a
 * shared phone never shows stale or another person's leave, attendance or location data.
 * Payload (from the API, encrypted by Web Push): { title, body, url, tag, unread, type }.
 */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/** Only an in-app path ("/approvals?..."), never another site. */
function safePath(url) {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')
    ? url
    : '/notifications';
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const tasks = [
    self.registration.showNotification(data.title || 'Leave Portal', {
      body: data.body || '',
      icon: '/icon-192.png',
      // Android status bar: a white silhouette
      badge: '/badge-96.png',
      // the notification id: a repeated message replaces, never doubles
      tag: data.tag || undefined,
      data: { url: safePath(data.url) },
    }),
  ];
  // Unread count on the app icon (installed app; Android, iOS 16.4+, desktop)
  if (typeof data.unread === 'number' && 'setAppBadge' in self.navigator) {
    tasks.push(
      data.unread > 0 ? self.navigator.setAppBadge(data.unread) : self.navigator.clearAppBadge(),
    );
  }
  event.waitUntil(Promise.all(tasks).catch(() => undefined));
});

/** Tap: bring the app to the front on the right page, or open it there. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(
    safePath(event.notification.data && event.notification.data.url),
    self.location.origin,
  ).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        try {
          await client.navigate(target);
        } catch {
          await self.clients.openWindow(target);
        }
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

/** The browser replaced this device's subscription: register the new one (best effort). */
self.addEventListener('pushsubscriptionchange', (event) => {
  const options = event.oldSubscription && event.oldSubscription.options;
  if (!options) return;
  event.waitUntil(
    self.registration.pushManager
      .subscribe(options)
      .then((subscription) =>
        fetch('/api/push/subscriptions', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(subscription.toJSON()),
        }),
      )
      .catch(() => undefined),
  );
});
