/**
 * AI Master Dashboard — Service Worker
 * Uses relative paths so it works cleanly on Cloudflare Pages and
 * GitHub Pages subpaths (e.g. https://username.github.io/repo-name/).
 * Bump CACHE_VERSION after major changes to force cache invalidation.
 */

const CACHE_VERSION = 'v50';
const CACHE_NAME = `ai-master-dashboard-${CACHE_VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './theme-init.js',
  './tailwind-config.js',
  './tokens.css',
  './base.css',
  './components.css',
  './layout.css',
  './a11y.css',
  './styles-ux.css',
  './i18n.js',
  './app.js',
  './pools.js',
  './chart.js',
  './log.js',
  './router.js',
  './roles.js',
  './radar.js',
  './tasks.js',
  './help.js',
  './ux.js',
  './sync.js',
  './memory.css',
  './memory.js',
  './github.css',
  './github.js',
  './auth-vault.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Never cache API, OAuth callback, or live Firebase config endpoints
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.includes('/api/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname === '/firebase-applet-config.json'
  ) return;

  // Navigation requests: network first with cached app shell fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', clone)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match('./index.html', { ignoreSearch: true }))
    );
    return;
  }

  // Same-origin requests: network-first for code/data so HTML & JS never skew,
  // cache-first for static image/icon assets.
  if (url.origin === self.location.origin) {
    const isStaticMedia = /\.(png|jpg|jpeg|webp|svg|ico)$/i.test(url.pathname);

    if (isStaticMedia) {
      event.respondWith(
        caches.match(request, { ignoreSearch: true }).then((cached) => {
          const networkFetch = fetch(request)
            .then((response) => {
              if (response && response.ok) {
                const clone = response.clone();
                caches.open(CACHE_NAME).then((cache) => cache.put(url.pathname, clone)).catch(() => {});
              }
              return response;
            })
            .catch(() => cached);
          return cached || networkFetch;
        })
      );
      return;
    }

    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((response) => {
          if (response && response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(url.pathname, clone)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match(request, { ignoreSearch: true }))
    );
    return;
  }

  // External CDN assets (Tailwind CDN, Google Fonts): cache first for offline support
  const isAllowedCdn =
    url.hostname === 'cdn.tailwindcss.com' ||
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com';

  if (isAllowedCdn) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((response) => {
            if (response && (response.ok || response.type === 'opaque')) {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
            }
            return response;
          })
          .catch(() => cached);
      })
    );
  }
});
