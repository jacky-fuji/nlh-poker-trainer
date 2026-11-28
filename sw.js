/* NLH Poker Trainer — Service Worker
 * Cache-first for the app shell so the trainer works fully offline
 * (e.g. in airplane mode) after the first visit.
 */
const CACHE_PREFIX = 'nlh-poker-trainer-v';
const CACHE_NAME = `${CACHE_PREFIX}3`;
const APP_SHELL = [
  './',
  './index.html',
  './flop-matchups.js',
  './manifest.webmanifest',
  './icon.svg'
];

self.addEventListener('install', (event) => {
  // A fresh version of the cache must also refresh any still-fresh HTTP copies.
  const shellRequests = APP_SHELL.map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(shellRequests))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  event.respondWith(
    caches.match(request, { cacheName: CACHE_NAME, ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        return response;
      }).catch(() => caches.match('./index.html', { cacheName: CACHE_NAME }));
    })
  );
});
