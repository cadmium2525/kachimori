import { SITE_URL } from './config.js';
import { heightEmoji } from './evaluate.js';

/*
 * 結果を共有する文。X のポスト画面（intent）と、スマホの共有シートで使う。
 * URL は文と別に渡す（X では URL がカードになり、スクリーンショットのような画像はつけられない）。
 */
export function shareUrl() {
  const m = document.querySelector('meta[property="og:url"]');
  return (m && m.content) || SITE_URL;
}

export function shareText({ n, rank, daily, stats }) {
  const lines = [];
  const num = n.toLocaleString('ja-JP');
  if (daily) {
    lines.push(`カチモリ デイリー #${daily.no}`);
    lines.push(`【${daily.label}】`);
    lines.push(`${num}枚 ${'★'.repeat(rank.star)}`);
  } else {
    lines.push(`ドル箱にメダルを ${num} 枚詰めた！`);
    lines.push(`称号：${rank.title}${'★'.repeat(rank.star)}`);
  }
  if (stats && stats.n) lines.push(heightEmoji(stats));
  lines.push('#カチモリ');
  return lines.join('\n');
}

export function xIntentUrl(text, url = shareUrl()) {
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}
