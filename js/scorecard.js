// スコアカード：計数機のレシート風。最後のドル箱の様子と枚数を載せる。
const FONT = '"Hiragino Kaku Gothic ProN", "Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", Meiryo, sans-serif';
const MONO = '"SF Mono", "Menlo", "Consolas", "Noto Sans Mono", monospace';

const loadImage = (src) => new Promise((res) => {
  const im = new Image();
  im.onload = () => res(im);
  im.onerror = () => res(null);
  im.src = src;
});

export async function makeScoreCard({ count, snapshot, rank, pinches, seconds, best, isBest, serial, stats = null, modeLabel = '', bestLabel = '自己ベスト' }) {
  const W = 1080, H = 1720 + (stats && stats.n ? 170 : 0) + (modeLabel ? 56 : 0);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  // 背景（ホールの床っぽい暗い色）
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#22172e');
  bg.addColorStop(1, '#0d0914');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  // レシートの紙
  const px = 70, py = 50, pw = W - 140, ph = H - 100;
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 40;
  g.shadowOffsetY = 14;
  g.fillStyle = '#f8f6f0';
  g.beginPath();
  const tooth = 18;
  g.moveTo(px, py + tooth);
  for (let x = px; x < px + pw; x += tooth * 2) { g.lineTo(x + tooth, py); g.lineTo(Math.min(px + pw, x + tooth * 2), py + tooth); }
  g.lineTo(px + pw, py + ph - tooth);
  for (let x = px + pw; x > px; x -= tooth * 2) { g.lineTo(x - tooth, py + ph); g.lineTo(Math.max(px, x - tooth * 2), py + ph - tooth); }
  g.closePath();
  g.fill();
  g.restore();
  // 紙のざらつき
  for (let i = 0; i < 2500; i++) {
    g.fillStyle = `rgba(0,0,0,${Math.random() * 0.025})`;
    g.fillRect(px + Math.random() * pw, py + tooth + Math.random() * (ph - tooth * 2), 2, 2);
  }

  const ink = '#2a2622';
  const cx = W / 2;
  let y = py + 90;
  g.fillStyle = ink;
  g.textAlign = 'center';
  g.font = `900 64px ${FONT}`;
  g.fillText('◆ カチモリ ◆', cx, y);
  y += 50;
  g.font = `700 30px ${FONT}`;
  g.fillText('メダル計数票', cx, y);
  if (modeLabel) {
    y += 52;
    g.font = `800 30px ${FONT}`;
    const w = g.measureText(modeLabel).width + 40;
    g.fillStyle = '#b3121a';
    g.beginPath();
    if (g.roundRect) g.roundRect(cx - w / 2, y - 34, w, 46, 23);
    else g.rect(cx - w / 2, y - 34, w, 46);
    g.fill();
    g.fillStyle = '#fff';
    g.fillText(modeLabel, cx, y);
    g.fillStyle = ink;
  }
  y += 30;
  const dash = (yy) => {
    g.save();
    g.strokeStyle = '#8a857c';
    g.setLineDash([10, 8]);
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(px + 40, yy); g.lineTo(px + pw - 40, yy); g.stroke();
    g.restore();
  };
  dash(y);
  y += 46;
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  g.font = `500 28px ${MONO}`;
  g.textAlign = 'left';
  g.fillText(`${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`, px + 50, y);
  g.textAlign = 'right';
  g.fillText(`No.${String(serial).padStart(5, '0')}`, px + pw - 50, y);
  y += 30;

  // 最後のドル箱
  const im = snapshot ? await loadImage(snapshot) : null;
  const iw = pw - 100, ih = Math.round(iw * 0.75);
  const ix = px + 50;
  g.save();
  g.beginPath();
  g.rect(ix, y, iw, ih);
  g.clip();
  if (im) {
    const s = Math.max(iw / im.width, ih / im.height);
    g.drawImage(im, ix + (iw - im.width * s) / 2, y + (ih - im.height * s) / 2, im.width * s, im.height * s);
  } else {
    g.fillStyle = '#333';
    g.fillRect(ix, y, iw, ih);
  }
  g.restore();
  g.strokeStyle = '#2a2622';
  g.lineWidth = 3;
  g.strokeRect(ix, y, iw, ih);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(ix, y + ih - 46, 300, 46);
  g.fillStyle = '#fff';
  g.textAlign = 'left';
  g.font = `700 24px ${FONT}`;
  g.fillText('最後のドル箱', ix + 16, y + ih - 15);
  y += ih + 60;

  // 枚数
  g.fillStyle = ink;
  g.textAlign = 'left';
  g.font = `700 32px ${FONT}`;
  g.fillText('計数枚数', px + 50, y);
  y += 120;
  g.textAlign = 'right';
  g.font = `900 150px ${MONO}`;
  g.fillText(count.toLocaleString('ja-JP'), px + pw - 130, y);
  g.font = `900 56px ${FONT}`;
  g.fillText('枚', px + pw - 50, y);
  y += 40;
  dash(y);
  y += 56;

  const row = (k, v) => {
    g.textAlign = 'left';
    g.font = `500 30px ${FONT}`;
    g.fillText(k, px + 50, y);
    g.textAlign = 'right';
    g.font = `700 30px ${FONT}`;
    g.fillText(v, px + pw - 50, y);
    y += 50;
  };
  row('称号', `${rank.title}  ${'★'.repeat(rank.star)}`);
  row('つまんだ回数', `${pinches} 回`);
  row('1回あたり', `${pinches ? (count / pinches).toFixed(1) : '0.0'} 枚`);
  const mm = Math.floor(seconds / 60), ss = Math.floor(seconds % 60);
  row('プレイ時間', `${mm}分${pad(ss)}秒`);
  row(bestLabel, `${best.toLocaleString('ja-JP')} 枚${isBest ? '（更新！）' : ''}`);
  y += 4;
  dash(y);
  y += 30;
  // 詰め方：立て・木の葉・平置きの割合
  if (stats && stats.n) {
    y += 20;
    g.textAlign = 'left';
    g.font = `700 30px ${FONT}`;
    g.fillText('詰め方', px + 50, y);
    g.textAlign = 'right';
    g.font = `500 26px ${FONT}`;
    g.fillText(`ふちより上 ${stats.above.toLocaleString('ja-JP')} 枚`, px + pw - 50, y);
    y += 22;
    const bx0 = px + 50, bw0 = pw - 100;
    let x0 = bx0;
    const parts = [['立て', stats.upPct, '#e0a400'], ['木の葉', stats.leafPct, '#3aa866'], ['平置き', stats.flatPct, '#4f78d8']];
    for (const [, v, col] of parts) {
      const w = (bw0 * v) / 100;
      g.fillStyle = col;
      g.fillRect(x0, y, w, 26);
      x0 += w;
    }
    g.strokeStyle = ink;
    g.lineWidth = 2;
    g.strokeRect(bx0, y, bw0, 26);
    y += 62;
    g.font = `700 28px ${FONT}`;
    let lx = bx0;
    g.textAlign = 'left';
    for (const [name, v, col] of parts) {
      g.fillStyle = col;
      g.fillRect(lx, y - 20, 20, 20);
      g.fillStyle = ink;
      const t = `${name} ${v}%`;
      g.fillText(t, lx + 28, y);
      lx += 28 + g.measureText(t).width + 34;
    }
    y += 34;
    dash(y);
    y += 30;
  }

  // バーコード（飾り）
  const bw = 520, bx = cx - bw / 2;
  let seed = count * 7919 + serial;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let x = bx;
  g.fillStyle = ink;
  while (x < bx + bw) {
    const w = 2 + Math.floor(r() * 4) * 2;
    if (r() > 0.4) g.fillRect(x, y, w, 90);
    x += w + 2;
  }
  y += 120;
  g.textAlign = 'center';
  g.font = `500 24px ${MONO}`;
  g.fillText(`KACHIMORI MEDAL BOX ${String(count).padStart(5, '0')}`, cx, y);
  y += 36;
  g.font = `500 22px ${FONT}`;
  g.fillStyle = '#6a655c';
  g.fillText('またのご来店をお待ちしております', cx, y);
  return c;
}
