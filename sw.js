/* Activate a release only when the trainer, its question banks and its
   analysis dashboard are all available for an offline launch. */
const SCOPE = self.registration.scope;
const PREFIX = 'nlh-poker-trainer-v';
const RELEASE = 7;
const CACHE_NAME = PREFIX + RELEASE + ':' + SCOPE;
const SHELL = [
  './', 'index.html', 'flop-matchups.js', 'position-solutions.js',
  'stack-drills.js', 'comparison-ui.js', 'stats-analysis.js',
  'stats-analysis-ui.js', 'stats-analysis.css', 'offline-ready.js',
  'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'
].map(path => new URL(path, SCOPE).href);
const SHELL_URLS = new Set(SHELL);

function freshRequest(url) {
  return new Request(url, {cache: 'reload'});
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL.map(freshRequest));
    await self.skipWaiting();
  })());
});

async function removeOldVersions() {
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX)) continue;
    const scoped = /^(\d+):(.+)$/.exec(name.slice(PREFIX.length));
    if (scoped && Number(scoped[1]) < RELEASE && scoped[2] === SCOPE) {
      await caches.delete(name);
    } else if (['1', '2', '3'].some(version => name === PREFIX + version)) {
      // Earlier releases used a shared name on the origin. Leave other
      // project sites' files alone when retiring this installation's shell.
      const old = await caches.open(name);
      for (const request of await old.keys()) {
        const url = new URL(request.url);
        if (SHELL_URLS.has(url.origin + url.pathname)) await old.delete(request);
      }
      if (!(await old.keys()).length) await caches.delete(name);
    }
  }
}

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await removeOldVersions();
    await self.clients.claim();
  })());
});

async function offlineReady(repair) {
  const cache = await caches.open(CACHE_NAME);
  const stored = new Set((await cache.keys()).map(request => request.url));
  const missing = SHELL.filter(url => !stored.has(url));
  if (!missing.length) return true;
  if (!repair) return false;
  await cache.addAll(missing.map(freshRequest));
  return true;
}

self.addEventListener('message', event => {
  if (event.data?.type !== 'nlh-offline-status' || !event.ports[0]) return;
  // These open documents require their own readiness version. v7 includes
  // their complete shell. Never certify a newer release than this worker.
  const requested = event.data.release;
  const release = requested === undefined ? 5 : requested === 6 ? 6 : RELEASE;
  const reply = ready => event.ports[0].postMessage({version: 4, release, ready});
  event.waitUntil(offlineReady(event.data.repair === true).then(reply, () => reply(false)));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const key = url.origin + url.pathname;
  if (SHELL_URLS.has(key)) {
    event.respondWith(caches.match(key, {cacheName: CACHE_NAME}).then(hit => hit || fetch(request)));
  } else if (request.mode === 'navigate' && url.href.startsWith(SCOPE)) {
    event.respondWith(fetch(request).catch(async () =>
      (await caches.match(new URL('index.html', SCOPE), {cacheName: CACHE_NAME})) || Response.error()
    ));
  }
});
