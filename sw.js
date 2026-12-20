// 목소리 항아리 서비스 워커: 앱 껍데기를 미리 담아 두고, 인터넷이 끊겨도 같은 화면을 연다.
// 고칠 때마다 VERSION을 올리면 옛 캐시를 지우고 새로 담는다. 모든 경로는 상대 경로라 어느 주소 아래에 올려도 된다.
const VERSION = 'vp-2026-12-20-2';
const SHELL = [
  './',
  './index.html',
  './style.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './fonts/gaegu-subset.woff2',
  './vendor/three.module.min.js',
  './js/main.js',
  './js/app.js',
  './js/analysis.js',
  './js/shaper.js',
  './js/geometry.js',
  './js/stl.js',
  './js/pot.js',
  './js/store.js',
  './js/ring.js',
  './js/mic.js',
  './js/keys.js',
  './js/sfx.js',
  './js/wheel.js',
  './js/compare.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('vp-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // 화면은 먼저 네트워크(새 판), 안 되면 담아 둔 index.html
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put('./index.html', copy)); }
          return res;
        })
        .catch(() => caches.match('./index.html', { ignoreSearch: true })),
    );
    return;
  }
  // 나머지는 담아 둔 것 먼저, 없으면 네트워크에서 받아 담는다
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    })),
  );
});
