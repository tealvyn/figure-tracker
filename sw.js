const CACHE_VERSION = 'figure-tracker-v61-elastic-final';
const RELEASE_QUERY = '?v=elastic-final-61';
// Match the versioned imports in index.html.
const RELEASE_MODULES = [
  './js/animations.js', './js/glass-glare.js', './js/liquid-glass.js', './js/shared-transitions.js', './js/gestures.js', './js/rubber-band.js',
  './js/catalog-history.js', './js/catalog-import.js', './js/catalog-search.js', './js/collection-view.js',
  './js/command-palette.js', './js/events.js', './js/event-themes.js', './js/notifications.js',
  './js/glass-optics.js', './js/i18n.js', './js/main.js', './js/market-observations.js',
  './js/market-tracking.js', './js/ui.js', './js/wishlist-view.js', './js/state.js',
  './js/product-meta.js', './js/spatial-navigation.js', './js/utils.js', './js/media-manager.js'
];
const releasePaths = new Set(RELEASE_MODULES.map(path => new URL(path, self.location.href).pathname));
const EVENT_ARTWORK = Object.entries({
  halloween: ['north', 'web', 'motion'],
  christmas: ['north', 'motion'],
  'new-year': ['north', 'motion'],
  winter: ['north'],
  valentine: ['north'],
  sakura: ['north', 'motion', 'petal'],
  summer: ['north'],
  autumn: ['north'],
  'miku-day': ['north', 'motion'],
  'miku-birthday': ['north'],
  custom: []
}).flatMap(([theme, extra]) => ['banner', 'corner', 'badge', 'crest', ...extra]
  .map(asset => `./assets/events/${theme}/${asset}.svg`));
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './animations.css',
  './glass-optics.css',
  './glass-system.css',
  './shared-transitions.css',
  './gestures.css',
  './spatial.css',
  './media-manager.css',
  './event-themes.css',
  './manifest.json',
  './js/api.js',
  './js/animations.js',
  './js/app-background.js',
  './js/catalog-import.js',
  './js/catalog-history.js',
  './js/catalog-search.js',
  './js/catalog-sources.js',
  './js/clipboard-import.js',
  './js/collection-view.js',
  './js/command-palette.js',
  './js/data-portability.js',
  './js/events.js',
  './js/event-decorations.js',
  './js/event-themes.js',
  './js/glass-glare.js',
  './js/glass-optics.js',
  './js/shared-transitions.js',
  './js/gestures.js',
  './js/rubber-band.js',
  './js/spatial-navigation.js',
  './js/i18n.js',
  './js/item-media.js',
  './js/liquid-glass.js',
  './js/main.js',
  './js/market-observations.js',
  './js/market-tracking.js',
  './js/media-manager.js',
  './js/media-storage.js',
  './js/notifications.js',
  './js/product-meta.js',
  './js/state.js',
  './js/status.js',
  './js/order-cancellation.js',
  './js/order-lifecycle.js',
  './js/ui.js',
  './js/utils.js',
  './js/wishlist-view.js',
  './icons/favicon.ico',
  './icons/icon-16.png',
  './icons/icon-32.png',
  './icons/icon-48.png',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
  ...EVENT_ARTWORK
];

const OPTIONAL_ASSETS = [
  'https://cdn.jsdelivr.net/npm/chart.js'
];

const BYPASS_HOSTS = new Set([
  'api.telegram.org',
  'script.google.com',
  'script.googleusercontent.com',
  'catbox.moe',
  'files.catbox.moe'
]);

function shouldCacheResponse(response) {
  if (!response) return false;
  if (response.status === 206) return false;
  const contentType = (response.headers && typeof response.headers.get === 'function')
    ? (response.headers.get('content-type') || '')
    : '';
  if (contentType.toLowerCase().includes('video/')) return false;
  return response.ok || response.type === 'opaque';
}

async function fetchShell(request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    await cache.addAll(APP_SHELL.map(path =>
      new Request(RELEASE_MODULES.includes(path) ? path + RELEASE_QUERY : path, { cache: 'reload' })));
    await Promise.all(OPTIONAL_ASSETS.map(url => cache.add(url).catch(() => null)));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('figure-tracker-') && key !== CACHE_VERSION).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.cache === 'no-store') return;

  const url = new URL(request.url);
  if (!['http:', 'https:'].includes(url.protocol)) return;

  // 1. Hard bypass for Telegram, Google Script, and Catbox
  if (BYPASS_HOSTS.has(url.hostname)) {
    return;
  }

  // 2. Bypass Range requests and video streaming files
  if (request.headers && typeof request.headers.has === 'function' && request.headers.has('range')) {
    return;
  }
  if (/\.(?:mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(url.pathname)) {
    return;
  }

  // 3. Navigation requests (App Shell HTML)
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      try {
        const fresh = await fetchShell(request);
        if (shouldCacheResponse(fresh)) {
          cache.put('./index.html', fresh.clone());
        }
        return fresh;
      } catch {
        return (await cache.match('./index.html')) || Response.error();
      }
    })());
    return;
  }

  const isLocalAsset = url.origin === location.origin;
  if (isLocalAsset && url.searchParams.has('v') && releasePaths.has(url.pathname)) {
    // A module import must receive the requested release, including offline.
    // A response for the same path with a different query can have different exports.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      return (await cache.match(request)) || fetchShell(request).catch(() => Response.error());
    })());
    return;
  }
  const isFreshFirstAsset = isLocalAsset && /\.(?:html?|css|js)$/i.test(url.pathname);

  // 4. Local App Shell scripts/styles/html: network-first with ignoreSearch for cache matching
  if (isFreshFirstAsset) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      try {
        const response = await fetchShell(request);
        if (shouldCacheResponse(response)) {
          cache.put(request, response.clone());
          try { cache.put(url.pathname, response.clone()); } catch {}
        }
        return response;
      } catch {
        return (await cache.match(request, { ignoreSearch: true })) ||
               (await cache.match(url.pathname, { ignoreSearch: true })) || Response.error();
      }
    })());
    return;
  }

  // 5. Other local assets (images/icons) and optional external assets
  if (isLocalAsset || OPTIONAL_ASSETS.includes(request.url)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = isLocalAsset
        ? ((await cache.match(request)) || (await cache.match(url.pathname)))
        : await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (shouldCacheResponse(response)) {
        if (isLocalAsset) {
          try { cache.put(url.pathname, response.clone()); } catch {}
        }
        cache.put(request, response.clone());
      }
      return response;
    })());
  }
});
