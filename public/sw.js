// Keeps the page's own files, so it opens without a connection. It answers only
// from what it stored, and never sees a picture. The build fills in the two
// lines below (scripts/sw-files.mjs).
const VERSION = '';
const FILES = [];

const STORE = `squeeze-${VERSION}`;

self.addEventListener('install', (e) => {
  // Asks the server again, so an old copy in the browser's cache is never stored as new.
  const fresh = FILES.map((f) => new Request(f, { cache: 'no-cache' }));
  e.waitUntil(caches.open(STORE).then((store) => store.addAll(fresh)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((names) =>
    Promise.all(names.filter((n) => n.startsWith('squeeze-') && n !== STORE).map((n) => caches.delete(n)))));
});

// A new version waits until the person asks for it.
self.addEventListener('message', (e) => { if (e.data === 'use') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(STORE).then(async (store) =>
    (await store.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })) ?? new Response(null, { status: 404 })));
});
