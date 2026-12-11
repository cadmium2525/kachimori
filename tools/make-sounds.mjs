#!/usr/bin/env node
/*
 * カチモリ：効果音と BGM を作るスクリプト。
 *
 * 音はすべて cadmium2525/mp4mp3 の作曲アプリ「かなでる」（daw/）のエンジンで作る。
 * このスクリプトは「かなでる」の JSON 形式（daw/FORMAT.md）で効果音・曲を書き出し、
 * かなでる付属のコマンド（daw/tools/render.mjs・compose.mjs）で音にして、
 * ffmpeg でゲーム用の形式（短い音は WAV、長い音は MP3）に変換する。
 *
 *   git clone https://github.com/cadmium2525/mp4mp3 ../mp4mp3
 *   MP4MP3_DIR=../mp4mp3 node tools/make-sounds.mjs
 *
 * 出力：tools/sound/*.json（かなでるの JSON。アプリに貼り付ければその場で試聴・調整できる）
 *       assets/audio/*.wav|mp3（ゲームが読む音）
 */
import { mkdirSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DAW = resolve(process.env.MP4MP3_DIR || resolve(ROOT, '../mp4mp3'), 'daw');
if (!existsSync(resolve(DAW, 'tools/render.mjs'))) {
  console.error(`かなでる（mp4mp3/daw）が見つかりません: ${DAW}\nMP4MP3_DIR=mp4mp3 のフォルダ を指定してください。`);
  process.exit(1);
}
const SPEC = resolve(ROOT, 'tools/sound');
const OUT = resolve(ROOT, 'assets/audio');
mkdirSync(SPEC, { recursive: true });
mkdirSync(OUT, { recursive: true });

// 再現できる乱数
let seed = 20261208;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const between = (a, b) => a + (b - a) * rnd();

/* ---------- メダルの物理的な鳴り ----------
 * 直径 25mm・厚さ 1.6mm の金属円板を自由に鳴らしたときの固有振動（円板のモード比）を重ねる。
 * 単体で落ちたときは長く「チリーン」、山の中に落ちたときは周りに押さえられて「チャッ」と短い。
 */
const DISC = [1, 1.73, 2.33, 3.91, 4.11, 5.2];
function coinHit({ at = 0, f = 4000, decay = 0.25, gain = 0, pan = 0, bright = 1 }) {
  return [
    { at, src: 'modal', freq: f, modes: DISC.map((r, k) => [r, decay / (1 + k * 0.7), (k === 0 ? 1 : 0.55 / (k * 0.8)) * (k > 2 ? bright : 1)]), amp: { a: 0.0003, h: decay * 0.2, d: decay }, gain, pan },
    // 当たった瞬間の「カチッ」
    { at, src: 'noise', filter: { type: 'hp', freq: 3500 }, filter2: { type: 'lp', freq: 14000 }, amp: { a: 0.0002, d: 0.004 + decay * 0.01 }, gain: gain - 6, pan },
  ];
}
// プラスチックの箱に当たる「コトッ」
function plasticHit({ at = 0, f = 900, gain = 0, pan = 0 }) {
  return [
    { at, src: 'modal', freq: f, modes: [[1, 0.035, 1], [2.3, 0.02, 0.6], [3.9, 0.012, 0.4], [5.7, 0.008, 0.2]], amp: { a: 0.0003, h: 0.02, d: 0.05 }, gain, pan },
    { at, src: 'noise', filter: { type: 'bp', freq: 2400, q: 1.2 }, amp: { a: 0.0002, d: 0.01 }, gain: gain - 4, pan },
    { at, src: 'sine', freq: [[0, 260], [0.03, 150, 'exp']], amp: { a: 0.0005, d: 0.04 }, gain: gain - 8, pan },
  ];
}
// ジャラジャラ：たくさんのメダルが触れ合う
function jangle({ len, count, curve = (u) => 1, damp = 0.06, free = 0.25, freeRate = 0.15, spread = 1.4, base = 0 }) {
  const layers = [];
  for (let i = 0; i < count; i++) {
    const u = Math.pow(rnd(), 1);
    const t = u * len;
    const g = base - 4 - rnd() * 14 + 10 * Math.log10(Math.max(0.05, curve(t / len)));
    const isFree = rnd() < freeRate;
    layers.push(...coinHit({ at: t, f: between(2900, 5600), decay: isFree ? between(free * 0.6, free) : between(damp * 0.5, damp), gain: g - (isFree ? 4 : 0), pan: (rnd() - 0.5) * spread, bright: between(0.6, 1.2) }));
  }
  return layers;
}

const sfx = {};
// 単体の「チリン」（メダル同士・自由に鳴る）
for (let k = 0; k < 6; k++) sfx[`clink${k}`] = { wav: true, def: { layers: coinHit({ f: 3300 + k * 260 + between(-60, 60), decay: between(0.18, 0.32), bright: between(0.8, 1.2) }), normalize: -1, seed: k + 1 } };
// 山に落ちた「チャッ」（押さえられて短い）
for (let k = 0; k < 4; k++) sfx[`chak${k}`] = { wav: true, def: { layers: [...coinHit({ f: 3600 + k * 300, decay: between(0.04, 0.07) }), ...coinHit({ at: 0.004 + rnd() * 0.01, f: 4400 + k * 200, decay: 0.05, gain: -6, pan: 0.2 })], normalize: -1, seed: 20 + k } };
// ドル箱（プラスチック）に当たる
for (let k = 0; k < 3; k++) sfx[`tock${k}`] = { wav: true, def: { layers: [...plasticHit({ f: 780 + k * 140 }), ...coinHit({ at: 0.002, f: 3800 + k * 250, decay: 0.05, gain: -10 })], fx: [{ type: 'reverb', size: 0.3, decay: 0.3, mix: 0.08 }], normalize: -1, seed: 40 + k } };
// つまんだメダルを置く「ジャラッ」
for (let k = 0; k < 3; k++) sfx[`place${k}`] = { def: { layers: jangle({ len: 0.22, count: 14, damp: 0.07, freeRate: 0.25, curve: (u) => Math.exp(-u * 2.5), spread: 0.8 }), fx: [{ type: 'reverb', size: 0.5, decay: 0.5, mix: 0.08 }], normalize: -1, seed: 60 + k } };
// 補給の山からつまみ取る「ジャッ」
for (let k = 0; k < 2; k++) sfx[`grab${k}`] = { def: { layers: [...jangle({ len: 0.4, count: 34, damp: 0.05, freeRate: 0.12, curve: (u) => (u < 0.2 ? u / 0.2 : Math.exp(-(u - 0.2) * 3)), spread: 1.2 }), { src: 'pink', width: 0.7, filter: { type: 'bp', freq: 5500, q: 0.8 }, amp: [[0, 0], [0.05, 1], [0.35, 0, 'out']], gain: -26 }], fx: [{ type: 'reverb', size: 0.6, decay: 0.6, mix: 0.1 }], normalize: -1, seed: 80 + k } };
// 箱をトントン
sfx.tonton = { def: { layers: [...plasticHit({ f: 520, gain: 0 }), ...plasticHit({ at: 0.16, f: 540, gain: -2 }), ...jangle({ len: 0.5, count: 40, damp: 0.04, freeRate: 0.05, curve: (u) => (u < 0.45 ? 1 : 0.6) * Math.exp(-u * 1.5), base: -6 })], fx: [{ type: 'reverb', size: 0.5, decay: 0.5, mix: 0.08 }], normalize: -1, seed: 90 } };
// 押し込む「ギュッ」：せまいすき間でメダル同士がこすれる音と、押さえられて短く詰まった鳴り
sfx.press = { wav: true, def: { layers: [
  { src: 'noise', filter: { type: 'bp', freq: [[0, 1900], [0.2, 2600]], q: 3 }, amp: [[0, 0], [0.015, 1], [0.13, 0.65], [0.22, 0, 'out']], gain: -10 },
  { src: 'noise', filter: { type: 'bp', freq: 5200, q: 4 }, amp: [[0, 0], [0.03, 1], [0.17, 0, 'out']], gain: -17 },
  ...coinHit({ f: 3100, decay: 0.025 }),
  ...coinHit({ at: 0.06, f: 3550, decay: 0.02, gain: -5, pan: 0.15 }),
  ...coinHit({ at: 0.14, f: 2900, decay: 0.035, gain: -2, pan: -0.1 }),
], normalize: -1, seed: 130 } };
// こぼれて机に落ちる
sfx.spill = { def: { layers: [...jangle({ len: 0.9, count: 70, damp: 0.09, freeRate: 0.4, free: 0.35, curve: (u) => Math.exp(-u * 3) }), ...[0, 0.05, 0.12, 0.2, 0.33].flatMap((t, k) => plasticHit({ at: t, f: 400 + k * 30, gain: -4 - k * 2 }))], fx: [{ type: 'reverb', size: 0.9, decay: 0.9, mix: 0.12 }], normalize: -1, seed: 100 } };
// 計数機へ流し込む長いジャラジャラ（ループして使う）
sfx.pour = { def: { length: 4.2, layers: [...jangle({ len: 4.2, count: 900, damp: 0.06, freeRate: 0.1, free: 0.25, curve: () => between(0.5, 1), spread: 1.6 }), { src: 'crackle', density: 600, width: 1, len: 4.2, filter: { type: 'bp', freq: 5200, q: 0.7 }, amp: [[0, 1], [4.2, 1]], gain: -10 }, { src: 'pink', width: 0.8, len: 4.2, filter: { type: 'bp', freq: 4000, q: 0.6 }, amp: [[0, 1], [4.2, 1]], gain: -26 }], fx: [{ type: 'reverb', size: 0.8, decay: 0.8, mix: 0.12 }], normalize: -1, loudCap: -12, fadeOut: 0.002, seed: 110 } };
// 計数機のモーター（ループ）
sfx.motor = { def: { length: 3, layers: [
  { src: 'saw', freq: 98, len: 3, lp: 900, amp: [[0, 1], [3, 1]], gain: -10, vibrato: { rate: 8, depth: 0.08 } },
  { src: 'sine', freq: 196, len: 3, amp: [[0, 1], [3, 1]], gain: -14 },
  { src: 'pink', width: 0.5, len: 3, filter: { type: 'bp', freq: 1500, q: 0.6 }, amp: [[0, 1], [3, 1]], gain: -18 },
  { src: 'crackle', density: 50, len: 3, width: 0.6, filter: { type: 'bp', freq: 3000, q: 1 }, amp: [[0, 1], [3, 1]], gain: -16 },
], normalize: -3, loudCap: -18, fadeOut: 0.002, seed: 120 } };
// 計数完了のベルと結果発表
sfx.done = { def: { preset: 'chiin', pitch: 5, length: 0.8, space: 0.3 } };
sfx.fanfare = { def: { preset: 'tettere', space: 0.35 } };
sfx.result = { def: { preset: 'jajan', space: 0.3 } };
sfx.oops = { def: { preset: 'hyuu', length: 0.7, space: 0.2 } };
sfx.click = { wav: true, def: { preset: 'tap', space: 0.05 } };
sfx.start = { def: { preset: 'kettei', space: 0.2 } };
sfx.pinpon = { def: { preset: 'pinpon', space: 0.25 } };
// たわむ壁の「ミシッ」：プラスチックの板がこすれて小さく引っかかる（スティックスリップ）と、板の鳴り
for (let k = 0; k < 2; k++) sfx[`creak${k}`] = { wav: true, def: { layers: [
  { src: 'crackle', density: 120 + k * 60, width: 0.3, len: 0.26, filter: { type: 'bp', freq: [[0, 1600 - k * 250], [0.24, 850]], q: 3 }, amp: [[0, 0], [0.015, 1], [0.13, 0.75], [0.26, 0, 'out']], gain: 0 },
  { src: 'saw', freq: [[0, 118 + k * 26], [0.24, 92 + k * 18]], len: 0.26, filter: { type: 'bp', freq: 1250, q: 5 }, amp: [[0, 0], [0.02, 1], [0.17, 0.45], [0.26, 0, 'out']], gain: -15, vibrato: { rate: 31, depth: 0.35 } },
  ...plasticHit({ at: 0.012, f: 340 + k * 70, gain: -11 }),
], fx: [{ type: 'reverb', size: 0.3, decay: 0.3, mix: 0.06 }], normalize: -1, seed: 140 + k } };
// こぼれそう：山のすそでメダルがすべり出す「ズズッ…ジャラ」
sfx.slide = { wav: true, def: { layers: [
  { src: 'noise', len: 0.5, filter: { type: 'bp', freq: [[0, 2400], [0.45, 4300]], q: 1.4 }, amp: [[0, 0], [0.08, 0.55], [0.36, 1], [0.5, 0, 'out']], gain: -9 },
  { src: 'crackle', density: 260, width: 0.6, len: 0.5, filter: { type: 'bp', freq: 5000, q: 0.8 }, amp: [[0, 0], [0.1, 0.5], [0.38, 1], [0.5, 0, 'out']], gain: -4 },
  ...jangle({ len: 0.45, count: 10, damp: 0.05, freeRate: 0.1, curve: (u) => Math.max(0.1, u), base: -6 }),
], normalize: -1, seed: 150 } };
// 詰まって重くなった箱のトントン（低い「ドッ」）
sfx.thud = { wav: true, def: { layers: [
  { src: 'sine', freq: [[0, 118], [0.09, 50]], amp: { a: 0.001, h: 0.012, d: 0.17 }, gain: 0, drive: 4 },
  { src: 'noise', filter: { type: 'lp', freq: 650 }, amp: { a: 0.0005, d: 0.05 }, gain: -9 },
  ...plasticHit({ f: 290, gain: -7 }),
], normalize: -1, seed: 160 } };
// きせかえが使えるようになった
sfx.unlock = { def: { preset: 'levelup', space: 0.3 } };
// 危ない所を狙った（つまんだメダルが赤くなった）：小さく「ピピッ」
sfx.danger = { wav: true, def: { layers: [
  { src: 'sine', freq: 1318, amp: { a: 0.002, h: 0.03, d: 0.05 }, gain: -3 },
  { src: 'sine', freq: 2636, amp: { a: 0.001, h: 0.01, d: 0.03 }, gain: -18 },
  { at: 0.1, src: 'sine', freq: 1046, amp: { a: 0.002, h: 0.035, d: 0.08 }, gain: -3 },
  { at: 0.1, src: 'sine', freq: 2092, amp: { a: 0.001, h: 0.01, d: 0.04 }, gain: -18 },
], normalize: -3, loudCap: -20, seed: 170 } };

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} が失敗しました`);
  return r.stdout;
}

const only = process.argv.slice(2);
for (const [name, { def, wav }] of Object.entries(sfx)) {
  if (only.length && !only.includes(name)) continue;
  const json = resolve(SPEC, `${name}.json`);
  writeFileSync(json, JSON.stringify(def, null, 1));
  const tmp = resolve(SPEC, `${name}.tmp.wav`);
  run('node', [resolve(DAW, 'tools/render.mjs'), json, tmp]);
  const out = resolve(OUT, `${name}.${wav ? 'wav' : 'mp3'}`);
  const enc = wav ? ['-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le'] : ['-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '160k'];
  run('ffmpeg', ['-v', 'error', '-y', '-i', tmp, ...enc, out]);
  unlinkSync(tmp);
  console.log(`✓ ${name}`);
}

/* ---------- BGM ----------
 * おまかせ作曲（ローファイ）でループ用の曲を作る。ジャラジャラが主役なので BGM は控えめ（-22 LUFS）。
 */
if (!only.length || only.includes('bgm')) {
  const songJson = resolve(SPEC, 'bgm.json');
  run('node', [resolve(DAW, 'tools/compose.mjs'), '--style', 'lofi', '--bars', '16', '--bpm', '80', '--seed', '7', '--loop', songJson]);
  const fs = await import('node:fs');
  const song = JSON.parse(fs.readFileSync(songJson, 'utf8'));
  song.name = 'カチモリ BGM';
  song.master = { ...(song.master || {}), loudness: -22 };
  fs.writeFileSync(songJson, JSON.stringify(song, null, 1));
  const tmp = resolve(SPEC, 'bgm.tmp.wav');
  run('node', [resolve(DAW, 'tools/render.mjs'), songJson, tmp]);
  // ループ用：ちょうど 16 小節で切る
  const sec = (16 * 4 * 60) / 80;
  run('ffmpeg', ['-v', 'error', '-y', '-i', tmp, '-t', String(sec), '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k', resolve(OUT, 'bgm.mp3')]);
  unlinkSync(tmp);
  console.log('✓ bgm');
}
