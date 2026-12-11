import * as THREE from 'three';
import RAPIER from '../vendor/rapier.mjs';
import { BOX, BOX_TYPES, PINCH, RANKS, TILT_MAX, PRESS, UNLOCK, isTouch, isMobile, boxCapacity } from './config.js';
import { audio } from './audio.js';
import { Game } from './game.js';
import { Ending, takeSnapshot } from './ending.js';
import { makeScoreCard } from './scorecard.js';
import { BOX_COLORS } from './models.js';
import { MEDAL_PALETTES } from './textures.js';
import { Tutorial } from './tutorial.js';
import { dailyRules, dailyStatus, recordDaily } from './daily.js';
import { analyzeBox } from './evaluate.js';
import { shareText, shareUrl, xIntentUrl } from './share.js';
import { haptics } from './haptics.js';
import { Quality, QUALITY_MODES } from './quality.js';

const $ = (id) => document.getElementById(id);
if (isTouch) document.body.classList.add('touch');

/* ダブルタップ・ピンチでページが拡大されないように（iOS Safari は user-scalable=no を無視する）。
   2 回目のタップの既定動作を止め、ボタンならクリックだけ自分で送る（＋・− の連打が効くように） */
let lastTouchEnd = 0;
document.addEventListener('touchend', (e) => {
  const now = performance.now();
  const t = e.target;
  // （.sheet の中は除く：iPhone で、続けてはじいてスクロールするときの勢いが止まらないように。拡大は CSS の touch-action で止まる）
  if (now - lastTouchEnd < 350 && t instanceof Element && !t.closest('#c, input, .sheet')) {
    e.preventDefault();
    const b = t.closest('button');
    if (b && !b.disabled) b.click();
  }
  lastTouchEnd = now;
}, { passive: false });
for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });

const ui = {
  stage: $('stage'), canvas: $('c'), hud: $('hud'), panel: $('panel'), banner: $('banner'), hint: $('hint'),
  pinches: $('pinches'), best: $('best'),
  coinTilt: $('coinTilt'), coinYaw: $('coinYaw'), boxTiltX: $('boxTiltX'), boxTiltZ: $('boxTiltZ'),
  tiltVal: $('tiltVal'), yawVal: $('yawVal'), txVal: $('txVal'), tzVal: $('tzVal'), nVal: $('nVal'),
  dropBtn: $('dropBtn'),
};

let best = Number(localStorage.getItem('km_best') || 0);
let serial = Number(localStorage.getItem('km_serial') || 0);
$('best').textContent = best.toLocaleString('ja-JP');
$('titleBest').textContent = best.toLocaleString('ja-JP');

/* ================= 遊び方の種類：フリープレイ・今日のチャレンジ ================= */
// rules：箱の種類としばり（daily.js の dailyRules と同じ形）
const FREE_RULES = { box: 'normal', maxN: PINCH.max, maxTilt: 90, tonton: true, press: true, tilt: true, snap: null, pinches: 0 };
let mode = 'free';
let rules = FREE_RULES;
let userSnap = localStorage.getItem('km_snap') !== '0';

/* ================= 起動 ================= */
let game;
let state = 'loading';
try {
  await RAPIER.init();
  game = new Game(RAPIER, ui.canvas);
} catch (e) {
  console.error(e);
  $('loading').textContent = 'このブラウザでは動きませんでした（WebGL / WebAssembly が必要です）';
  throw e;
}
state = 'title';
$('loading').textContent = '';
$('startBtn').disabled = false;
$('dailyBtn').disabled = false;
const quality = new Quality(game, isMobile);
if ('serviceWorker' in navigator && (!navigator.webdriver || location.search.includes('sw=1'))) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('オフライン対応を使えません', e));
}

/* ================= カメラ ================= */
const cam = {
  az: 0, el: 0.95, dist: 60, target: new THREE.Vector3(0, 2.5, 0),
  goal: { az: 0, el: 0.95, distK: 1, target: new THREE.Vector3(0, 2.5, 0), fit: 15.5 },
  preset: 0,
  user: false,
};
const PRESETS = [
  { name: '斜め', el: 0.95, azL: 0, azP: Math.PI / 2 },
  { name: '真上', el: 1.45, azL: 0, azP: Math.PI / 2 },
  { name: '低め', el: 0.5, azL: 0.35, azP: Math.PI / 2 + 0.35 },
];
const portrait = () => game.viewW < game.viewH * 1.05;
// 箱が画面に収まる大きさ（ふつうの箱で 15.5）
const boxFit = () => Math.max(BOX.inL / 2 + 2.5, BOX.inW / 2 + 5);
function applyPreset(i) {
  cam.preset = i;
  const p = PRESETS[i];
  cam.goal.el = p.el;
  cam.goal.az = portrait() ? p.azP : p.azL;
  cam.goal.distK = 1;
  cam.goal.fit = boxFit();
  cam.goal.target.set(0, BOX.depth * 0.38, 0);
}
function fitDistance(r) {
  const vf = THREE.MathUtils.degToRad(game.camera.fov);
  const hf = 2 * Math.atan(Math.tan(vf / 2) * game.camera.aspect);
  return r / Math.sin(Math.min(vf, hf) / 2);
}
function updateCamera(dt) {
  const k = 1 - Math.exp(-dt * 5);
  // 方位角は近い向きへ
  let da = cam.goal.az - cam.az;
  while (da > Math.PI) da -= Math.PI * 2;
  while (da < -Math.PI) da += Math.PI * 2;
  cam.az += da * k;
  cam.el += (cam.goal.el - cam.el) * k;
  const d = fitDistance(cam.goal.fit) * cam.goal.distK;
  cam.dist += (d - cam.dist) * k;
  cam.target.lerp(cam.goal.target, k);
  const c = game.camera;
  c.position.set(
    cam.target.x + Math.cos(cam.el) * Math.sin(cam.az) * cam.dist,
    cam.target.y + Math.sin(cam.el) * cam.dist,
    cam.target.z + Math.cos(cam.el) * Math.cos(cam.az) * cam.dist,
  );
  c.lookAt(cam.target);
}

let ready = false; // メインループが動きだしたら true（それまでは描き直さない）
function resize() {
  const r = ui.stage.getBoundingClientRect();
  const changed = game.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)));
  if (!cam.user && (state === 'play' || state === 'title')) applyPreset(cam.preset);
  // 大きさを変えると canvas の絵が消えるので、すぐ描き直す（次のコマまで一瞬まっ黒になるのを防ぐ）
  if (changed && ready) game.render();
}
new ResizeObserver(resize).observe(ui.stage);
resize();
applyPreset(0);
cam.az = cam.goal.az;
cam.el = cam.goal.el;
cam.dist = fitDistance(15.5);

/* ================= つまむメダルの設定 ================= */
const held = () => game.held;
function setTilt(v, user = false) {
  const before = held().tilt;
  held().tilt = THREE.MathUtils.clamp(Math.round(v), 0, rules.maxTilt);
  ui.coinTilt.value = held().tilt;
  ui.tiltVal.textContent = `${held().tilt}°`;
  document.querySelectorAll('.chips button').forEach((b) => b.classList.toggle('on', Number(b.dataset.tilt) === held().tilt));
  if (user && held().tilt !== before) tutorial.notify('tilt');
}
function setYaw(v) {
  let y = Math.round(v);
  while (y > 90) y -= 180;
  while (y < -90) y += 180;
  held().yaw = y;
  ui.coinYaw.value = y;
  ui.yawVal.textContent = `${y}°`;
}
function setN(v) {
  held().n = THREE.MathUtils.clamp(v, PINCH.min, rules.maxN);
  ui.nVal.textContent = held().n;
}
function setBoxTilt(x, z) {
  if (!rules.tilt) x = z = 0;
  x = THREE.MathUtils.clamp(x, -TILT_MAX, TILT_MAX);
  z = THREE.MathUtils.clamp(z, -TILT_MAX, TILT_MAX);
  ui.boxTiltX.value = x;
  ui.boxTiltZ.value = z;
  ui.txVal.textContent = `${x > 0 ? '+' : ''}${x}°`;
  ui.tzVal.textContent = `${z > 0 ? '+' : ''}${z}°`;
  game.setTiltTarget(x, z);
}
ui.coinTilt.addEventListener('input', () => setTilt(Number(ui.coinTilt.value), true));
ui.coinYaw.addEventListener('input', () => setYaw(Number(ui.coinYaw.value)));
ui.boxTiltX.addEventListener('input', () => setBoxTilt(Number(ui.boxTiltX.value), Number(ui.boxTiltZ.value)));
ui.boxTiltZ.addEventListener('input', () => setBoxTilt(Number(ui.boxTiltX.value), Number(ui.boxTiltZ.value)));
document.querySelectorAll('.chips button').forEach((b) => b.addEventListener('click', () => { setTilt(Number(b.dataset.tilt), true); audio.play('click', { gain: 0.3 }); }));
$('nMinus').addEventListener('click', () => { setN(held().n - 1); audio.play('click', { gain: 0.3 }); });
$('nPlus').addEventListener('click', () => { setN(held().n + 1); audio.play('click', { gain: 0.3 }); });
$('tontonBtn').addEventListener('click', () => tonton());
function tonton() {
  if (state !== 'play') return;
  if (!rules.tonton) { showHint('今日のチャレンジはトントン禁止'); return; }
  if (game.tonton()) {
    haptics.buzz([22, 140, 22]);
    tutorial.notify('tonton');
  }
}
// 置く：押したらすぐ置く。そのまま押さえていると、置いたメダルを指でギュッと押し込む（離すまで）
let lastDropAt = -1e9;
ui.dropBtn.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  holdStart('btn');
});
ui.dropBtn.addEventListener('contextmenu', (e) => e.preventDefault()); // 長押しでメニューが出ないように
ui.dropBtn.addEventListener('click', (e) => { if (e.detail === 0 && performance.now() - lastDropAt > 400) drop(); }); // キーボードの Enter
for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => holdEnd('btn'));
$('camBtn').addEventListener('click', () => { cam.user = false; applyPreset((cam.preset + 1) % PRESETS.length); audio.play('click', { gain: 0.3 }); showHint(`視点：${PRESETS[cam.preset].name}`); });

function drop() {
  if (state !== 'play') return false;
  if (rules.pinches && game.pinchCount >= rules.pinches) return false;
  if (game.release()) {
    ui.pinches.textContent = game.pinchCount;
    lastDropAt = performance.now();
    haptics.buzz(12);
    tutorial.notify('drop');
    if (rules.pinches && game.pinchCount === rules.pinches) showHint('つまみ終わり！ メダルが落ち着いたら計数します', 4000);
    else if (rules.pinches && rules.pinches - game.pinchCount === 10) showHint('のこり 10 回', 2500);
    return true;
  }
  return false;
}

/* 押し込み：置いたあと押さえ続けていると、指で押し込む */
const hold = { by: null, timer: 0 };
let pressing = false;
function holdStart(by, alreadyDropped = false) {
  if (state !== 'play' || hold.by) return;
  if (!alreadyDropped && !drop()) return;
  hold.by = by;
  clearTimeout(hold.timer);
  const begin = () => {
    if (hold.by !== by || state !== 'play') return;
    if (!rules.press) { if (pressHints < 1) { pressHints++; showHint('今日のチャレンジは押し込み禁止'); } return; }
    if (game.pressStart()) {
      haptics.buzz([0, 30, 40, 30]);
      pressing = true;
      ui.dropBtn.classList.add('pressing');
      audio.play('press', { gain: 0.8, rate: 0.95 + Math.random() * 0.1 });
    }
  };
  // マウスは長押しと分かってから置くので、すぐ押し込む
  if (alreadyDropped) begin();
  else hold.timer = setTimeout(begin, PRESS.delay * 1000);
}
function holdEnd(by) {
  if (hold.by !== by) return;
  hold.by = null;
  clearTimeout(hold.timer);
  stopPress();
}
function stopPress() {
  if (pressing) game.pressEnd();
  pressing = false;
  ui.dropBtn.classList.remove('pressing');
}

/* ================= 入力：指・マウス ================= */
const raycaster = new THREE.Raycaster();
const pointers = new Map();
let smoothHover = BOX.depth * 0.5;
function rayToBoxPlane(clientX, clientY, y0) {
  const r = ui.canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, game.camera);
  const o = raycaster.ray.origin.clone().applyMatrix4(game.boxInv);
  const d = raycaster.ray.direction.clone().transformDirection(game.boxInv);
  if (Math.abs(d.y) < 1e-4) return null;
  const t = (y0 - o.y) / d.y;
  if (t < 0) return null;
  return o.addScaledVector(d, t);
}
function aimAbsolute(e) {
  const p = rayToBoxPlane(e.clientX, e.clientY, smoothHover);
  if (!p) return;
  held().ax = p.x;
  held().az = p.z;
  game.clampAim();
}
function aimRelative(prev, cur) {
  const a = rayToBoxPlane(prev.x, prev.y, smoothHover), b = rayToBoxPlane(cur.x, cur.y, smoothHover);
  if (!a || !b) return;
  held().ax += (b.x - a.x) * 1.0;
  held().az += (b.z - a.z) * 1.0;
  game.clampAim();
}

ui.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
ui.canvas.addEventListener('pointerdown', (e) => {
  ui.canvas.setPointerCapture(e.pointerId);
  const p = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, type: e.pointerType, button: e.button, t: performance.now(), held: false };
  pointers.set(e.pointerId, p);
  if (e.pointerType === 'mouse' && e.button === 0 && state === 'play') {
    aimAbsolute(e);
    // 動かさずに押さえ続けたら、置いてそのまま押し込む
    p.timer = setTimeout(() => {
      if (pointers.get(e.pointerId) !== p || Math.hypot(p.x - p.sx, p.y - p.sy) >= 8 || state !== 'play') return;
      if (drop()) { p.held = true; holdStart('mouse', true); }
    }, PRESS.delay * 1000);
  }
});
ui.canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (e.pointerType === 'mouse') {
    if (!p) { if (state === 'play') aimAbsolute(e); return; }
    if (p.button === 2 || p.button === 1) {
      orbit(e.clientX - p.x, e.clientY - p.y);
    } else if (state === 'play') aimAbsolute(e);
    p.x = e.clientX; p.y = e.clientY;
    return;
  }
  if (!p) return;
  const prev = { x: p.x, y: p.y };
  if (pointers.size === 1) {
    if (state === 'play') aimRelative(prev, { x: e.clientX, y: e.clientY });
    else orbit(e.clientX - p.x, e.clientY - p.y);
  } else if (pointers.size === 2) {
    const ids = [...pointers.keys()];
    const o = pointers.get(ids[0] === e.pointerId ? ids[1] : ids[0]);
    const d0 = Math.hypot(prev.x - o.x, prev.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y);
    if (d0 > 10) zoom(d0 / d1);
    orbit((e.clientX - prev.x) / 2, (e.clientY - prev.y) / 2);
  }
  p.x = e.clientX; p.y = e.clientY;
});
const endPointer = (e) => {
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (!p) return;
  clearTimeout(p.timer);
  if (p.held) holdEnd('mouse');
  else if (p.type === 'mouse' && p.button === 0 && e.type === 'pointerup' && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < 8) drop();
};
ui.canvas.addEventListener('pointerup', endPointer);
ui.canvas.addEventListener('pointercancel', endPointer);
ui.canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const s = Math.sign(e.deltaY);
  if (e.ctrlKey || e.metaKey || state !== 'play') zoom(Math.exp(s * 0.08));
  else if (e.shiftKey) setTilt(held().tilt - s * 5, true);
  else setYaw(held().yaw + s * 15);
}, { passive: false });

function orbit(dx, dy) {
  cam.user = true;
  cam.goal.az -= dx * 0.008;
  cam.goal.el = THREE.MathUtils.clamp(cam.goal.el + dy * 0.006, 0.12, 1.5);
}
function zoom(f) {
  cam.user = true;
  cam.goal.distK = THREE.MathUtils.clamp(cam.goal.distK * f, 0.45, 2.2);
}

window.addEventListener('keyup', (e) => { if (e.key === ' ') holdEnd('key'); });
window.addEventListener('blur', () => { holdEnd('key'); holdEnd('btn'); holdEnd('mouse'); });
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement && e.key !== 'Escape') { /* スライダー上でも下のキーは使う */ }
  if (e.key === 'Escape') { if (state === 'play') openMenu(); else if (!$('menu').classList.contains('hidden')) closeMenu(); return; }
  if (state !== 'play') return;
  const tx = Number(ui.boxTiltX.value), tz = Number(ui.boxTiltZ.value);
  switch (e.key.toLowerCase()) {
    case ' ': e.preventDefault(); if (!e.repeat) holdStart('key'); break;
    case 'q': setYaw(held().yaw - 15); break;
    case 'e': setYaw(held().yaw + 15); break;
    case 'w': setTilt(held().tilt + 5, true); break;
    case 's': setTilt(held().tilt - 5, true); break;
    case '1': setTilt(0, true); break;
    case '2': setTilt(35, true); break;
    case '3': setTilt(65, true); break;
    case '4': setTilt(90, true); break;
    case 'z': setN(held().n - 1); break;
    case 'x': setN(held().n + 1); break;
    case 't': tonton(); break;
    case 'v': cam.user = false; applyPreset((cam.preset + 1) % PRESETS.length); break;
    case 'r': setBoxTilt(0, 0); break;
    case 'arrowleft': e.preventDefault(); setBoxTilt(tx, tz + 1.5); break;
    case 'arrowright': e.preventDefault(); setBoxTilt(tx, tz - 1.5); break;
    case 'arrowup': e.preventDefault(); setBoxTilt(tx - 1.5, tz); break;
    case 'arrowdown': e.preventDefault(); setBoxTilt(tx + 1.5, tz); break;
    default:
  }
});

/* ================= 画面の切り替え ================= */
let hintTimer = 0;
let unsafeHintAt = -1e9;
let wasUnsafe = false, dangerAt = -1e9;
let pressHintAt = -1e9, pressHints = 0;
function showHint(text, ms = 3500) {
  ui.hint.textContent = text;
  ui.hint.style.opacity = 1;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { ui.hint.style.opacity = 0; }, ms);
}
function banner(text, gold = false, ms = 1800) {
  ui.banner.textContent = text;
  ui.banner.classList.toggle('gold', gold);
  ui.banner.classList.add('show');
  if (ms) setTimeout(() => ui.banner.classList.remove('show'), ms);
}

function beginAudio() {
  audio.unlock();
  audio.play('start', { gain: 0.6 });
  audio.startBgmWhenReady = true;
  audio.load().then(() => audio.startBgm());
}
$('startBtn').addEventListener('click', () => { beginAudio(); startGame('free'); });
$('dailyBtn').addEventListener('click', () => { beginAudio(); startGame('daily'); });

/** しばりに合わせて操作パネルを変える */
function applyRulesUI() {
  const daily = mode === 'daily';
  // （「daily」だけだと、タイトルの今日のチャレンジボタンの見た目 .daily がページ全体に付いてしまう）
  document.body.classList.toggle('mode-daily', daily);
  $('hudMode').classList.toggle('hidden', !daily);
  $('hudMode').textContent = daily ? `デイリー #${rules.no}　${rules.label}` : '';
  $('best').textContent = (daily ? dailyStatus(rules.key).best : best).toLocaleString('ja-JP');
  $('pinchMax').textContent = rules.pinches ? `/${rules.pinches}` : '';
  $('tontonBtn').disabled = !rules.tonton;
  ui.boxTiltX.disabled = ui.boxTiltZ.disabled = !rules.tilt;
  ui.coinTilt.max = rules.maxTilt;
  document.querySelectorAll('.chips button').forEach((b) => { b.disabled = Number(b.dataset.tilt) > rules.maxTilt; });
  ui.dropBtn.querySelector('small').textContent = rules.press ? '長押しで押し込む' : '押し込み禁止';
  game.snap = rules.snap ?? userSnap;
}

let aimPrev = null;
let limitT = 0;
function startGame(m = mode, custom = null) {
  mode = m;
  rules = custom || (m === 'daily' ? dailyRules() : FREE_RULES);
  game.reset();
  game.setBoxType(rules.box);
  applyRulesUI();
  setTilt(Math.min(90, rules.maxTilt));
  setYaw(0);
  setN(Math.min(PINCH.def, rules.maxN));
  setBoxTilt(0, 0);
  game.held.ax = -BOX.inL / 2 + 2;
  aimPrev = null;
  limitT = 0;
  ui.pinches.textContent = 0;
  $('title').classList.add('hidden');
  $('result').classList.add('hidden');
  ui.hud.classList.remove('hidden');
  ui.panel.classList.remove('hidden');
  state = 'play';
  playStart = performance.now();
  pausedMs = 0;
  cam.user = false;
  requestAnimationFrame(() => { resize(); applyPreset(0); });
  audio.duckBgm(1);
  if (mode === 'free' && !localStorage.getItem('km_tut')) {
    tutorial.start();
  } else if (mode === 'daily') {
    banner(`デイリー #${rules.no}`, true, 1600);
    showHint(`今日の箱：${rules.label}`, 5000);
  } else {
    showHint(isTouch ? '画面をなぞって位置を決めて「置く」。スライダーで角度を調整' : 'マウスで位置・クリックで置く・ホイールで向き・Shift+ホイールで角度', 6000);
  }
}

/** タイトルへ戻る */
function toTitle() {
  ending = null;
  tutorial.end();
  game.reset();
  game.setBoxType('normal');
  game.counter.draw(0);
  $('result').classList.add('hidden');
  ui.hud.classList.add('hidden');
  ui.panel.classList.add('hidden');
  $('title').classList.remove('hidden');
  state = 'title';
  cam.user = false;
  requestAnimationFrame(() => { resize(); applyPreset(0); });
  renderDailyButton();
  audio.duckBgm(1);
}

/** タイトルの「今日のチャレンジ」ボタン */
function renderDailyButton() {
  const r = dailyRules();
  const st = dailyStatus(r.key);
  $('dailyNo').textContent = `#${r.no}`;
  $('dailyLabel').textContent = r.label;
  $('dailyInfo').textContent = st.playedToday
    ? `今日のベスト ${st.best.toLocaleString('ja-JP')} 枚・${st.streak} 日連続`
    : st.streak > 0 ? `${st.streak} 日連続中！ 今日も遊んで記録をのばそう` : '毎日 0 時に新しい箱としばり';
}
renderDailyButton();

/* ================= 操作ガイド（はじめての 1 箱目） ================= */
const tutorial = new Tutorial({ el: $('coach'), isTouch, onEnd: (done) => { if (done) showHint('こぼれるまで、どんどん詰めよう！', 3000); } });
$('tutAgainBtn').addEventListener('click', () => {
  localStorage.removeItem('km_tut');
  $('help').classList.add('hidden');
  if (state === 'paused') { $('menu').classList.add('hidden'); closeMenu(); }
  if (state === 'play' && mode === 'free') tutorial.start();
  else if (state === 'title') { beginAudio(); startGame('free'); }
  else showHint('次のフリープレイで操作ガイドが出ます');
});
$('helpBtn').addEventListener('click', () => { audio.unlock(); $('help').classList.remove('hidden'); });
$('toTitleBtn').addEventListener('click', () => { audio.play('click', { gain: 0.3 }); toTitle(); });
$('menuHelpBtn').addEventListener('click', () => { $('menu').classList.add('hidden'); $('help').classList.remove('hidden'); });
document.querySelectorAll('.closeHelp').forEach((b) => b.addEventListener('click', () => {
  $('help').classList.add('hidden');
  if (state === 'paused') $('menu').classList.remove('hidden');
}));

function openMenu() {
  if (state !== 'play') return;
  state = 'paused';
  pauseAt = performance.now();
  $('menu').classList.remove('hidden');
  renderMenu();
}
function closeMenu() {
  $('menu').classList.add('hidden');
  if (state === 'paused') { state = 'play'; pausedMs += performance.now() - pauseAt; }
}
$('menuBtn').addEventListener('click', () => { audio.play('click', { gain: 0.3 }); openMenu(); });
$('resumeBtn').addEventListener('click', closeMenu);
$('restartBtn').addEventListener('click', () => { $('menu').classList.add('hidden'); startGame(mode); });
$('countNowBtn').addEventListener('click', () => { closeMenu(); beginEnding(true); });
/* ---- きせかえ：自己ベストで使える箱の色・メダル ---- */
function unlockNeed(kind, key) {
  const need = UNLOCK[kind][key] ?? 0;
  if (typeof need === 'number') return best >= need ? null : `自己ベスト ${need.toLocaleString('ja-JP')} 枚で使えるようになります`;
  return dailyStatus().maxStreak >= need.streak ? null : `今日のチャレンジを ${need.streak} 日続けて遊ぶと使えるようになります`;
}
function unlockedSet() {
  const out = new Set();
  for (const k of Object.keys(UNLOCK.box)) if (!unlockNeed('box', k)) out.add(`box:${k}`);
  for (const k of Object.keys(UNLOCK.medal)) if (!unlockNeed('medal', k)) out.add(`medal:${k}`);
  return out;
}
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
function swatch(parent, { on, locked, bg, title, pick, kind, key }) {
  const b = document.createElement('button');
  b.style.background = bg;
  b.title = title;
  b.setAttribute('aria-label', `${title}${locked ? '（未解放）' : ''}`);
  b.classList.toggle('on', on);
  b.classList.toggle('locked', !!locked);
  b.addEventListener('click', () => {
    if (locked) { $('lockMsg').textContent = `${title}：${locked}`; audio.play('click', { gain: 0.2, rate: 0.7 }); return; }
    $('lockMsg').textContent = '';
    pick();
    game.render(); // メニューを開いている間は描かないので、選んだ色をすぐ見せるためにここで 1 回描く
    audio.play('click', { gain: 0.3 });
    renderMenu();
  });
  b.dataset.kind = kind;
  b.dataset.key = key;
  parent.appendChild(b);
}
function renderMenu() {
  $('sfxToggle').classList.toggle('on', audio.sfxOn);
  $('bgmToggle').classList.toggle('on', audio.bgmOn);
  $('snapToggle').classList.toggle('on', game.snap);
  $('snapToggle').disabled = rules.snap === false;
  $('vibRow').classList.toggle('hidden', !haptics.ok);
  $('vibToggle').classList.toggle('on', haptics.on);
  $('qualityBtn').textContent = QUALITY_MODES[quality.mode];
  const sw = $('boxColors');
  sw.innerHTML = '';
  for (const [k, v] of Object.entries(BOX_COLORS)) {
    swatch(sw, { kind: 'box', key: k, on: game.boxColor === k, locked: unlockNeed('box', k), bg: v.swatch || hex(v.color), title: `${v.label}の箱`, pick: () => game.setBoxColor(k) });
  }
  const mw = $('medalColors');
  mw.innerHTML = '';
  mw.classList.add('medals');
  for (const [k, v] of Object.entries(MEDAL_PALETTES)) {
    const c = v.base.map((x) => Math.round(x * 255)).join(',');
    const d = v.dirt.map((x) => Math.round(x * 255)).join(',');
    swatch(mw, { kind: 'medal', key: k, on: game.medal === k, locked: unlockNeed('medal', k), bg: `radial-gradient(circle at 35% 30%, rgb(${c}), rgb(${d}) 85%)`, title: `${v.label}メダル`, pick: () => game.setMedal(k) });
  }
}
$('vibToggle').addEventListener('click', () => { haptics.set(!haptics.on); haptics.buzz(30); renderMenu(); });
$('qualityBtn').addEventListener('click', () => {
  const keys = Object.keys(QUALITY_MODES);
  quality.setMode(keys[(keys.indexOf(quality.mode) + 1) % keys.length]);
  game.render(); // 解像度を変えると絵が消える。メニューの間は描かないので、ここで描き直す
  renderMenu();
});
$('sfxToggle').addEventListener('click', () => { audio.setSfx(!audio.sfxOn); renderMenu(); });
$('bgmToggle').addEventListener('click', () => { audio.setBgm(!audio.bgmOn); renderMenu(); });
$('snapToggle').addEventListener('click', () => {
  if (rules.snap === false) return;
  userSnap = game.snap = !game.snap;
  localStorage.setItem('km_snap', game.snap ? '1' : '0');
  renderMenu();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') openMenu(); });

/* ================= 終了：こぼれた → 計数 ================= */
let spillT = 0;
let playStart = performance.now();
let pausedMs = 0;
let pauseAt = 0;
let ending = null;
let snapshot = null;
let playSeconds = 0;
let packStats = null;
function startSpill(coin) {
  state = 'spill';
  spillT = 0;
  game.held.visible = false;
  game.slowmo = 0.35;
  tutorial.end();
  haptics.buzz([80, 50, 160]);
  audio.play('spill', { gain: 0.8 });
  audio.play('oops', { gain: 0.55, delay: 0.15 });
  audio.duckBgm(0.4);
  banner('こぼれた！', false, 2200);
  const t = coin.body.translation();
  cam.goal.target.set(t.x * 0.6, Math.max(1, t.y * 0.5 + 1), t.z * 0.6);
  cam.goal.distK = 0.8;
}
function beginEnding(voluntary = false) {
  state = 'ending';
  tutorial.end();
  game.held.visible = false;
  game.hand.visible = false;
  game.fingerGroup.visible = false;
  playSeconds = (performance.now() - playStart - pausedMs) / 1000;
  game.freezeAllVisual();
  packStats = analyzeBox(game);
  snapshot = takeSnapshot(game);
  if (voluntary === 'limit') banner('つまみ終わり！', true, 1600);
  else if (voluntary) banner('計数します', true, 1600);
  else setTimeout(() => banner('計数機へ！', true, 1500), 100);
  ending = new Ending(game, onCounted);
  ending.start();
  ui.panel.classList.add('hidden');
  requestAnimationFrame(resize);
  // 計数機と箱が両方見える位置へ
  cam.user = false;
  cam.goal.target.set(game.counter.mouth.x - 12, 17, game.counter.mouth.z);
  cam.goal.az = 0.12;
  cam.goal.el = 0.26;
  cam.goal.fit = portrait() ? 34 : 27;
  cam.goal.distK = 1;
  audio.duckBgm(0.3);
}
async function onCounted(n) {
  const daily = mode === 'daily' ? rules : null;
  // 称号：箱の大きさがちがうときは、ふつうの箱に直した枚数でくらべる
  const nRank = n * (boxCapacity(BOX_TYPES.normal) / boxCapacity(BOX));
  const rank = [...RANKS].reverse().find((r) => nRank >= r.min) || RANKS[0];
  const before = unlockedSet();
  let isBest, shownBest, streak = 0;
  if (daily) {
    const d = recordDaily(daily.key, n);
    isBest = d.isBest;
    shownBest = d.best;
    streak = d.streak;
    renderDailyButton();
  } else {
    isBest = n > best;
    if (isBest) {
      best = n;
      localStorage.setItem('km_best', best);
    }
    shownBest = best;
  }
  const newly = [...unlockedSet()].filter((k) => !before.has(k));
  serial++;
  localStorage.setItem('km_serial', serial);
  $('best').textContent = best.toLocaleString('ja-JP');
  $('titleBest').textContent = best.toLocaleString('ja-JP');
  // カメラを計数機の表示へ
  cam.goal.target.set(game.counter.mouth.x, 12, game.counter.mouth.z + 6);
  cam.goal.fit = 16;
  cam.goal.el = 0.25;
  audio.play('fanfare', { gain: 0.8 });
  if (isBest) { haptics.buzz([30, 60, 30, 60, 90]); game.hall.fever(performance.now() / 1000, 6); }
  const modeLabel = daily ? `デイリー #${daily.no}　${daily.label}` : '';
  const card = await makeScoreCard({ count: n, snapshot, rank, pinches: game.pinchCount, seconds: playSeconds, best: shownBest, isBest, serial, stats: packStats, modeLabel, bestLabel: daily ? '今日のベスト' : '自己ベスト' });
  lastShare = { n, rank, daily, stats: packStats };
  const url = card.toDataURL('image/png');
  $('scoreImg').src = url;
  $('scoreImg').dataset.count = n;
  lastCard = card;
  // 数字をカウントアップ
  $('resultRank').textContent = `${rank.title}  ${'★'.repeat(rank.star)}`;
  $('resultNew').textContent = daily ? (isBest ? `今日のベスト更新！（${streak} 日連続）` : `${streak} 日連続プレイ中`) : '自己ベスト更新！';
  $('resultNew').classList.toggle('hidden', !isBest && !daily);
  $('resultMode').classList.toggle('hidden', !daily);
  $('resultMode').textContent = modeLabel;
  renderEval(packStats);
  const names = newly.map((k) => {
    const [kind, key] = k.split(':');
    return kind === 'box' ? `${BOX_COLORS[key].label}の箱` : `${MEDAL_PALETTES[key].label}メダル`;
  });
  $('resultUnlock').classList.toggle('hidden', !names.length);
  $('resultUnlock').textContent = names.length ? `NEW！ ${names.join('・')}が使えるようになりました（メニューで変えられます）` : '';
  if (names.length) audio.play('unlock', { gain: 0.7, delay: 1.2 });
  $('result').classList.remove('hidden');
  ui.hud.classList.add('hidden');
  const t0 = performance.now();
  const dur = Math.min(1600, 400 + n);
  const tick = () => {
    const u = Math.min(1, (performance.now() - t0) / dur);
    $('resultCount').textContent = Math.round(n * (1 - Math.pow(1 - u, 3))).toLocaleString('ja-JP');
    if (u < 1) requestAnimationFrame(tick);
  };
  tick();
  state = 'result';
}
/** 結果の「詰め方」：立て・木の葉・平置きの割合と、ひとこと */
function renderEval(st) {
  const box = $('resultEval');
  box.classList.toggle('hidden', !st || !st.n);
  if (!st || !st.n) return;
  const bar = box.querySelector('.eval-bar');
  for (const [k, v] of [['up', st.upPct], ['leaf', st.leafPct], ['flat', st.flatPct]]) {
    const el = bar.querySelector(`.${k}`);
    el.style.width = '0';
    requestAnimationFrame(() => requestAnimationFrame(() => { el.style.width = `${v}%`; }));
  }
  const lg = box.querySelector('.eval-legend');
  lg.querySelector('.up').textContent = `立て ${st.upPct}%`;
  lg.querySelector('.leaf').textContent = `木の葉 ${st.leafPct}%`;
  lg.querySelector('.flat').textContent = `平置き ${st.flatPct}%`;
  lg.querySelector('.above').textContent = `ふちより上 ${st.above.toLocaleString('ja-JP')} 枚`;
  box.querySelector('.eval-comment').textContent = st.comment;
}

let lastCard = null;
let lastShare = null;
$('postBtn').addEventListener('click', () => {
  if (!lastShare) return;
  audio.play('click', { gain: 0.3 });
  window.open(xIntentUrl(shareText(lastShare)), '_blank', 'noopener');
});
$('shareBtn').addEventListener('click', async () => {
  if (!lastCard) return;
  const n = $('scoreImg').dataset.count;
  const blob = await new Promise((r) => lastCard.toBlob(r, 'image/png'));
  const file = new File([blob], `kachimori-${n}.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'カチモリ', text: `${shareText(lastShare)}\n${shareUrl()}` });
      return;
    } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});
$('againBtn').addEventListener('click', () => { audio.play('start', { gain: 0.5 }); ending = null; startGame(mode); });

/* ================= 手ごたえ：壁がミシッ・こぼれそう ================= */
game.onCreak = (k) => {
  audio.play('creak', { gain: 0.22 + 0.5 * k, rate: 0.85 + Math.random() * 0.3 });
  if (k > 0.6) haptics.buzz(10);
};
let warnHints = 0;
game.onWarn = () => {
  if (state !== 'play') return;
  audio.play('slide', { gain: 0.75, rate: 0.95 + Math.random() * 0.1 });
  audio.play('creak', { gain: 0.45, rate: 0.75 });
  haptics.buzz([30, 40, 30]);
  if (warnHints < 2) { warnHints++; showHint('崩れそう！ 山のすそからメダルがすべり出しています', 2500); }
};

/* ================= メインループ ================= */
let last = performance.now();
let fpsAcc = 0, fpsN = 0;
const helpEl = document.getElementById('help'), menuEl = document.getElementById('menu');
function frame(now) {
  const rawDt = Math.min(0.1, (now - last) / 1000);
  const dt = Math.min(0.05, rawDt);
  last = now;
  // 遊び方・メニューを開いている間は、後ろの 3D は描かない（最後の絵がそのまま見える）。
  // 描き続けるとスマホでは画面の処理が手いっぱいになり、遊び方のスクロールがひっかかる
  if (!helpEl.classList.contains('hidden') || !menuEl.classList.contains('hidden')) {
    requestAnimationFrame(frame);
    return;
  }
  if (state === 'title') {
    cam.goal.az += dt * 0.08;
  } else if (state === 'play') {
    game.stepPhysics(dt);
    const sp = game.updateCoins(dt, true);
    game.updateHeld(dt);
    // 操作ガイド：狙いを動かした距離
    if (aimPrev) tutorial.notify('aim', Math.hypot(game.held.ax - aimPrev.x, game.held.az - aimPrev.z));
    aimPrev = { x: game.held.ax, z: game.held.az };
    tutorial.update(dt);
    // つまむ回数を使い切った：メダルが落ち着いたら計数
    if (rules.pinches && game.pinchCount >= rules.pinches && !sp) {
      limitT += dt;
      if ((limitT > 1.2 && game.dyn.length === 0 && !pressing) || limitT > 4) { beginEnding('limit'); }
    }
    smoothHover += (game.hoverLocalY - smoothHover) * Math.min(1, dt * 4);
    if (sp) startSpill(sp);
    // （disabled にすると、押さえている指を離したことが分からなくなるので見た目だけ）
    ui.dropBtn.classList.toggle('wait', game.held.lift > 2.5 && !pressing);
    if (pressing && !game.press) stopPress();
    // 少ない枚数で、少しせまいすき間を狙っているとき（何度も出るとうるさいので 3 回まで）
    if (state === 'play' && !tutorial.active && rules.press && game.held.pressable && game.held.n <= 5 && !pressing && pressHints < 3 && performance.now() - pressHintAt > 25000) {
      pressHintAt = performance.now();
      pressHints++;
      showHint(isTouch ? 'すき間が少しせまい所は「置く」を長押しすると、指でギュッと押し込めます' : 'すき間が少しせまい所は、クリックかスペースを長押しすると、指でギュッと押し込めます', 4500);
    }
    // こぼれそう（置く前）：危ない所を狙った瞬間に、小さく鳴らして震わせる
    // （置いてからすべり出しても、こぼれるまで 0.2 秒ほどしかなく間に合わないので、狙った時点で知らせる）
    const unsafeNow = state === 'play' && game.held.unsafe && !pressing;
    if (unsafeNow && !wasUnsafe && performance.now() - dangerAt > 900) {
      dangerAt = performance.now();
      audio.play('danger', { gain: 0.6 });
      haptics.buzz(15);
    }
    wasUnsafe = unsafeNow;
    // ふちより上で、山のすそからはみ出す所を狙っているとき（つまんだメダルが赤くなる）
    if (state === 'play' && !tutorial.active && game.held.unsafe && performance.now() - unsafeHintAt > 20000) {
      unsafeHintAt = performance.now();
      showHint('赤いメダルは山からはみ出して、すべり落ちます。もっと内側へ', 4000);
    }
  } else if (state === 'spill') {
    spillT += dt;
    if (spillT > 1.3) game.slowmo = 1;
    game.stepPhysics(dt);
    game.updateCoins(dt, false);
    if (spillT > 2.6) beginEnding(false);
  } else if (state === 'ending' || state === 'result') {
    if (ending) ending.update(rawDt);
    // こぼれたメダルはテーブルの上で止まるまで動かす
    if (game.dyn.length) { game.stepPhysics(dt); game.updateCoins(dt, false); }
  }
  // 遊んでいる時以外（メニュー・こぼれた後）は押し込みをやめる
  if (state !== 'play' && (pressing || game.press)) { stopPress(); game.pressEnd(); hold.by = null; }
  if (state === 'play' || state === 'spill' || state === 'paused') game.syncBoxVisual(state === 'paused' ? 0 : dt);
  if (state === 'paused') game.updateHeld(0);
  updateCamera(dt);
  // 影を描く範囲を、計数中は計数機の方へ
  const sunT = state === 'ending' || state === 'result' ? new THREE.Vector3(20, 0, 0) : new THREE.Vector3(0, 0, 0);
  game.sun.target.position.lerp(sunT, Math.min(1, dt * 2));
  game.sun.position.set(game.sun.target.position.x - 14, 46, 22);
  quality.sample(rawDt, state === 'play' || state === 'title'); // 解像度を変えるので描く前に
  game.render();
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 1) { window.__fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
  requestAnimationFrame(frame);
}
ready = true;
requestAnimationFrame(frame);

// デバッグ・テスト用
window.__km = { game, get state() { return state; }, get ending() { return ending; }, get rules() { return rules; }, get mode() { return mode; }, get lastShare() { return lastShare; }, drop, setTilt, setYaw, setN, setBoxTilt, beginEnding, startGame, toTitle, tonton, cam, audio, tutorial, quality, haptics };
