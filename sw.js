// 목소리 항아리 서비스 워커: 앱 껍데기를 미리 담아 두고, 인터넷이 끊겨도 같은 화면을 연다.
// 판 이름 끝은 담는 파일들의 지문이다. 파일을 고치면 node tools/stamp.mjs 로 다시 찍는다(잊으면 deploy 시험이 실패한다). 모든 경로는 상대 경로라 어느 주소 아래에 올려도 된다.
const VERSION = 'vp-2026-12-27-cb4bb3a1c7';
const SHELL = [
  './',
  './index.html',
  './style.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/profile-caricature.jpg',
  './fonts/gaegu-subset.woff2',
  './fonts/SUITE-Variable.woff2',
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
  './js/predict.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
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
  const mine = (r) => caches.open(VERSION).then((c) => c.match(r, { ignoreSearch: true }));
  if (req.mode === 'navigate') {
    // 화면도 담아 둔 것부터: HTML과 JS가 늘 같은 판이다. 새 판은 새 워커가 다 담은 뒤 index.html의 스크립트가 한 번 다시 읽어 연다.
    const home = ['./', './index.html'].some((p) => new URL(p, self.location.href).pathname === url.pathname);
    event.respondWith(home ? mine('./index.html').then((hit) => hit || fetch(req)) : fetch(req).catch(() => mine('./index.html')));
    return;
  }
  event.respondWith(mine(req).then((hit) => hit || fetch(req)));
});
