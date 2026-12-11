import { DAILY_EPOCH, BOX_TYPES, PINCH, boxCapacity } from './config.js';

/*
 * デイリーチャレンジ：日本時間の日付から、その日の箱と「しばり」を決める（全員同じ）。
 * 記録は端末の中（localStorage）だけに残す。
 */
const DAY = 864e5;

/** 日本時間の今日（YYYY-MM-DD） */
export function todayKey(now = Date.now()) {
  return new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
}
export function dailyNo(key) {
  return Math.round((Date.parse(key) - Date.parse(DAILY_EPOCH)) / DAY) + 1;
}

function hash(str) {
  let h = 2166136261;
  for (const ch of str) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BOXES = ['half', 'shallow', 'narrow', 'deep', 'normal'];
// しばり（w：出やすさ）
const TWISTS = [
  { id: 'none', w: 3 },
  { id: 'max5', w: 2, label: '1回5枚まで' },
  { id: 'notonton', w: 2, label: 'トントン禁止' },
  { id: 'nopress', w: 2, label: '押し込み禁止' },
  { id: 'notilt', w: 2, label: '箱は傾けられない' },
  { id: 'noupright', w: 1, label: '立て禁止（65°まで）' },
  { id: 'nosnap', w: 1, label: 'アシストなし' },
  { id: 'limit', w: 2 },
];

export function dailyRules(key = todayKey()) {
  const r = rng(hash(`kachimori:${key}`));
  const box = BOXES[Math.floor(r() * BOXES.length)];
  let sum = 0;
  for (const t of TWISTS) sum += t.w;
  let x = r() * sum, tw = TWISTS[0];
  for (const t of TWISTS) { if ((x -= t.w) < 0) { tw = t; break; } }
  const rules = { key, no: dailyNo(key), box, twist: tw.id, maxN: PINCH.max, maxTilt: 90, tonton: true, press: true, tilt: true, snap: null, pinches: 0 };
  if (tw.id === 'max5') rules.maxN = 5;
  if (tw.id === 'notonton') rules.tonton = false;
  if (tw.id === 'nopress') rules.press = false;
  if (tw.id === 'notilt') rules.tilt = false;
  if (tw.id === 'noupright') rules.maxTilt = 65;
  if (tw.id === 'nosnap') rules.snap = false;
  // つまむ回数の上限：平均 12 枚ずつ詰めないと、箱いっぱいにならない回数
  if (tw.id === 'limit') rules.pinches = Math.max(30, Math.round(boxCapacity(BOX_TYPES[box]) / 12 / 5) * 5);
  const twistLabel = tw.id === 'limit' ? `つまみ${rules.pinches}回まで` : tw.label || '';
  rules.boxLabel = BOX_TYPES[box].label;
  rules.twistLabel = twistLabel;
  rules.label = twistLabel ? `${rules.boxLabel}・${twistLabel}` : rules.boxLabel;
  return rules;
}

/* ---------- 記録 ---------- */
const STORE = 'km_daily';
export function loadDaily() {
  try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
}
/** 今日の記録（日が変わっていれば空）と、続けて遊んだ日数 */
export function dailyStatus(key = todayKey()) {
  const d = loadDaily();
  const today = d.key === key ? d : { key, best: 0, tries: 0 };
  let streak = d.streak || 0;
  if (d.lastPlayed && dailyNo(key) - dailyNo(d.lastPlayed) > 1) streak = 0; // 1 日あいたら途切れる
  return { best: today.best || 0, tries: today.tries || 0, streak, maxStreak: d.maxStreak || 0, playedToday: d.lastPlayed === key };
}
/** 1 回遊んだ結果を残す。戻り値：{ best, isBest, streak } */
export function recordDaily(key, n) {
  const d = loadDaily();
  if (d.key !== key) { d.key = key; d.best = 0; d.tries = 0; }
  if (d.lastPlayed !== key) {
    d.streak = d.lastPlayed && dailyNo(key) - dailyNo(d.lastPlayed) === 1 ? (d.streak || 0) + 1 : 1;
    d.lastPlayed = key;
  }
  d.maxStreak = Math.max(d.maxStreak || 0, d.streak);
  d.tries = (d.tries || 0) + 1;
  const isBest = n > (d.best || 0);
  if (isBest) d.best = n;
  localStorage.setItem(STORE, JSON.stringify(d));
  return { best: d.best, isBest, streak: d.streak, tries: d.tries };
}
