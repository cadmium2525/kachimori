/*
 * オフライン対応（Service Worker）。
 * 一度開くとゲームに要るファイルを全部しまっておき、通信できないときはしまった物で動かす。
 * 通信できるときは毎回新しい物を取りに行く（更新がすぐ届くように）。取れたらしまい直す。
 * ファイルを足したら PRECACHE にも足して、VERSION を上げる。
 */
const VERSION = 'kachimori-v2';
const PRECACHE = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/audio.js',
  'js/config.js',
  'js/daily.js',
  'js/ending.js',
  'js/evaluate.js',
  'js/game.js',
  'js/hall.js',
  'js/haptics.js',
  'js/main.js',
  'js/models.js',
  'js/quality.js',
  'js/scorecard.js',
  'js/share.js',
  'js/textures.js',
  'js/tutorial.js',
  'vendor/rapier.mjs',
  'vendor/three.module.min.js',
  'assets/audio/bgm.mp3',
  'assets/audio/chak0.wav',
  'assets/audio/chak1.wav',
  'assets/audio/chak2.wav',
  'assets/audio/chak3.wav',
  'assets/audio/click.wav',
  'assets/audio/clink0.wav',
  'assets/audio/clink1.wav',
  'assets/audio/clink2.wav',
  'assets/audio/clink3.wav',
  'assets/audio/clink4.wav',
  'assets/audio/clink5.wav',
  'assets/audio/creak0.wav',
  'assets/audio/creak1.wav',
  'assets/audio/done.mp3',
  'assets/audio/fanfare.mp3',
  'assets/audio/grab0.mp3',
  'assets/audio/grab1.mp3',
  'assets/audio/motor.mp3',
  'assets/audio/oops.mp3',
  'assets/audio/pinpon.mp3',
  'assets/audio/place0.mp3',
  'assets/audio/place1.mp3',
  'assets/audio/place2.mp3',
  'assets/audio/pour.mp3',
  'assets/audio/press.wav',
  'assets/audio/result.mp3',
  'assets/audio/slide.wav',
  'assets/audio/spill.mp3',
  'assets/audio/start.mp3',
  'assets/audio/thud.wav',
  'assets/audio/tock0.wav',
  'assets/audio/tock1.wav',
  'assets/audio/tock2.wav',
  'assets/audio/tonton.mp3',
  'assets/audio/unlock.mp3',
  'assets/audio/danger.wav',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon.svg',
];

self.addEventListener('install', (e) => {
  // ブラウザが覚えている古いファイルではなく、サーバーの最新をしまう
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('kachimori-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// 通信が遅いときは、しまった物を先に返す（ページを開くときだけ 4 秒で見切る）
function withTimeout(p, ms) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const nav = req.mode === 'navigate';
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      // GitHub Pages はファイルを 10 分ブラウザに覚えさせるので、毎回サーバーに新しいか確かめる（変わっていなければ 304 で軽い）
      // （ページを開く要求は、そのままでは設定を足せないので URL で取りなおす）
      const net = fetch(nav ? req.url : req, { cache: 'no-cache' });
      const res = await (nav ? withTimeout(net, 4000) : net);
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true }) || (nav ? await cache.match('./') || await cache.match('index.html') : null);
      if (hit) return hit;
      throw err;
    }
  })());
});
