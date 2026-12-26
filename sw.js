// 部署时由 scripts/generate-build-meta.mjs 替换为当前 Git 提交版本。
const CACHE_NAME = 'web-shell-__BUILD_VERSION__-static-assets-v7';
// Content-hashed assets remain valid across deployments, unlike page shells.
const CONTENT_CACHE_NAME = 'web-content-assets-v1';
const CONTENT_CACHE_LIMIT = 300;
const SHELL = [
  './',
  './index.html',
  './favicon.svg',
  './apps.js',
  './apps/calendar/icon.svg',
  './apps/todo/icon.svg',
  './apps/image-converter/icon.svg',
  './apps/thought-matrix/icon.svg',
  './apps/cloud/icon.svg',
  './apps/eatwhat/icon.svg',
  './apps/academy/pages/notes/icon.svg',
  './apps/academy/pages/jlhcdh/icon.svg',
  './apps/academy/icon.svg',
  './apps/academy/version-guard.js',
  './apps/academy/home-layout.js',
  './apps/academy/dashboard-workbench.js',
  './apps/academy/network/reliable-store.js',
  './apps/academy/network/store.js',
  './apps/academy/network/sop.js',
  './apps/academy/network/save-status.js',
  './apps/academy/ui/save-status.css',
  './apps/vista/icon.svg',
  './apps/svg/icon.svg',
  './apps/log/icon.svg',
  './apps/avatar/icon.svg',
  './apps/ledger/icon.svg',
  './apps/gui-design-demo/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('web-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function canCache(request) {
  if (request.method !== 'GET' || request.headers.has('range')) return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (/\/(rest|auth|storage|functions|realtime)\/v1(?:\/|$)/.test(url.pathname)) return false;
  if (url.pathname.endsWith('/version.json')) return false;
  return !/\.(?:mp4|mov|mp3|zip|pptx?|xlsx?|xls|csv)$/i.test(url.pathname);
}

async function staleWhileRevalidate(request, event) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const network = fetch(request, { cache: 'no-cache' }).then(async (response) => {
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
    return response;
  }).catch(() => cached);
  event.waitUntil(network);
  return cached || network;
}

async function networkFirst(request, event, cacheName = CACHE_NAME) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  let timer;
  // Return a cached page promptly on a slow network, but let revalidation finish.
  const network = fetch(request, { cache: 'no-cache' }).then(async response => {
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
    return !response.ok && cached ? cached : response;
  }).catch(error => {
    if (cached) return cached;
    throw error;
  });
  event.waitUntil(network.catch(() => {}));
  try {
    return cached ? await Promise.race([
      network, new Promise(resolve => { timer = setTimeout(() => resolve(cached), 600); })
    ]) : await network;
  } finally {
    clearTimeout(timer);
  }
}

async function trimContentCache(cache) {
  try {
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - CONTENT_CACHE_LIMIT)).map(key => cache.delete(key)));
  } catch (_) { /* Cache maintenance must not interrupt navigation. */ }
}

self.addEventListener('fetch', (event) => {
  if (!canCache(event.request)) return;
  const url = new URL(event.request.url);
  // A normal Auto Office revisit can use the cached shell immediately.
  // Explicit reloads and cache-refresh URLs must still consult the network.
  if (event.request.mode === 'navigate' && event.request.cache === 'default' &&
      !url.search && url.pathname.endsWith('/apps/academy/index.html')) {
    event.respondWith(staleWhileRevalidate(event.request, event));
    return;
  }
  // Only a release-versioned static URL is immutable. Manifests and APIs bypass us.
  const version = url.searchParams.get('v');
  if (/^[0-9a-f]{7,40}$/i.test(version || '') && /\.(js|mjs|css|woff2?)$/.test(url.pathname)) {
    event.respondWith((async () => {
      // Only the build's 16-character content hashes are stable across releases.
      const cacheName = /^[0-9a-f]{16}$/i.test(version) ? CONTENT_CACHE_NAME : CACHE_NAME;
      const cache = await caches.open(cacheName);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      const response = await networkFirst(event.request, event, cacheName);
      if (cacheName === CONTENT_CACHE_NAME) event.waitUntil(trimContentCache(cache));
      return response;
    })());
    return;
  }
  if (event.request.mode === 'navigate' || /\.(?:html|js|mjs|css)$/.test(url.pathname)
    || url.pathname.includes('/apps/academy/')) {
    event.respondWith(networkFirst(event.request, event));
    return;
  }
  event.respondWith(staleWhileRevalidate(event.request, event));
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'CACHE_PAGE' || !Array.isArray(event.data.urls)) return;
  event.waitUntil((async () => {
    const shell = await caches.open(CACHE_NAME);
    const content = await caches.open(CONTENT_CACHE_NAME);
    await Promise.allSettled(event.data.urls.slice(0, 100).map(async value => {
      const url = new URL(value, self.location.origin);
      const hashed = /^[0-9a-f]{16}$/i.test(url.searchParams.get('v') || '') && /\.(js|mjs|css|woff2?)$/.test(url.pathname);
      const cache = hashed ? content : shell;
      const request = new Request(url.href, { cache: hashed ? 'force-cache' : 'no-cache' });
      if (!canCache(request)) return;
      if (!(url.pathname.endsWith('/') || /\.(html|js|css|svg|ico|woff2?|ttf)$/.test(url.pathname))) return;
      if (!await cache.match(request)) await cache.add(request);
    }));
    await trimContentCache(content);
  })());
});
