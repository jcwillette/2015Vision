// Keeps the app itself available when the venue network drops. Data from the scoring
// sites is never cached here; the app saves the last good copy of that itself.
const CACHE = 'shell-v4';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/api.js', 'js/util.js', 'js/demo.js', 'js/config.js', 'js/scout.js', 'js/select.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-180.png',
  'fonts/carlito-latin-400-normal.woff2', 'fonts/carlito-latin-700-normal.woff2',
  'fonts/carlito-latin-400-italic.woff2', 'fonts/carlito-latin-700-italic.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/data/')) return;
  // Network first so a new version shows up at once; the saved copy is the fallback.
  // 'no-cache' makes the browser check with the server, so a new version is not held back for minutes.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html'))));
});
