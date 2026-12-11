/*
 * 画質の自動調整。実際のコマの速さを見て、描く解像度と影の細かさを上げ下げする。
 * 遅い（40 コマ/秒未満が 2 回続く）→ 1 段下げる。下げた段にはこの回はもう戻さない（行ったり来たりしない）。
 * 速い（56 コマ/秒以上が 5 回続く）→ 1 段上げる。物理の計算が重くて遅いときは、画質を下げても速くならないので下げない。
 */
const LEVELS = [
  { pr: 1, shadow: 0 },
  { pr: 1.25, shadow: 1024 },
  { pr: 1.5, shadow: 1024 },
  { pr: 1.75, shadow: 1024 },
  { pr: 2, shadow: 2048 },
];
export const QUALITY_MODES = { auto: '自動', high: 'きれい', low: '軽い' };

export class Quality {
  constructor(game, isMobile) {
    this.game = game;
    this.dpr = window.devicePixelRatio || 1;
    this.def = isMobile ? 3 : 4;
    this.mode = localStorage.getItem('km_quality') || 'auto';
    if (!QUALITY_MODES[this.mode]) this.mode = 'auto';
    this.level = -1;
    this.banned = new Set();
    this.win = { t: 0, n: 0, phys: 0 };
    this.bad = 0;
    this.good = 0;
    this.cool = 0;
    this.apply(this.mode === 'high' ? 4 : this.mode === 'low' ? 0 : this.def);
  }

  setMode(m) {
    this.mode = m;
    localStorage.setItem('km_quality', m);
    this.banned.clear();
    this.apply(m === 'high' ? 4 : m === 'low' ? 0 : this.def);
  }

  apply(L) {
    L = Math.max(0, Math.min(LEVELS.length - 1, L));
    if (L === this.level) return;
    const prev = this.level >= 0 ? LEVELS[this.level] : null;
    this.level = L;
    const q = LEVELS[L];
    const g = this.game, r = g.renderer;
    r.setPixelRatio(Math.min(q.pr, this.dpr));
    if (g.viewW) r.setSize(g.viewW, g.viewH, false);
    const sun = g.sun;
    const wantShadow = q.shadow > 0;
    if (sun.castShadow !== wantShadow) sun.castShadow = wantShadow; // 影の有無が変わると材質は自動で作り直される
    if (wantShadow && (!prev || prev.shadow !== q.shadow)) {
      sun.shadow.mapSize.set(q.shadow, q.shadow);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    this.win = { t: 0, n: 0, phys: 0 };
    this.cool = 3;
  }

  /** 毎コマ呼ぶ。active：遊んでいる・タイトル（測る価値のある画面） */
  sample(rawDt, active) {
    if (this.mode !== 'auto' || !active || rawDt <= 0 || rawDt > 0.25) { this.win = { t: 0, n: 0, phys: 0 }; return; }
    if (this.cool > 0) { this.cool -= rawDt; return; }
    const w = this.win;
    w.t += rawDt;
    w.n++;
    w.phys += this.game.physMs || 0;
    if (w.t < 2) return;
    const fps = w.n / w.t;
    const physShare = w.phys / w.n / (1000 / fps); // 1 コマのうち物理にかかった割合
    this.fps = fps;
    this.win = { t: 0, n: 0, phys: 0 };
    if (fps < 40 && physShare < 0.6) { this.bad++; this.good = 0; } else if (fps >= 56) { this.good++; this.bad = 0; } else { this.bad = 0; this.good = 0; }
    if (this.bad >= 2 && this.level > 0) {
      this.banned.add(this.level);
      this.bad = 0;
      this.apply(this.level - 1);
    } else if (this.good >= 5 && this.level < LEVELS.length - 1 && !this.banned.has(this.level + 1) && this.level + 1 <= this.def + 1) {
      this.good = 0;
      this.apply(this.level + 1);
    }
  }
}
