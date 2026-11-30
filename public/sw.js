// Service worker: makes the app installable and lets the core shell load offline.
//  - App files:      network-first (always fresh when online), cache fallback when offline.
//  - CDN libraries and AI model weights (TensorFlow.js, jsQR, Leaflet, fonts): cache-first, so scanning works offline after the first visit.
//  - Map tiles and the REST API: never cached here.
// Bump VERSION whenever you change the SHELL list so old caches are cleaned up.
const VERSION = 'v1.4.0';
const SHELL_CACHE = 'sortright-shell-' + VERSION;
const LIB_CACHE = 'sortright-libs-v1';

const SHELL = [
  './',
  'index.html',
  'manifest.json',
  'config.js',
  'rules.json',
  'data/seed.json',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'src/styles.css',
  'src/main.js',
  'src/camera.js',
  'src/data.js',
  'src/hash.js',
  'src/i18n.js',
  'src/loader.js',
  'src/loc.js',
  'src/model.js',
  'src/qr.js',
  'src/rules.js',
  'src/session.js',
  'src/settings.js',
  'src/strings.js',
  'src/ui.js',
  'src/voice.js',
  'src/shared/challenges.js',
  'src/shared/engagement.js',
  'src/shared/fraud.js',
  'src/shared/reports.js',
  'src/shared/util.js',
  'src/services/index.js',
  'src/services/local.js',
  'src/services/rest.js',
  'src/views/admin.js',
  'src/views/bins.js',
  'src/views/learn.js',
  'src/views/picker.js',
  'src/views/qrdialog.js',
  'src/views/report.js',
  'src/views/rewards.js',
  'src/views/scan.js',
  'src/views/settings.js',
];

const LIB_HOSTS = [
  'cdn.jsdelivr.net',
  'unpkg.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'storage.googleapis.com',
  'tfhub.dev',
  'www.kaggle.com',
  'teachablemachine.withgoogle.com',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      // add one by one so a single missing file does not abort the whole install
      Promise.all(SHELL.map((url) => cache.add(url).catch(() => console.warn('[sw] could not precache', url))))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== LIB_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req));
    return;
  }
  if (LIB_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(req));
  }
  // everything else (map tiles, REST API on another origin) goes straight to the network
});

async function networkFirst(req) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const shell = await cache.match('index.html');
      if (shell) return shell;
    }
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(LIB_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
    return res;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}
