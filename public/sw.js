// Service worker de limpeza: desativa o cache antigo do PWA e sai de cena.
// Ele substitui o service worker das versoes antigas (que prendia o jogo em
// uma versao velha, sem o servidor online) e apaga os caches salvos.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        await self.registration.unregister();
      } catch {
        // ignora
      }
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch {
        // ignora
      }
      try {
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clients) {
          try {
            await client.navigate(client.url);
          } catch {
            // ignora
          }
        }
      } catch {
        // ignora
      }
    })()
  );
});
