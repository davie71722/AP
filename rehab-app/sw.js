// 舊版離線快取退場：清除此路徑的快取並重新載入，讓頁面轉到新網址。不影響同網站的其他 App。
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.includes(self.registration.scope)).map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((list) => list.forEach((c) => c.navigate(c.url))),
  );
});
