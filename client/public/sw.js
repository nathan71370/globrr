// Globrr service worker.
// What it keeps on the device:
// - the build's files (hashed, immutable), the icons, the offline page and the app's page itself, so the app
//   opens without a network;
// - the last copy of what one reads offline: one's own trips and their organizers (never another member's
//   globe). The network always comes first; the copy is only served when the network fails. It is emptied
//   on sign-out and as soon as the server says the session has ended.
// Everything else (other pages, the rest of the API, anything that writes) always goes to the network.
// `__BUILD__` and `__ASSETS__` are replaced at build time (see vite.config.ts): a new build gets a new cache,
// and `activate` deletes the old ones, hashed files of past builds included.
const CACHE = 'globrr-__BUILD__';
const DATA = 'globrr-data-v1';
const OFFLINE_URL = '/offline.html';
const SHELL_URL = '/';
const PRECACHE = [OFFLINE_URL, '/icons/icon-192.png', '/icons/icon-512.png'];
const ASSETS = JSON.parse('__ASSETS__' === '__' + 'ASSETS__' ? '[]' : '__ASSETS__');

/** One's own data read offline: asked without `?user=` (another member's globe is never kept). */
const KEPT = [
  /^\/api\/(me|config|trips|people|countries|countries\.geojson|wishlist|auth\/state)$/,
  /^\/api\/trips\/\d+\/(organizer|organizer\/shared|comments)$/,
];
function keptOffline(url) {
  return url.search === '' && KEPT.some((re) => re.test(url.pathname));
}
function isSignOut(url) {
  return url.pathname === '/auth/logout' || url.pathname === '/api/auth/logout';
}
function isImmutableAsset(url) {
  return url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/');
}
const isShell = (res) => res.ok && !res.redirected && res.type === 'basic' && (res.headers.get('content-type') || '').startsWith('text/html');

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      await cache.addAll(PRECACHE);
      // The rest is a bonus for offline use: a file or the page missing must not keep the worker from installing.
      await cache.addAll(ASSETS).catch(() => {});
      await fetch(SHELL_URL, { credentials: 'same-origin' }).then((res) => (isShell(res) ? cache.put(SHELL_URL, res) : undefined)).catch(() => {});
    }).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('globrr-') && k !== CACHE && k !== DATA).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** A page: the network first. Without it, the app's page as last read (for `/`), else the offline page. */
async function page(request, url) {
  const shell = url.pathname === SHELL_URL;
  try {
    const res = await fetch(request);
    if (shell && isShell(res)) { const cache = await caches.open(CACHE); await cache.put(SHELL_URL, res.clone()); }
    return res;
  } catch {
    const cache = await caches.open(CACHE);
    return (shell ? await cache.match(SHELL_URL) : undefined) || (await cache.match(OFFLINE_URL)) || Response.error();
  }
}

/** One's own data: the network first, its answer kept; the last copy when the network fails. */
async function data(request) {
  const cache = await caches.open(DATA);
  try {
    const res = await fetch(request);
    if (res.ok) await cache.put(request, res.clone());
    // the session has ended: nothing of it stays on the device
    else if (res.status === 401) await caches.delete(DATA);
    return res;
  } catch (err) {
    const kept = await cache.match(request);
    if (kept) return kept;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Signing out empties the copies kept for offline reading (the request itself goes on to the network).
  if (isSignOut(url)) { event.waitUntil(caches.delete(DATA)); return; }
  if (request.method !== 'GET') return;

  if (request.mode === 'navigate') {
    event.respondWith(page(request, url));
    return;
  }

  if (isImmutableAsset(url)) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      }),
    );
    return;
  }

  if (keptOffline(url)) event.respondWith(data(request));
});
