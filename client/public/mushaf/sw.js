const CACHE_NAME = 'siraj-mushaf-v15';

// ما يلزم لأول صفحة وحده؛ وباقي الخطوط والتفسير يُخزَّن عند أول استعمال
const STATIC_ASSETS = [
  './index.html',
  './manifest.json',
  './records_io.js',
  './app.js',
  './styles.css',
  './quran-data.min.js',
  './fonts/QCF4_QBSML.woff2',
  './fonts/QCF4_Hafs_01_W.woff2',
  './fonts/QCF4_Hafs_02_W.woff2',
];

// خادم الأداة يردّ بصفحته وبحالة نجاح على الملف الناقص؛ فلا تُخزَّن صفحة HTML إلا لعنوان صفحة
const cacheable = (url, response) => {
  if (!response || response.status !== 200 || response.type === 'opaque') return false;
  const path = new URL(url, self.location.href).pathname;
  const isPage = path.endsWith('/') || path.endsWith('.html');
  const isHtml = (response.headers.get('content-type') || '').includes('text/html');
  return isPage || !isHtml;
};

// كل ملف وحده: فشل ملف لا يُفشل التثبيت، ويُخزَّن عند أول استعمال
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => Promise.all(STATIC_ASSETS.map(url =>
      fetch(url)
        .then(response => { if (cacheable(url, response)) return cache.put(url, response); })
        .catch(() => {})
    )))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (!cacheable(event.request.url, response)) return response;
        const clone = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        return response;
      });
    })
  );
});
