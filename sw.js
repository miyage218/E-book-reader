// Çevrimdışı çalışma ve otomatik güncelleme.
// Yeni sürüm yayınlarken VERSION, js/core.js içindeki APP_V ve index.html içindeki ?v= birlikte artırılmalı.
const VERSION = '2.0.0';
const CACHE = `okuyucu-${VERSION}`;
const v = (p) => `${p}?v=${VERSION}`;
const ASSETS = [
  './', v('css/style.css'),
  v('js/core.js'), v('js/extract.js'), v('js/library.js'), v('js/reader.js'), v('js/tools.js'), v('js/main.js'),
  'lib/pdf.min.js', 'lib/pdf.worker.min.js',
  'fonts/literata-latin-wght-normal.woff2', 'fonts/literata-latin-ext-wght-normal.woff2',
  'fonts/atkinson-latin-400.woff2', 'fonts/atkinson-latin-ext-400.woff2', 'fonts/atkinson-latin-700.woff2', 'fonts/atkinson-latin-ext-700.woff2',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k.startsWith('okuyucu-')) await caches.delete(k);
    await self.clients.claim();
    // Açık olan eski sürümü haberdar et; kitap açık değilse kendini yeniler
    for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ version: VERSION });
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(req.mode === 'navigate' ? page(req) : asset(req));
});

// Sayfa: önce ağ; ağ yavaşsa ya da yoksa cihazdaki kopya
async function page(req) {
  const cached = await caches.match('./');
  const net = fetch(req.url, { cache: 'no-cache' });
  if (!cached) return net;
  const slow = new Promise((r) => setTimeout(() => r(cached), 2500));
  return Promise.race([net.then((r) => (r.ok ? r : cached)).catch(() => cached), slow]);
}
// Dosyalar: adresinde sürüm olduğu için cihazdaki kopya her zaman doğrudur
async function asset(req) {
  return (await caches.match(req)) || fetch(req);
}
