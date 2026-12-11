import * as THREE from 'three';
import { BOX, boxCapacity } from './config.js';

/*
 * 詰め方の評価：計数の前に、箱の中のメダルの向きと盛り具合を数える。
 *   立て（カチ盛り）：面が 70° 以上立っている ／ 木の葉：30°〜70° ／ 平置き：30° 未満
 *   ふちより上：中心がふちより高いメダル
 * 箱を上から見たマス目ごとの高さも出す（共有する文の絵文字）。
 */
const _a = new THREE.Vector3();
const _t = new THREE.Vector3();

export function analyzeBox(game) {
  const coins = game.frozen;
  const n = coins.length;
  let up = 0, leaf = 0, flat = 0, above = 0;
  const cols = Math.max(3, Math.round(BOX.inL / 3.25));
  const rows = Math.max(2, Math.round(BOX.inW / 3.25));
  const tops = new Array(cols * rows).fill(-Infinity);
  for (const c of coins) {
    const q = c.local.q;
    const ay = Math.abs(_a.set(0, 1, 0).applyQuaternion(q).y);
    if (ay < 0.34) up++;
    else if (ay < 0.87) leaf++;
    else flat++;
    if (c.local.p.y > BOX.depth) above++;
    const p = c.local.p;
    const top = game.coinTop(c, _t).y;
    const i = THREE.MathUtils.clamp(Math.floor(((p.x + BOX.inL / 2) / BOX.inL) * cols), 0, cols - 1);
    const j = THREE.MathUtils.clamp(Math.floor(((p.z + BOX.inW / 2) / BOX.inW) * rows), 0, rows - 1);
    const k = j * cols + i;
    if (top > tops[k]) tops[k] = top;
  }
  const pct = (v) => (n ? Math.round((v / n) * 100) : 0);
  const fill = n / boxCapacity(BOX);
  const s = { n, up, leaf, flat, above, upPct: pct(up), leafPct: pct(leaf), flatPct: pct(flat), fill, cols, rows, tops: tops.map((t) => (t === -Infinity ? 0 : t / BOX.depth)), press: game.stats.press, tonton: game.stats.tonton };
  // 三つの割合の合計を 100 にそろえる（四捨五入のずれ）
  if (n) s.flatPct = Math.max(0, 100 - s.upPct - s.leafPct);
  s.comment = comment(s);
  return s;
}

function comment(s) {
  if (!s.n) return '次は箱いっぱいをめざそう';
  if (s.up / s.n >= 0.6) return s.press > 0 ? 'カチ盛りの手本！ 立て並べも押し込みも決まっています' : 'カチ盛りの手本！ 最後に長押しの押し込みで、まだ増やせます';
  if (s.flat / s.n >= 0.45) return '平置きが多め。コインを立てて並べると、同じ箱にずっと多く入ります';
  if (s.leaf / s.n >= 0.45) return '木の葉積みが中心。すき間を「立て」で埋めると、さらに入ります';
  if (s.above < s.n * 0.05 && s.fill < 0.95) return 'ふちより上にも盛れます。メダルが赤くならない所なら、まだ積める';
  if (s.press === 0) return '終盤は「置く」を長押しして押し込むと、あと数十枚ねらえます';
  return 'バランスよく詰められています。立ての割合を増やすとさらに伸びる';
}

/** 上から見た盛り具合の絵文字（ふちの高さを 1 とした高さで色分け） */
export function heightEmoji(s) {
  const pick = (h) => (h <= 0.35 ? '⬛' : h <= 0.7 ? '🟫' : h <= 1.0 ? '🟨' : h <= 1.25 ? '🟧' : '🟥');
  const lines = [];
  for (let j = 0; j < s.rows; j++) {
    let line = '';
    for (let i = 0; i < s.cols; i++) line += pick(s.tops[j * s.cols + i]);
    lines.push(line);
  }
  return lines.join('\n');
}
