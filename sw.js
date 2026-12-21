// Offline support: cache the app shell, refresh it in the background.
const CACHE = 'food-planner-v15';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/store.js', './js/ingredients.js', './js/basket.js', './js/importer.js', './js/planner.js', './js/relay.js', './js/filters.js', './js/cooking.js', './js/timers.js', './js/dock.js',
  './js/data/catalogue.js', './js/data/recipes.js', './js/data/recipes-more.js', './js/data/recipes-extra.js', './js/data/recipes-bbc.js', './js/data/recipes-bbc2.js', './js/data/recipes-bbc3.js', './js/data/recipes-bbc4.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const fonts = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!sameOrigin && !fonts) return; // recipe imports, helper, images: straight to network
  // stale-while-revalidate
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(req, { ignoreSearch: sameOrigin });
    const fresh = fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
      return res;
    }).catch(() => cached);
    return cached || fresh;
  }));
});
