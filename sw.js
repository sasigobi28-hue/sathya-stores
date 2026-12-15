// Sathya Stores — phone notifications (OneSignal push + offers shown by the site)
try { importScripts('https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js'); } catch (e) {}
self.addEventListener('install', () => self.skipWaiting());
// The shop page stays on the version the customer has until they tap "Update now" (Profile → App Update).
// Only the shop page itself is kept; prices, products, photos and the admin/staff pages always come fresh.
const SHELL = 'sathya-shell-v1';
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || r.mode !== 'navigate') return;
  const u = new URL(r.url);
  if (!/\/(index\.html)?$/.test(u.pathname) || /admin|field/.test(u.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const hit = await c.match('shop');
    if (hit) return hit;
    const net = await fetch(r);
    if (net.ok) await c.put('shop', net.clone());
    return net;
  })().catch(() => fetch(r)));
});
self.addEventListener('message', e => {
  if (!e.data || e.data.type !== 'sathya-update') return;
  e.waitUntil((async () => {
    let ok = false;
    try { const net = await fetch(new URL('./index.html?fresh=' + Date.now(), self.registration.scope), { cache: 'reload' }); if (net.ok) { await (await caches.open(SHELL)).put('shop', net); ok = true; } } catch (x) {}
    if (e.source) e.source.postMessage({ type: 'sathya-updated', ok });
  })());
});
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
