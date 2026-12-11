// 単位はすべて cm（重力 981 cm/s²）。
// メダル：25φ（直径 25.0mm・厚さ 1.6mm）。
export const COIN = {
  R: 1.25,
  HT: 0.08, // 厚さの半分
  GAP: 0.0015, // つまんだメダル同士のすき間
  DENSITY: 8.4, // 真ちゅう（g/cm³）
  FRICTION: 0.34,
  RESTITUTION: 0.04,
};

// ドル箱（玉箱）。内寸 上 26×13cm・底 24.8×11.8cm・深さ 6.5cm、四方がすこし開いたテーパー形状。
export const BOX = {
  inL: 26.0, // 上端の内寸（長さ, x）
  inW: 13.0, // 上端の内寸（幅, z）
  botL: 24.8, // 底の内寸
  botW: 11.8,
  depth: 6.5, // 底の内側の面 y=0 から上端まで
  wall: 0.35, // 壁の厚さ
  floor: 0.4, // 底板の厚さ
  foot: 0.25, // 底の脚（レール）の高さ
  flange: 0.75, // 上端のつば（長辺）
  flangeEnd: 2.3, // 上端のつば（短辺＝持ち手）
  flangeT: 0.3,
  skirt: 0.9, // つばから下に垂れる部分
  cornerR: 0.7,
  friction: 0.42,
};
BOX.bottomY = -(BOX.floor + BOX.foot); // 箱の一番下（テーブル面）

// 箱の種類（デイリーチャレンジで日替わり）。内寸だけが変わる（底板・脚・つばは同じ）
export const BOX_TYPES = {
  normal: { label: 'ドル箱', inL: 26.0, inW: 13.0, botL: 24.8, botW: 11.8, depth: 6.5 },
  half: { label: 'ハーフ箱', inL: 13.6, inW: 13.0, botL: 12.4, botW: 11.8, depth: 6.5 },
  shallow: { label: '浅箱', inL: 26.0, inW: 13.0, botL: 25.0, botW: 12.0, depth: 4.5 },
  narrow: { label: '細箱', inL: 26.0, inW: 9.6, botL: 24.8, botW: 8.6, depth: 6.5 },
  deep: { label: '深箱', inL: 19.0, inW: 12.0, botL: 17.6, botW: 10.6, depth: 8.6 },
};
/** 箱にだいたい何枚入るか（ふちまでの容積をメダルの体積で割り、詰まり具合 0.62 をかける）。評価・称号の目安 */
export function boxCapacity(t = BOX) {
  const vol = ((t.inL + t.botL) / 2) * ((t.inW + t.botW) / 2) * t.depth;
  return (vol * 0.62) / (Math.PI * COIN.R * COIN.R * COIN.HT * 2);
}

export const TABLE_Y = BOX.bottomY;

export const PHYS = {
  dt: 1 / 180,
  maxSubsteps: 6,
  lengthUnit: 10, // cm 単位の世界での許容誤差の基準（実験で決めた値）
  gravity: 981,
  // 接触の硬さ（Hz）。物理エンジンの初期値 30Hz は、厚さ 1.6mm のメダルにはやわらかすぎて、
  // 15 枚重ねると重さで 4 分の 1 の高さまでめり込む。180Hz なら 1 割ほど（1 ステップの間隔より速くはできない）
  contactHz: 180,
};

export const PINCH = { min: 1, max: 15, def: 10 };
export const TILT_MAX = 15; // ドル箱の傾きの上限（度）
// ふちより上の山の傾き（tan）。ふちからの高さ h のメダルは、壁から h / HEAP_SLOPE 以上内側にないと
// 支えがなく外へすべり落ちる（約 37°）
export const HEAP_SLOPE = 0.75;
// トントン：揺れている間（slipTime 秒）のメダルの摩擦。箱が傾いていれば低い方へ寄る
// max：トントンで動かすメダルの上限（多いほど重い）
export const TONTON = { slipTime: 0.16, slipFriction: 0.08, max: 110 };
// 押し込み：置いたメダルを指で下へ押す。force：1 枚あたりの押す力（メダルの重さの何倍か）、
// maxSpeed：指が下がる速さの上限（cm/s）、maxTime：押し続けられる時間（秒）、
// pad：指先の半径（cm）。指先はまわりのメダルのてっぺんで止まる（squish：指先がへこむ分）、maxDepth：まわりに何もないときの上限
// grip：指先の摩擦係数（押しているメダルを横へ逃がさない）、hold：押さえているメダルの回転の減衰（倒れにくい）
// edge：ふちより上の山で、すべり出す境目からこれ（cm）より近いメダルは、押しても動かさない
// maxPen：となりとのめり込みがこれ（cm）を超えたら、すき間がもう広がらないとみて押さない
// radius・below・free：押されてずれることのある、まわりのメダルの範囲（cm）と上限の枚数
export const PRESS = { force: 20, grip: 0.8, hold: 6, edge: 0.6, maxPen: 0.02, maxSpeed: 6, maxTime: 1.5, pad: 0.9, squish: 0.15, maxDepth: 3, radius: 2.8, below: 2.6, free: 30, delay: 0.18 };

// ドル箱の長い壁のたわみ。壁を panels 枚の板に分け、底の縁を軸に、ばねで外へ傾けられるようにする。
// k：まん中の板のばね（dyn·cm/rad）。ポリプロピレン（約 1.5GPa）・厚さ 2mm の壁と、上端のつば（梁になる）から見積もって、
// てっぺんを 1N（メダル 15 枚ぶんの重さ）で押すと約 1mm 開く。角に近い板ほど硬い（端の壁に支えられる）。
// damping：減衰比。hz：板の固有振動数。本物の板（約 100Hz）は物理の 1 コマ（180Hz）で追えず、触れたメダルと
// いっしょに震えて開きっぱなしになるので、見かけの重さを足してゆっくり動かす（落ちたメダルの衝撃でも開きにくくなる）
// lateral・zone：固まった山が壁を横に押す力（土圧）。下向きの重さの lateral 倍が横に働き、壁から zone（cm）以内の柱の重さで押す
// maxTop：てっぺんが外へ開く上限（cm）。density：板の密度（g/cm³）
// slack：固まったメダルが壁にこれ（cm）までめり込んでいるのは、壁を押し開いているとみなさない
export const FLEX = { panels: 6, k: 4e7, damping: 1, hz: 20, lateral: 0.4, zone: 3, maxTop: 0.45, density: 0.9, slack: 0.04 };

export const COUNTER_POS = { x: 40, z: -2 };

export const RANKS = [
  { min: 0, title: 'メダル見習い', star: 1 },
  { min: 300, title: 'バラ積み職人', star: 1 },
  { min: 600, title: '平積みの達人', star: 2 },
  { min: 900, title: '木の葉積み名人', star: 3 },
  { min: 1200, title: 'カチ盛り師', star: 4 },
  { min: 1600, title: 'カチ盛り名人', star: 5 },
  { min: 2000, title: '伝説の箱職人', star: 6 },
];

// 公開している場所（X のカード・共有する文に入れる）
export const SITE_URL = 'https://cadmium2525.github.io/kachimori/';
// デイリーチャレンジの #1 の日（日本時間）
export const DAILY_EPOCH = '2026-12-11';

// 自己ベスト（フリープレイ）で使えるようになる見た目。streak はデイリーを続けて遊んだ日数
export const UNLOCK = {
  box: { red: 0, blue: 0, black: 0, yellow: 300, green: 600, pink: 900, white: 1200, clear: 1600, gold: 2000 },
  medal: { silver: 0, bronze: 600, gold: 1200, gunmetal: 1600, rose: { streak: 3 } },
};

export const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
export const isMobile = isTouch && Math.min(screen.width, screen.height) < 820;
