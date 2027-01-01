// For the day a broken version was published and people can't get past it.
// Publish this in place of sw.js. It removes everything that was kept for this
// site's folder and opens the page afresh. Then publish a good version as usual.
const MINE = `bloodpix ${new URL('./', location).pathname} `;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith(MINE)) await caches.delete(name);
  await self.registration.unregister();
  for (const page of await self.clients.matchAll({ type: 'window' })) await page.navigate(page.url);
})()));
