// Sathya Stores — phone notifications (OneSignal push + offers shown by the site)
try { importScripts('https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js'); } catch (e) {}
self.addEventListener('install', () => self.skipWaiting());
// lets phones install the site as an app; every request still goes to the network as normal
self.addEventListener('fetch', () => {});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  const d = e.notification.data || {};
  if (!d.sathya) return; // OneSignal handles its own notifications
  e.notification.close();
  const url = d.url || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) { if (c.navigate) c.navigate(url).catch(() => {}); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
