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

export const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
export const isMobile = isTouch && Math.min(screen.width, screen.height) < 820;
