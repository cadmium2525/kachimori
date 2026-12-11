// X（旧 Twitter）広告用の PV（縦 9:16）を、実際のゲーム画面から 1 コマずつ撮る。
// 時計を止めた（Playwright の page.clock）ブラウザで、ゲームを 1/30 秒ずつ進めてスクリーンショットを撮り、
// 鳴った効果音を時刻つきで記録する。音のミックスと動画の書き出しは tools/make-pv-mix.py。
//
//   python3 -m http.server 8765 --bind 127.0.0.1   （リポジトリの一番上で）
//   node tools/make-pv.cjs                          → pv-work/frames/<場面>/*.jpg と pv-work/clips.json
//   PREVIEW=1 node tools/make-pv.cjs                → 10 コマに 1 枚だけ撮る（構図の確認用）
//   python3 tools/make-pv-mix.py                    → pv-work/kachimori_pv.mp4
//   PV_ONLY=none PV_OG=1 node tools/make-pv.cjs     → pv-work/og-*.png（URL を貼ったときのカード画像 1200×630 の候補。選んで og.png に）
//
// 字幕の書体：Dela Gothic One・M PLUS Rounded 1c（SIL Open Font License。npm の @fontsource から）
// FONT_DIR に node_modules/@fontsource のある場所を渡す（初期値は pv-work/node_modules/@fontsource）
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WORK = path.resolve(process.env.PV_WORK || path.join(ROOT, 'pv-work'));
const PREVIEW = process.env.PREVIEW === '1';
const FONT_DIR = path.resolve(process.env.FONT_DIR || path.join(ROOT, 'pv-work/node_modules/@fontsource'));
const SITE = process.env.PV_URL || 'http://127.0.0.1:8765/index.html';
const URL_TEXT = process.env.PV_URL_TEXT || 'cadmium2525.github.io/kachimori';
const FPS = 30;
const SEED = Number(process.env.PV_SEED || 7);
// PV_ONLY=hook,end のように場面を選ぶと、その場面だけ撮りなおす（ほかの場面も同じように動かすが撮らない。乱数を固定しているので同じ動きになる）
const ONLY = process.env.PV_ONLY ? new Set(process.env.PV_ONLY.split(',')) : null;
const OG = process.env.PV_OG === '1';

// 場面（撮る順）。PV ではこの順ではなく tools/make-pv-mix.py の ORDER の順に並べる
const CAPTIONS = {
  hook: { l1: 'ドル箱に', l2: '何枚 詰められる？' },
  kachi: { l1: '立てて並べて', l2: 'カチ盛り' },
  konoha: { l1: '寝かせて重ねて', l2: '木の葉積み' },
  tonton: { l1: '傾けて', l2: 'トントン' },
  press: { l1: '最後は指で', l2: 'ギュッ！', l3: '箱がたわむほど詰め込め' },
  spill: { l1: 'こぼれたら', l2: '終了' },
  count: { l1: '計数機で', l2: '答え合わせ' },
  result: null,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(WORK, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 540, height: 960 }, deviceScaleFactor: PREVIEW ? 1 : 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  page.on('console', (m) => { const t = m.text(); if (!t.includes('GL Driver')) console.log('[page]', t); });
  // 字幕の書体はローカルの node_modules から配る
  await page.route('**/__pvfont/**', (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^.*__pvfont\//, ''));
    const file = path.join(FONT_DIR, rel);
    if (!file.startsWith(FONT_DIR) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'font/woff';
    return route.fulfill({ status: 200, body: fs.readFileSync(file), headers: { 'content-type': type } });
  });
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000); // 本当の時間では進まないようにする（runFor でだけ進む）
  // 画面の更新（requestAnimationFrame）は自分で 1/60 秒ずつ回す（Playwright の時計まかせだと、1 秒に 1.2 秒ぶん進むことがある）
  await page.addInitScript(() => {
    let q = [], id = 0;
    window.requestAnimationFrame = (cb) => { q.push(cb); return ++id; };
    window.cancelAnimationFrame = () => {};
    window.__pvTick = () => { const run = q; q = []; const t = performance.now(); for (const cb of run) cb(t); };
  });
  await page.addInitScript((seed) => {
    // 毎回同じ PV になるよう、乱数を固定する
    let s = seed >>> 0 || 1;
    Math.random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    localStorage.setItem('km_best', '0');
    localStorage.setItem('km_serial', '0');
    localStorage.setItem('km_tut', 'done'); // 操作ガイドは出さない
  }, SEED);
  // ゲームを sec 秒進める（1/60 秒ごとに時計を進めて、画面の更新を 1 回）
  // （時計は 1ms 単位なので、16・17・17ms と進めて平均 1/60 秒にする）
  let tickDebt = 0, ticks = 0;
  async function advance(sec) {
    tickDebt += sec * 60;
    while (tickDebt >= 0.999) {
      const ms = Math.round(((ticks + 1) * 1000) / 60) - Math.round((ticks * 1000) / 60);
      ticks++;
      await page.clock.runFor(ms);
      await page.evaluate(() => window.__pvTick());
      tickDebt -= 1;
    }
  }
  await page.goto(SITE);
  for (let i = 0; i < 600; i++) {
    if (await page.evaluate(() => !!window.__km && !document.getElementById('startBtn').disabled)) break;
    await advance(0.1);
    await sleep(100);
  }
  await page.evaluate(() => document.getElementById('startBtn').click());
  await advance(0.3);

  // ---------- ページ側の道具 ----------
  await page.evaluate(({ captions }) => {
    const k = window.__km, g = k.game, A = k.audio;
    const pv = (window.__pv = { rec: false, tf: 0, fc: 0, speed: 1, ev: [], loopId: 0 });
    // 描くのは撮る直前だけ（撮らないコマは物理だけ進める）
    const render = g.render.bind(g);
    g.render = () => {};
    pv.render = render;
    // 効果音の記録（PV の時刻）
    pv.now = () => pv.tf + (performance.now() - pv.fc) / 1000 / pv.speed;
    const play = A.play.bind(A);
    A.play = (name, o = {}) => {
      if (pv.rec) pv.ev.push({ k: 'play', name, gain: o.gain ?? 1, rate: o.rate ?? 1, pan: o.pan ?? 0, t: pv.now() + (o.delay || 0) / pv.speed });
      return play(name, o);
    };
    const loop = A.loop.bind(A);
    A.loop = (name, gain = 1) => {
      const id = ++pv.loopId;
      if (pv.rec) pv.ev.push({ k: 'loop', id, name, gain, t: pv.now() });
      const h = loop(name, gain);
      return {
        setGain: (v, tc = 0.08) => { if (pv.rec) pv.ev.push({ k: 'gain', id, v, tc, t: pv.now() }); h.setGain(v, tc); },
        stop: (fade = 0.25) => { if (pv.rec) pv.ev.push({ k: 'stop', id, fade, t: pv.now() }); h.stop(fade); },
      };
    };
    // 画面：操作パネル・上の帯・ヒントは隠して、3D を全面に
    const st = document.createElement('style');
    st.textContent = `
      @import url('/__pvfont/dela-gothic-one/index.css');
      @import url('/__pvfont/m-plus-rounded-1c/800.css');
      #panel, #hud, #hint { display: none !important; }
      #pvCap { position: fixed; left: 0; right: 0; top: 7.5%; text-align: center; pointer-events: none; z-index: 50; }
      #pvCap div { display: block; white-space: nowrap; transform-origin: 50% 60%; }
      #pvCap .l1 { font: 400 31px 'Dela Gothic One'; color: #fff; -webkit-text-stroke: 9px #3a0008; paint-order: stroke fill; letter-spacing: 0.04em; filter: drop-shadow(0 4px 0 rgba(0,0,0,0.35)); }
      #pvCap .l2 { margin-top: 2px; font: 400 60px 'Dela Gothic One'; color: #ffd23a; -webkit-text-stroke: 12px #6b0010; paint-order: stroke fill; letter-spacing: 0.02em; filter: drop-shadow(0 6px 0 rgba(0,0,0,0.4)); }
      #pvCap .l3 { margin-top: 12px; display: inline-block; font: 800 21px 'M PLUS Rounded 1c'; color: #fff; background: rgba(150,0,20,0.85); padding: 6px 16px 7px; border-radius: 99px; }
      #pvEnd { position: fixed; inset: 0; z-index: 60; display: none; overflow: hidden; background: #120006; }
      #pvEnd .bg { position: absolute; inset: -4%; background-size: cover; background-position: center; filter: blur(7px) brightness(0.55) saturate(1.2); }
      #pvEnd .in { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
      #pvEnd .logo { font: 400 104px 'Dela Gothic One'; color: #ffd23a; -webkit-text-stroke: 16px #6b0010; paint-order: stroke fill; filter: drop-shadow(0 8px 0 rgba(0,0,0,0.45)); letter-spacing: 0.02em; }
      #pvEnd .sub { margin-top: 2px; font: 400 32px 'Dela Gothic One'; color: #fff; -webkit-text-stroke: 8px #3a0008; paint-order: stroke fill; }
      #pvEnd .tags { margin-top: 40px; display: flex; gap: 10px; }
      #pvEnd .tags span { font: 800 22px 'M PLUS Rounded 1c'; color: #3a0008; background: #ffd23a; padding: 6px 14px 7px; border-radius: 10px; }
      #pvEnd .cta { margin-top: 30px; font: 800 27px 'M PLUS Rounded 1c'; color: #fff; }
      #pvEnd .url { margin-top: 14px; font: 800 24px 'M PLUS Rounded 1c'; color: #fff; background: rgba(255,255,255,0.14); border: 2px solid rgba(255,255,255,0.5); padding: 8px 20px 9px; border-radius: 99px; letter-spacing: 0.01em; }
    `;
    document.head.appendChild(st);
    const cap = document.createElement('div');
    cap.id = 'pvCap';
    cap.innerHTML = '<div class="l1"></div><div class="l2"></div><div><span class="l3"></span></div>';
    document.body.appendChild(cap);
    const end = document.createElement('div');
    end.id = 'pvEnd';
    end.innerHTML = '<div class="bg"></div><div class="in"><div class="logo">カチモリ</div><div class="sub">ドル箱メダル詰め</div><div class="tags"><span>無料</span><span>登録不要</span><span>スマホ・PC</span></div><div class="cta">ブラウザですぐ遊べる</div><div class="url"></div></div>';
    document.body.appendChild(end);
    // 書体を先に読んでおく（使う字だけ読む書体なので、全部の字で）
    const all = Object.values(captions).filter(Boolean).map((c) => Object.values(c).join('')).join('') + 'カチモリドル箱メダル詰め無料登録不要スマホ・PCブラウザですぐ遊べる.abcdefghijklmnopqrstuvwxyz/0123456789';
    pv.fontsReady = Promise.all([document.fonts.load(`60px "Dela Gothic One"`, all), document.fonts.load(`800 24px "M PLUS Rounded 1c"`, all)]);
    pv.caption = (c) => {
      cap.style.display = c ? 'block' : 'none';
      const set = (sel, v) => { const e = cap.querySelector(sel); e.textContent = v || ''; e.style.display = v ? '' : 'none'; };
      set('.l1', c && c.l1); set('.l2', c && c.l2); set('.l3', c && c.l3);
      pv.capOn = !!c;
    };
    // 字幕の出方：ポンと大きくなって止まる（行ごとに少しずらす）
    const back = (u) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2; };
    pv.capUpdate = (t) => {
      if (!pv.capOn) return;
      [['.l1', 0], ['.l2', 0.1], ['.l3', 0.35]].forEach(([sel, d]) => {
        const e = cap.querySelector(sel);
        const u = Math.min(1, Math.max(0, (t - d) / 0.28));
        e.style.opacity = Math.min(1, u * 3);
        e.style.transform = `scale(${(0.4 + 0.6 * back(u)).toFixed(4)})`;
      });
    };
    pv.endCard = (bgUrl, urlText) => {
      end.style.display = 'block';
      end.querySelector('.bg').style.backgroundImage = `url(${bgUrl})`;
      end.querySelector('.url').textContent = urlText;
    };
    pv.endUpdate = (t) => {
      const ease = (u) => 1 - (1 - u) ** 3;
      end.querySelector('.bg').style.transform = `scale(${(1.06 + t * 0.012).toFixed(4)})`;
      const items = [['.logo', 0], ['.sub', 0.15], ['.tags', 0.35], ['.cta', 0.55], ['.url', 0.7]];
      for (const [sel, d] of items) {
        const e = end.querySelector(sel);
        const u = Math.min(1, Math.max(0, (t - d) / 0.35));
        e.style.opacity = u;
        e.style.transform = sel === '.logo' ? `scale(${(0.4 + 0.6 * back(u)).toFixed(4)})` : `translateY(${((1 - ease(u)) * 24).toFixed(1)}px)`;
      }
    };
    // ---------- 見えない所で詰める（撮らない） ----------
    const DT = 1 / 60;
    pv.sim = (frames) => {
      let sp = null;
      for (let f = 0; f < frames; f++) {
        g.stepPhysics(DT);
        const s = g.updateCoins(DT, true);
        if (s) sp = s;
      }
      g.syncBoxVisual(0);
      return sp;
    };
    // 範囲の中で、いちばん低く置ける安全な所
    pv.pick = (cands, r = {}) => {
      const x0 = r.x0 ?? -13, x1 = r.x1 ?? 13, z0 = r.z0 ?? -6.5, z1 = r.z1 ?? 6.5;
      let best = null;
      for (let s = 0; s < cands; s++) {
        g.held.ax = x0 + Math.random() * (x1 - x0);
        g.held.az = z0 + Math.random() * (z1 - z0);
        g.held.lift = 0;
        g.updateHeld(0);
        if (g.held.unsafe || (r.pressable && !g.held.pressable)) continue;
        if (!best || g.hoverLocalY < best.y) best = { ax: g.held.ax, az: g.held.az, y: g.hoverLocalY };
      }
      return best;
    };
    pv.place = (b) => { g.held.ax = b.ax; g.held.az = b.az; g.held.lift = 0; g.updateHeld(0); g.held.lift = 0; return g.release(); };
    pv.fill = ({ drops, region, tilt = 90, n = 15, cands = 24, maxY = 99, press = false, frames = 45 }) => {
      k.setTilt(tilt);
      k.setN(n);
      let done = 0;
      for (let i = 0; i < drops; i++) {
        const b = pv.pick(cands, { ...region, pressable: press === 'only' });
        if (!b || b.y > maxY) continue;
        pv.place(b);
        if (pv.sim(press ? 10 : frames)) return { spilled: true, done };
        if (press && g.pressStart()) { pv.sim(50); g.pressEnd(); }
        if (press && pv.sim(35)) return { spilled: true, done };
        done++;
      }
      return { done, inBox: g.inBox };
    };
    pv.bulge = () => g.panels.map((p) => +(g.panelAngle(p) * 65).toFixed(1));
  }, { captions: CAPTIONS });
  await page.evaluate(() => window.__pv.fontsReady);

  // ---------- 撮る道具 ----------
  const clips = [];
  let cur = null;
  const pe = (fn, arg) => page.evaluate(fn, arg);
  async function roll(sec) {
    // 撮らずに時間を進める（カメラを落ち着かせる）
    await pe(() => { window.__pv.rec = false; });
    await advance(sec);
  }
  async function cutCamera(c) {
    await pe((c) => {
      const cam = window.__km.cam;
      cam.user = true;
      Object.assign(cam.goal, { az: c.az, el: c.el, distK: c.distK, fit: c.fit ?? 15.5 });
      cam.goal.target.set(...c.target);
    }, c);
    await roll(c.settle ?? 1.6);
  }
  async function beginClip(name) {
    const dir = path.join(WORK, PREVIEW ? 'preview' : 'frames', name);
    const capture = !ONLY || ONLY.has(name);
    if (capture) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
    }
    cur = { name, dir, n: 0, shots: 0, capture };
    await pe((c) => { const pv = window.__pv; pv.ev = []; pv.caption(c); }, CAPTIONS[name] || null);
    console.log(`clip ${name} …`);
  }
  // n コマ撮る。each(t) は各コマの前に呼ぶ（t は場面の中の秒）。speed：ゲームを何倍速で進めるか
  // stopIf()：進めた後、撮る前に調べて、true ならそのコマは撮らずに終わる（次の場面が映りこまないように）
  async function shoot(n, { speed = 1, each = null, until = null, stopIf = null } = {}) {
    for (let i = 0; i < n; i++) {
      const t = cur.n / FPS;
      if (each) await each(t);
      await pe(({ tf, speed }) => { const pv = window.__pv; pv.rec = true; pv.tf = tf; pv.speed = speed; pv.fc = performance.now(); }, { tf: t, speed });
      await advance(speed / FPS);
      if (stopIf && (await stopIf())) break;
      if (cur.capture) await pe((t) => { const pv = window.__pv; pv.capUpdate(t); if (pv.endOn) pv.endUpdate(t); pv.render(); }, t + 1 / FPS);
      if (cur.capture && (!PREVIEW || cur.n % 10 === 0)) {
        await page.screenshot({ path: path.join(cur.dir, `${String(cur.n).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 93 });
        cur.shots++;
      }
      cur.n++;
      if (until && (await until(cur.n / FPS))) break;
    }
  }
  async function endClip() {
    const ev = await pe(() => { const pv = window.__pv; pv.rec = false; return pv.ev; });
    clips.push({ name: cur.name, frames: cur.n, events: ev });
    console.log(`  ${cur.name}: ${cur.n} frames (${(cur.n / FPS).toFixed(2)}s), ${ev.length} sounds`);
    fs.writeFileSync(path.join(WORK, PREVIEW ? 'clips-preview.json' : 'clips.json'), JSON.stringify({ fps: FPS, clips }, null, 1));
  }
  // つまんだメダルの位置を、keys（[時刻, x, z]）の間でなめらかに動かす
  const aimAt = (keys, t) => {
    let i = 0;
    while (i < keys.length - 1 && t > keys[i + 1][0]) i++;
    const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)];
    const u = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 1;
    const e = u * u * (3 - 2 * u);
    return [a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e];
  };
  const setAim = (x, z) => pe(([x, z]) => { const h = window.__km.game.held; h.ax = x; h.az = z; }, [x, z]);
  // 予定表：[[時刻, 関数], ...] を時刻が来たら 1 回ずつ実行
  const scheduler = (list) => {
    const done = new Set();
    return async (t) => { for (let i = 0; i < list.length; i++) if (!done.has(i) && t >= list[i][0]) { done.add(i); await list[i][1](); } };
  };
  const drop = () => pe(() => window.__km.drop());

  // ---------- URL を貼ったときのカード画像（1200×630）：満杯の箱を右に、文字を左に ----------
  async function makeOg() {
    await page.setViewportSize({ width: 1200, height: 630 });
    await pe(() => {
      const g = window.__km.game;
      g.hand.visible = false; g.fingerGroup.visible = false; g.held.visible = false;
      window.__pv.caption(null);
      const st = document.createElement('style');
      st.textContent = `
        #pvOg { position: fixed; inset: 0; z-index: 70; pointer-events: none; }
        #pvOg .shade { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(20,0,6,0.94) 0%, rgba(20,0,6,0.84) 33%, rgba(20,0,6,0.3) 55%, rgba(20,0,6,0) 68%); }
        #pvOg .in { position: absolute; left: 62px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; }
        #pvOg .kick { font: 800 24px 'M PLUS Rounded 1c'; color: #3a0008; background: #ffd23a; padding: 5px 16px 6px; border-radius: 99px; }
        #pvOg .logo { margin-top: 6px; font: 400 126px/1.2 'Dela Gothic One'; color: #ffd23a; -webkit-text-stroke: 18px #6b0010; paint-order: stroke fill; filter: drop-shadow(0 8px 0 rgba(0,0,0,0.45)); letter-spacing: 0.02em; }
        #pvOg .sub { margin-top: 4px; font: 400 40px/1.32 'Dela Gothic One'; color: #fff; -webkit-text-stroke: 9px #3a0008; paint-order: stroke fill; }
        #pvOg .tags { margin-top: 28px; display: flex; gap: 10px; }
        #pvOg .tags span { font: 800 22px 'M PLUS Rounded 1c'; color: #fff; border: 2px solid rgba(255,255,255,0.6); background: rgba(255,255,255,0.08); padding: 5px 14px 6px; border-radius: 10px; }
      `;
      document.head.appendChild(st);
      const og = document.createElement('div');
      og.id = 'pvOg';
      og.innerHTML = '<div class="shade"></div><div class="in"><div class="kick">ドル箱メダル詰めゲーム</div><div class="logo">カチモリ</div><div class="sub">ドル箱に、メダルは<br>何枚詰められる？</div><div class="tags"><span>無料</span><span>登録不要</span><span>スマホ・PC</span></div></div>';
      document.body.appendChild(og);
      return document.fonts.load(`126px "Dela Gothic One"`, og.textContent).then(() => document.fonts.load(`800 24px "M PLUS Rounded 1c"`, og.textContent));
    });
    // 候補をいくつか撮る（箱は画面の右寄せ：カメラの写す範囲を左へずらす）
    const cands = [
      { az: 0.35, el: 0.62, distK: 0.9, target: [0, 4.2, 0], shift: 250 },
      { az: 0.55, el: 0.78, distK: 0.92, target: [0, 4, 0], shift: 250 },
      { az: Math.PI / 2 + 0.5, el: 0.85, distK: 0.95, target: [0, 4, 0], shift: 240 },
      { az: -0.4, el: 0.55, distK: 0.88, target: [0, 4.4, 0], shift: 250 },
      { az: 0.2, el: 0.45, distK: 0.8, target: [0, 5, 0], shift: 260 },
    ];
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      await pe((sh) => { const cam = window.__km.game.camera; cam.setViewOffset(1200, 630, -sh, 0, 1200, 630); }, c.shift);
      await cutCamera({ ...c, settle: 2.5 });
      await pe(() => window.__pv.render());
      const file = path.join(WORK, `og-${i + 1}.png`);
      await page.screenshot({ path: file, scale: 'css' });
      console.log('og', file, JSON.stringify(c));
    }
  }

  // ================= 1. カチ盛り（空の箱に、立てたメダルの列を並べる） =================
  await pe(() => { const k = window.__km; k.setTilt(90); k.setYaw(0); k.setN(15); k.setBoxTilt(0, 0); });
  {
    const xs = -10.9, zs = [-3.9, -1.3, 1.3, 3.9, -3.9, -1.3];
    const pos = zs.map((z, i) => [i < 4 ? xs : xs + 2.6, z]);
    await setAim(pos[0][0], pos[0][1]);
    await cutCamera({ az: Math.PI / 2 + 0.55, el: 0.72, distK: 0.62, fit: 15.5, target: [-7.5, 1.2, 0] });
    await beginClip('kachi');
    const keys = [], acts = [];
    const step = 0.62;
    pos.forEach(([x, z], i) => {
      const t0 = 0.15 + i * step;
      keys.push([t0, x, z], [t0 + 0.3, x, z]);
      acts.push([t0 + 0.32, drop]);
    });
    const sch = scheduler(acts);
    await shoot(Math.round(FPS * 4.1), {
      speed: 1.15,
      each: async (t) => { const [x, z] = aimAt(keys, t); await setAim(x, z); await sch(t); await pe((t) => { const c = window.__km.cam; c.goal.az = Math.PI / 2 + 0.55 - t * 0.05; }, t); },
    });
    await endClip();
  }

  // ================= 2. 木の葉積み（列の手前に、寝かせたメダルをもたれさせる） =================
  // 見えない所で、箱の奥半分に立てた列を詰めておく
  console.log('fill (back half):', JSON.stringify(await pe(() => window.__pv.fill({ drops: 46, region: { x0: -13, x1: -1.5 }, maxY: 4.2 }))));
  {
    await pe(() => { const k = window.__km; k.setTilt(65); k.setYaw(0); k.setN(15); });
    // いまの列の手前の端を探す
    const front = await pe(() => {
      const g = window.__km.game;
      let mx = -13;
      for (const c of g.frozen) if (c.local.p.y < 3) mx = Math.max(mx, c.local.p.x);
      return mx;
    });
    const x = Math.min(2, front + 2.2);
    const zs = [-3.6, 0, 3.6];
    await setAim(x + 0.5, zs[0]);
    await cutCamera({ az: Math.PI / 2 + 1.0, el: 0.62, distK: 0.5, fit: 15.5, target: [x - 2.5, 2.6, 0] });
    await beginClip('konoha');
    const keys = [], acts = [];
    zs.forEach((z, i) => {
      const t0 = 0.12 + i * 0.85;
      keys.push([t0, x + 0.3, z], [t0 + 0.38, x, z]);
      acts.push([t0 + 0.42, drop]);
    });
    const sch = scheduler(acts);
    await shoot(Math.round(FPS * 3.0), {
      each: async (t) => { const [ax, az] = aimAt(keys, t); await setAim(ax, az); await sch(t); await pe((t) => { const c = window.__km.cam; c.goal.az = Math.PI / 2 + 1.05 - t * 0.06; }, t); },
    });
    await endClip();
  }

  // ================= 3. 傾けてトントン =================
  console.log('fill (most):', JSON.stringify(await pe(() => window.__pv.fill({ drops: 40, region: { x0: -13, x1: 13 }, maxY: 5.2 }))));
  {
    // 表面に平らなメダルを何つまみか乗せておく（トントンで動くもの）
    console.log('loose:', JSON.stringify(await pe(() => window.__pv.fill({ drops: 6, region: { x0: -6, x1: 9, z0: -3, z1: 3 }, tilt: 0, n: 12, frames: 30 }))));
    await pe(() => { const k = window.__km; k.setTilt(0); k.setN(10); window.__km.game.held.ax = 12; window.__km.game.held.az = 5; });
    await cutCamera({ az: Math.PI / 2 + 0.75, el: 0.74, distK: 0.78, fit: 15.5, target: [0, 2.2, 0] });
    await beginClip('tonton');
    const sch = scheduler([
      [0.15, () => pe(() => window.__km.setBoxTilt(12, 0))],
      [1.0, () => pe(() => window.__km.game.tonton())],
      [1.75, () => pe(() => window.__km.game.tonton())],
      [2.5, () => pe(() => window.__km.game.tonton())],
    ]);
    await shoot(Math.round(FPS * 3.4), { each: async (t) => { await sch(t); } });
    await endClip();
    await pe(() => window.__km.setBoxTilt(0, 0));
    await roll(2.5);
  }

  // ================= 見えない所で満杯近くまで詰め、最後は 1 枚ずつ押し込む（壁ぎわ多め） =================
  console.log('fill (full):', JSON.stringify(await pe(() => window.__pv.fill({ drops: 80, region: {}, maxY: 6.2 }))));
  console.log('fill (wall press):', JSON.stringify(await pe(() => {
    const pv = window.__pv;
    const a = pv.fill({ drops: 40, region: { z0: 4.2, z1: 6.5, x0: -9, x1: 9 }, n: 1, press: true, cands: 30, maxY: 6.6 });
    const b = pv.fill({ drops: 40, region: { z0: -6.5, z1: -4.2, x0: -9, x1: 9 }, n: 1, press: true, cands: 30, maxY: 6.6 });
    const c = pv.fill({ drops: 60, region: {}, n: 3, press: true, cands: 40, maxY: 7.2 });
    return { a, b, c, bulge: pv.bulge() };
  })));

  // ================= 4. 押し込み（壁ぎわで指でギュッ。壁がたわむ） =================
  {
    await pe(() => { const k = window.__km; k.setTilt(90); k.setYaw(0); k.setN(1); });
    const spot = await pe(() => {
      const pv = window.__pv, g = window.__km.game;
      // 壁ぎわで、少しせまいすき間（押し込める所）を探す
      for (let tries = 0; tries < 6; tries++) {
        const b = pv.pick(60, { z0: 4.6, z1: 6.5, x0: -5, x1: 5, pressable: true });
        if (b) return b;
      }
      return pv.pick(60, { z0: 4.4, z1: 6.5, x0: -5, x1: 5 });
    });
    console.log('press spot', JSON.stringify(spot));
    await setAim(spot.ax - 1.2, spot.az - 0.6);
    await cutCamera({ az: 1.32, el: 0.36, distK: 0.4, fit: 15.5, target: [spot.ax - 0.6, 5.8, spot.az - 0.5] });
    await beginClip('press');
    const keys = [[0.1, spot.ax - 1.2, spot.az - 0.6], [0.5, spot.ax, spot.az], [3.5, spot.ax, spot.az]];
    const sch = scheduler([
      [0.55, async () => {
        await drop();
        await pe(() => { const g = window.__km.game; if (g.pressStart()) window.__km.audio.play('press', { gain: 0.8, rate: 1 }); });
      }],
      [2.1, () => pe(() => window.__km.game.pressEnd())],
    ]);
    await shoot(Math.round(FPS * 3.3), { each: async (t) => { const [x, z] = aimAt(keys, t); await setAim(x, z); await sch(t); } });
    await endClip();
    console.log('bulge', JSON.stringify(await pe(() => window.__pv.bulge())));
  }

  // ================= 5. つかみ（PV の頭）：山の上にジャラッと置く =================
  let hookBg = null;
  {
    await pe(() => { const k = window.__km; k.setTilt(0); k.setN(15); });
    const spot = await pe(() => window.__pv.pick(40, { x0: -4, x1: 4, z0: -2.5, z1: 2.5 }));
    await setAim(spot.ax + 1, spot.az + 2);
    await cutCamera({ az: 0.4, el: 0.5, distK: 0.47, fit: 15.5, target: [spot.ax, 5.6, spot.az] });
    await beginClip('hook');
    const keys = [[0.05, spot.ax + 1, spot.az + 2], [0.45, spot.ax, spot.az], [3, spot.ax, spot.az]];
    // 置いたら次のつまみは見せない（同じ所の上は高くなって、赤く「すべり落ちる」表示になるので）
    const sch = scheduler([[0.5, async () => { await drop(); await pe(() => { window.__km.game.held.visible = false; }); }]]);
    await shoot(Math.round(FPS * 2.6), {
      each: async (t) => { const [x, z] = aimAt(keys, t); await setAim(x, z); await sch(t); await pe((t) => { const c = window.__km.cam; c.goal.distK = 0.52 - t * 0.02; }, t); },
    });
    await endClip();
    // おしまいの画面の背景にする（満杯の箱）
    await cutCamera({ az: Math.PI / 2 + 0.5, el: 0.85, distK: 0.72, fit: 15.5, target: [0, 4, 0] });
    await pe(() => { window.__km.game.hand.visible = false; window.__km.game.fingerGroup.visible = false; window.__pv.caption(null); window.__pv.render(); });
    hookBg = 'data:image/jpeg;base64,' + (await page.screenshot({ type: 'jpeg', quality: 90 })).toString('base64');
  }
  if (OG) {
    await makeOg();
    await browser.close();
    return;
  }

  // ================= 6. こぼれる =================
  {
    await pe(() => { const k = window.__km; k.setTilt(0); k.setN(12); k.game.held.visible = true; k.game.hand.visible = true; k.game.fingerGroup.visible = true; });
    const spot = await pe(() => {
      const g = window.__km.game;
      // ふちより上の山のすそで、赤くなる（すべり落ちる）所
      for (let s = 0; s < 400; s++) {
        g.held.ax = -6 + Math.random() * 12;
        g.held.az = 4 + Math.random() * 2.5;
        g.held.lift = 0;
        g.updateHeld(0);
        if (g.held.unsafe && g.hoverLocalY > 6.3) return { ax: g.held.ax, az: g.held.az, y: g.hoverLocalY };
      }
      return { ax: 0, az: 6, y: 0 };
    });
    console.log('spill spot', JSON.stringify(spot));
    await setAim(spot.ax - 1.5, spot.az - 2);
    await cutCamera({ az: Math.PI / 2 + 0.9, el: 0.62, distK: 0.7, fit: 15.5, target: [spot.ax, 4.5, spot.az - 1] });
    await beginClip('spill');
    const keys = [[0.05, spot.ax - 1.5, spot.az - 2], [0.4, spot.ax, spot.az], [5, spot.ax, spot.az]];
    const sch = scheduler([[0.45, drop], [1.6, drop]]);
    let spilledAt = null;
    await shoot(Math.round(FPS * 5), {
      each: async (t) => { if (spilledAt === null) { const [x, z] = aimAt(keys, t); await setAim(x, z); await sch(t); } },
      until: async (t) => {
        const st = await pe(() => window.__km.state);
        if (spilledAt === null && st !== 'play') spilledAt = t;
        return spilledAt !== null && t - spilledAt > 1.9;
      },
      stopIf: async () => (await pe(() => window.__km.state)) === 'ending',
    });
    await endClip();
  }

  // ================= 7. 計数機へ流し込む（早回し） =================
  {
    if ((await pe(() => window.__km.state)) === 'play') {
      console.log('WARNING: こぼれなかったので、計数に進める');
      await pe(() => window.__km.beginEnding(true));
    }
    // こぼれた後の間は早送りで撮らずに進める
    for (let i = 0; i < 80 && (await pe(() => window.__km.state)) === 'spill'; i++) await advance(1 / 30);
    await beginClip('count');
    await shoot(Math.round(FPS * 9), { speed: 2.6, stopIf: async () => (await pe(() => window.__km.state)) === 'result' });
    await endClip();
  }

  // ================= 8. 結果 =================
  {
    await beginClip('result');
    await shoot(Math.round(FPS * 3.2));
    await endClip();
  }

  // ================= 9. おしまい（タイトル・URL） =================
  {
    await pe(({ bg, url }) => { const pv = window.__pv; pv.caption(null); pv.endCard(bg, url); pv.endOn = true; }, { bg: hookBg, url: URL_TEXT });
    await beginClip('end');
    await pe(() => { window.__pv.caption(null); });
    await shoot(Math.round(FPS * 4.2));
    await endClip();
  }

  await browser.close();
  console.log('done');
})();
