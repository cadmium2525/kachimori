import * as THREE from 'three';
import RAPIER from '../vendor/rapier.mjs';
import { BOX, PINCH, RANKS, TILT_MAX, PRESS, isTouch } from './config.js';
import { audio } from './audio.js';
import { Game } from './game.js';
import { Ending, takeSnapshot } from './ending.js';
import { makeScoreCard } from './scorecard.js';
import { BOX_COLORS } from './models.js';

const $ = (id) => document.getElementById(id);
if (isTouch) document.body.classList.add('touch');

/* ダブルタップ・ピンチでページが拡大されないように（iOS Safari は user-scalable=no を無視する）。
   2 回目のタップの既定動作を止め、ボタンならクリックだけ自分で送る（＋・− の連打が効くように） */
let lastTouchEnd = 0;
document.addEventListener('touchend', (e) => {
  const now = performance.now();
  const t = e.target;
  if (now - lastTouchEnd < 350 && t instanceof Element && !t.closest('#c, input')) {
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
function applyPreset(i) {
  cam.preset = i;
  const p = PRESETS[i];
  cam.goal.el = p.el;
  cam.goal.az = portrait() ? p.azP : p.azL;
  cam.goal.distK = 1;
  cam.goal.fit = 15.5;
  cam.goal.target.set(0, 2.5, 0);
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

function resize() {
  const r = ui.stage.getBoundingClientRect();
  game.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)));
  if (!cam.user && (state === 'play' || state === 'title')) applyPreset(cam.preset);
}
new ResizeObserver(resize).observe(ui.stage);
resize();
applyPreset(0);
cam.az = cam.goal.az;
cam.el = cam.goal.el;
cam.dist = fitDistance(15.5);

/* ================= つまむメダルの設定 ================= */
const held = () => game.held;
function setTilt(v) {
  held().tilt = THREE.MathUtils.clamp(Math.round(v), 0, 90);
  ui.coinTilt.value = held().tilt;
  ui.tiltVal.textContent = `${held().tilt}°`;
  document.querySelectorAll('.chips button').forEach((b) => b.classList.toggle('on', Number(b.dataset.tilt) === held().tilt));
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
  held().n = THREE.MathUtils.clamp(v, PINCH.min, PINCH.max);
  ui.nVal.textContent = held().n;
}
function setBoxTilt(x, z) {
  x = THREE.MathUtils.clamp(x, -TILT_MAX, TILT_MAX);
  z = THREE.MathUtils.clamp(z, -TILT_MAX, TILT_MAX);
  ui.boxTiltX.value = x;
  ui.boxTiltZ.value = z;
  ui.txVal.textContent = `${x > 0 ? '+' : ''}${x}°`;
  ui.tzVal.textContent = `${z > 0 ? '+' : ''}${z}°`;
  game.setTiltTarget(x, z);
}
ui.coinTilt.addEventListener('input', () => setTilt(Number(ui.coinTilt.value)));
ui.coinYaw.addEventListener('input', () => setYaw(Number(ui.coinYaw.value)));
ui.boxTiltX.addEventListener('input', () => setBoxTilt(Number(ui.boxTiltX.value), Number(ui.boxTiltZ.value)));
ui.boxTiltZ.addEventListener('input', () => setBoxTilt(Number(ui.boxTiltX.value), Number(ui.boxTiltZ.value)));
document.querySelectorAll('.chips button').forEach((b) => b.addEventListener('click', () => { setTilt(Number(b.dataset.tilt)); audio.play('click', { gain: 0.3 }); }));
$('nMinus').addEventListener('click', () => { setN(held().n - 1); audio.play('click', { gain: 0.3 }); });
$('nPlus').addEventListener('click', () => { setN(held().n + 1); audio.play('click', { gain: 0.3 }); });
$('tontonBtn').addEventListener('click', () => { if (state === 'play') game.tonton(); });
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
  if (game.release()) {
    ui.pinches.textContent = game.pinchCount;
    lastDropAt = performance.now();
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
    if (game.pressStart()) {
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
  else if (e.shiftKey) setTilt(held().tilt - s * 5);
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
    case 'w': setTilt(held().tilt + 5); break;
    case 's': setTilt(held().tilt - 5); break;
    case '1': setTilt(0); break;
    case '2': setTilt(35); break;
    case '3': setTilt(65); break;
    case '4': setTilt(90); break;
    case 'z': setN(held().n - 1); break;
    case 'x': setN(held().n + 1); break;
    case 't': game.tonton(); break;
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

$('startBtn').addEventListener('click', async () => {
  audio.unlock();
  audio.play('start', { gain: 0.6 });
  audio.startBgmWhenReady = true;
  audio.load().then(() => audio.startBgm());
  startGame();
});
function startGame() {
  game.reset();
  setTilt(90);
  setYaw(0);
  setN(PINCH.def);
  setBoxTilt(0, 0);
  game.held.ax = -BOX.inL / 2 + 2;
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
  showHint(isTouch ? '画面をなぞって位置を決めて「置く」。スライダーで角度を調整' : 'マウスで位置・クリックで置く・ホイールで向き・Shift+ホイールで角度', 6000);
}
$('helpBtn').addEventListener('click', () => { audio.unlock(); $('help').classList.remove('hidden'); });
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
$('restartBtn').addEventListener('click', () => { $('menu').classList.add('hidden'); startGame(); });
$('countNowBtn').addEventListener('click', () => { closeMenu(); beginEnding(true); });
function renderMenu() {
  $('sfxToggle').classList.toggle('on', audio.sfxOn);
  $('bgmToggle').classList.toggle('on', audio.bgmOn);
  $('snapToggle').classList.toggle('on', game.snap);
  const sw = $('boxColors');
  sw.innerHTML = '';
  for (const [k, v] of Object.entries(BOX_COLORS)) {
    const b = document.createElement('button');
    b.style.background = `#${v.color.toString(16).padStart(6, '0')}`;
    b.title = v.label;
    b.classList.toggle('on', game.boxColor === k);
    b.addEventListener('click', () => { game.setBoxColor(k); renderMenu(); });
    sw.appendChild(b);
  }
}
$('sfxToggle').addEventListener('click', () => { audio.setSfx(!audio.sfxOn); renderMenu(); });
$('bgmToggle').addEventListener('click', () => { audio.setBgm(!audio.bgmOn); renderMenu(); });
$('snapToggle').addEventListener('click', () => { game.snap = !game.snap; localStorage.setItem('km_snap', game.snap ? '1' : '0'); renderMenu(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') openMenu(); });

/* ================= 終了：こぼれた → 計数 ================= */
let spillT = 0;
let playStart = performance.now();
let pausedMs = 0;
let pauseAt = 0;
let ending = null;
let snapshot = null;
let playSeconds = 0;
function startSpill(coin) {
  state = 'spill';
  spillT = 0;
  game.held.visible = false;
  game.slowmo = 0.35;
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
  game.held.visible = false;
  game.hand.visible = false;
  game.fingerGroup.visible = false;
  playSeconds = (performance.now() - playStart - pausedMs) / 1000;
  game.freezeAllVisual();
  snapshot = takeSnapshot(game);
  if (voluntary) banner('計数します', true, 1600);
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
  const rank = [...RANKS].reverse().find((r) => n >= r.min) || RANKS[0];
  const isBest = n > best;
  if (isBest) {
    best = n;
    localStorage.setItem('km_best', best);
  }
  serial++;
  localStorage.setItem('km_serial', serial);
  $('best').textContent = best.toLocaleString('ja-JP');
  $('titleBest').textContent = best.toLocaleString('ja-JP');
  // カメラを計数機の表示へ
  cam.goal.target.set(game.counter.mouth.x, 12, game.counter.mouth.z + 6);
  cam.goal.fit = 16;
  cam.goal.el = 0.25;
  audio.play('fanfare', { gain: 0.8 });
  const card = await makeScoreCard({ count: n, snapshot, rank, pinches: game.pinchCount, seconds: playSeconds, best, isBest, serial });
  const url = card.toDataURL('image/png');
  $('scoreImg').src = url;
  $('scoreImg').dataset.count = n;
  lastCard = card;
  // 数字をカウントアップ
  $('resultRank').textContent = `${rank.title}  ${'★'.repeat(rank.star)}`;
  $('resultNew').classList.toggle('hidden', !isBest);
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
let lastCard = null;
$('shareBtn').addEventListener('click', async () => {
  if (!lastCard) return;
  const n = $('scoreImg').dataset.count;
  const blob = await new Promise((r) => lastCard.toBlob(r, 'image/png'));
  const file = new File([blob], `kachimori-${n}.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'カチモリ', text: `ドル箱にメダルを ${Number(n).toLocaleString('ja-JP')} 枚詰めた！ #カチモリ` });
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
$('againBtn').addEventListener('click', () => { audio.play('start', { gain: 0.5 }); ending = null; startGame(); });

/* ================= メインループ ================= */
let last = performance.now();
let fpsAcc = 0, fpsN = 0;
function frame(now) {
  const rawDt = Math.min(0.1, (now - last) / 1000);
  const dt = Math.min(0.05, rawDt);
  last = now;
  if (state === 'title') {
    cam.goal.az += dt * 0.08;
  } else if (state === 'play') {
    game.stepPhysics(dt);
    const sp = game.updateCoins(dt, true);
    game.updateHeld(dt);
    smoothHover += (game.hoverLocalY - smoothHover) * Math.min(1, dt * 4);
    if (sp) startSpill(sp);
    // （disabled にすると、押さえている指を離したことが分からなくなるので見た目だけ）
    ui.dropBtn.classList.toggle('wait', game.held.lift > 2.5 && !pressing);
    if (pressing && !game.press) stopPress();
    // 少ない枚数で、少しせまいすき間を狙っているとき（何度も出るとうるさいので 3 回まで）
    if (game.held.pressable && game.held.n <= 5 && !pressing && pressHints < 3 && performance.now() - pressHintAt > 25000) {
      pressHintAt = performance.now();
      pressHints++;
      showHint(isTouch ? 'すき間が少しせまい所は「置く」を長押しすると、指でギュッと押し込めます' : 'すき間が少しせまい所は、クリックかスペースを長押しすると、指でギュッと押し込めます', 4500);
    }
    // ふちより上で、山のすそからはみ出す所を狙っているとき（つまんだメダルが赤くなる）
    if (game.held.unsafe && performance.now() - unsafeHintAt > 20000) {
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
  game.render();
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 1) { window.__fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// デバッグ・テスト用
window.__km = { game, get state() { return state; }, get ending() { return ending; }, drop, setTilt, setYaw, setN, setBoxTilt, beginEnding, startGame, cam, audio };
