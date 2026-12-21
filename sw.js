// Sathya Stores — phone notifications (OneSignal push + offers shown by the site) and the shop page
try { importScripts('https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js'); } catch (e) {}
// v2 (18 Dec 2026): the shop page now always comes fresh from the internet when there is internet,
// so every phone gets a new version on its own. The saved copy is used only when the phone is offline.
// Phones that still keep the old saved page (v1) get it removed and the open shop page reloads once.
const SHELL = 'sathya-shell-v2';
self.addEventListener('install', () => self.skipWaiting());
const isShop = u => /\/(index\.html)?$/.test(u.pathname) && !/admin|field|counter|token/.test(u.pathname);
// staff app (Sathya Field): always fresh when online; the saved copy opens it when there is no internet (SOS etc.)
const isField = u => /\/field\.html$/.test(u.pathname);
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || r.mode !== 'navigate') return;
  const u = new URL(r.url);
  if (u.origin !== self.location.origin) return;
  if (isField(u)) {
    e.respondWith((async () => {
      try { const net = await fetch(r.url, { cache: 'no-cache', credentials: 'same-origin' }); if (net.ok && !net.redirected) { try { await (await caches.open(SHELL)).put('field', net.clone()); } catch (x) {} } return net; }
      catch (err) { const hit = await (await caches.open(SHELL)).match('field'); if (hit) return hit; throw err; }
    })().catch(() => fetch(r)));
    return;
  }
  if (!isShop(u)) return;
  e.respondWith((async () => {
    try {
      const net = await fetch(r.url, { cache: 'no-cache', credentials: 'same-origin' });
      if (net.redirected) return fetch(r); // let the browser follow a redirect itself
      if (net.ok) { try { const c = await caches.open(SHELL); await c.put('shop', net.clone()); } catch (x) {} }
      return net;
    } catch (err) {
      const hit = await (await caches.open(SHELL)).match('shop');
      if (hit) return hit;
      throw err;
    }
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
self.addEventListener('activate', e => e.waitUntil((async () => {
  let hadOld = false;
  try {
    for (const k of await caches.keys()) if (/^sathya-shell-/.test(k) && k !== SHELL) { hadOld = true; await caches.delete(k); }
  } catch (x) {}
  await self.clients.claim();
  // a phone that was showing the old saved page: open the new page once, by itself
  if (hadOld) {
    const list = await self.clients.matchAll({ type: 'window' });
    for (const c of list) { try { const u = new URL(c.url); if (isShop(u) && c.navigate) await c.navigate(c.url); } catch (x) {} }
  }
})()));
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
