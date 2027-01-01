// Keeps the page's own files, so it opens without a connection. It never sees a
// picture. The build fills in the two lines below (scripts/sw-files.mjs).
const VERSION = '';
const FILES = {};

// Other copies may live on the same address, so each one minds only its own.
const SCOPE = new URL('./', location).pathname;
const MINE = `bloodpix ${SCOPE} `;
const STORE = MINE + VERSION;
const PATHS = new Set(Object.keys(FILES).map((f) => new URL(f, location).pathname));

self.addEventListener('install', (e) => {
  // Asks the server again, and takes a file only if it is exactly the one that was
  // built. A half-finished upload is refused as a whole, and tried again next time.
  const exact = Object.entries(FILES).map(([f, integrity]) => new Request(f, { cache: 'no-cache', integrity }));
  e.waitUntil(caches.open(STORE).then((store) => store.addAll(exact)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((names) =>
    Promise.all(names.filter((n) => n.startsWith(MINE) && n !== STORE).map((n) => caches.delete(n)))));
});

// A new version waits until the person asks for it.
self.addEventListener('message', (e) => { if (e.data === 'use') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const { pathname, origin } = new URL(e.request.url);
  if (e.request.method !== 'GET' || origin !== location.origin) return;
  e.respondWith(answer(e.request, pathname));
});

async function answer(request, pathname) {
  // There is one right answer for each file, whatever a host's Vary header says.
  const kept = await (await caches.open(STORE)).match(request, { ignoreSearch: true, ignoreVary: true });
  if (kept) return kept;
  // Browsers may clear what was kept. Then the page's own files come from the
  // server again. Nothing else is ever asked for.
  return PATHS.has(pathname) || request.mode === 'navigate' ? fetch(request) : new Response(null, { status: 404 });
}
