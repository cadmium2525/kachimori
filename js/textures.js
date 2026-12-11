import * as THREE from 'three';

const canvas = (w, h = w) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

// 再現できる乱数
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function boxBlur(h, w, hh, r) {
  const tmp = new Float32Array(h.length);
  for (let y = 0; y < hh; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += h[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / (2 * r + 1);
      acc += h[y * w + Math.min(w - 1, x + r + 1)] - h[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(hh - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < hh; y++) {
      h[y * w + x] = acc / (2 * r + 1);
      acc += tmp[Math.min(hh - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}

function normalFromHeight(h, w, hh, strength, wrapX = false) {
  const c = canvas(w, hh);
  const g = c.getContext('2d');
  const img = g.createImageData(w, hh);
  const at = (x, y) => {
    if (wrapX) x = (x + w) % w;
    else x = Math.min(w - 1, Math.max(0, x));
    y = Math.min(hh - 1, Math.max(0, y));
    return h[y * w + x];
  };
  for (let y = 0; y < hh; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx, ny = dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * w + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * メダルの面：高さマップ（ふちの盛り上がり・文字・星）を描き、
 * そこから法線・色（くぼみに汚れ）・粗さ（出っぱりは磨かれてつるつる）を作る。
 */
// メダルの色。base：磨かれた所、dirt：くぼみの汚れ、edge：側面
export const MEDAL_PALETTES = {
  silver: { label: '銀', base: [0.86, 0.86, 0.84], dirt: [0.42, 0.4, 0.37], edge: 0xd6d6d2 },
  bronze: { label: '銅', base: [0.8, 0.52, 0.34], dirt: [0.34, 0.2, 0.12], edge: 0xc68e66 },
  gold: { label: '金', base: [0.86, 0.7, 0.38], dirt: [0.42, 0.3, 0.14], edge: 0xd8b46a },
  gunmetal: { label: '黒', base: [0.36, 0.37, 0.4], dirt: [0.12, 0.12, 0.13], edge: 0x5a5c62 },
  rose: { label: 'ローズ', base: [0.92, 0.68, 0.62], dirt: [0.46, 0.28, 0.25], edge: 0xe6a99c },
};

export function makeCoinFaceTextures(S = 512, palette = 'silver') {
  const c = canvas(S);
  const g = c.getContext('2d');
  const C = S / 2;
  const R = S / 2;
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  const circle = (r, col) => { g.fillStyle = col; g.beginPath(); g.arc(C, C, r, 0, Math.PI * 2); g.fill(); };
  // 地（低い面）
  circle(R * 0.99, 'rgb(60,60,60)');
  // ふち：外側に向かって盛り上がる
  const rim = g.createRadialGradient(C, C, R * 0.8, C, C, R * 0.9);
  rim.addColorStop(0, 'rgb(60,60,60)');
  rim.addColorStop(1, 'rgb(255,255,255)');
  g.fillStyle = rim;
  g.beginPath(); g.arc(C, C, R * 0.99, 0, Math.PI * 2); g.arc(C, C, R * 0.8, 0, Math.PI * 2, true); g.fill();
  // ふちの外側をなだらかに
  const rim2 = g.createRadialGradient(C, C, R * 0.94, C, C, R * 1.0);
  rim2.addColorStop(0, 'rgba(255,255,255,0)');
  rim2.addColorStop(1, 'rgba(150,150,150,1)');
  g.fillStyle = rim2;
  g.beginPath(); g.arc(C, C, R * 1.0, 0, Math.PI * 2); g.arc(C, C, R * 0.94, 0, Math.PI * 2, true); g.fill();
  // 放射状の細いすじ（地の模様）
  g.strokeStyle = 'rgb(95,95,95)';
  g.lineWidth = S * 0.004;
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    g.beginPath();
    g.moveTo(C + Math.cos(a) * R * 0.36, C + Math.sin(a) * R * 0.36);
    g.lineTo(C + Math.cos(a) * R * 0.56, C + Math.sin(a) * R * 0.56);
    g.stroke();
  }
  // 内側の輪
  g.strokeStyle = 'rgb(220,220,220)';
  g.lineWidth = S * 0.018;
  g.beginPath(); g.arc(C, C, R * 0.6, 0, Math.PI * 2); g.stroke();
  // 文字の輪
  const text = '★ KACHIMORI ★ GAME MEDAL ★ 25φ ';
  g.fillStyle = 'rgb(235,235,235)';
  g.font = `bold ${Math.round(S * 0.075)}px "Arial Black", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const step = (Math.PI * 2) / text.length;
  for (let i = 0; i < text.length; i++) {
    g.save();
    g.translate(C, C);
    g.rotate(i * step);
    g.translate(0, -R * 0.7);
    g.fillText(text[i], 0, 0);
    g.restore();
  }
  // 中央の星
  const star = (r1, r2, col) => {
    g.fillStyle = col;
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? r2 : r1;
      g.lineTo(C + Math.cos(a) * r, C + Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  };
  circle(R * 0.34, 'rgb(110,110,110)');
  star(R * 0.33, R * 0.14, 'rgb(250,250,250)');
  star(R * 0.2, R * 0.085, 'rgb(170,170,170)');

  // 高さ配列
  const px = g.getImageData(0, 0, S, S).data;
  const h = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) h[i] = px[i * 4] / 255;
  boxBlur(h, S, S, Math.max(1, Math.round(S / 400)));
  const normal = normalFromHeight(h, S, S, S / 64);

  // 色と粗さ
  const r = rng(7);
  const albedo = canvas(S);
  const ga = albedo.getContext('2d');
  const ia = ga.createImageData(S, S);
  const orm = canvas(S);
  const go = orm.getContext('2d');
  const io = go.createImageData(S, S);
  const pal = MEDAL_PALETTES[palette] || MEDAL_PALETTES.silver;
  const base = pal.base;
  const dirt = pal.dirt;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const hv = h[i];
      // くぼみほど汚れ、出っぱりほど明るく磨かれている
      const cav = Math.max(0, Math.min(1, (0.55 - hv) * 1.6));
      const n = (r() - 0.5) * 0.05;
      const k = cav * 0.75;
      ia.data[i * 4] = Math.min(255, (base[0] * (1 - k) + dirt[0] * k + n + hv * 0.06) * 255);
      ia.data[i * 4 + 1] = Math.min(255, (base[1] * (1 - k) + dirt[1] * k + n + hv * 0.06) * 255);
      ia.data[i * 4 + 2] = Math.min(255, (base[2] * (1 - k) + dirt[2] * k + n + hv * 0.05) * 255);
      ia.data[i * 4 + 3] = 255;
      const rough = 0.2 + cav * 0.45 + (r() < 0.02 ? 0.15 : 0) + (r() - 0.5) * 0.06;
      io.data[i * 4] = 255;
      io.data[i * 4 + 1] = Math.max(0, Math.min(255, rough * 255));
      io.data[i * 4 + 2] = 255;
      io.data[i * 4 + 3] = 255;
    }
  }
  // 細かいすり傷
  ga.putImageData(ia, 0, 0);
  go.putImageData(io, 0, 0);
  go.strokeStyle = 'rgba(255,150,255,0.25)';
  go.lineWidth = 1;
  for (let i = 0; i < 90; i++) {
    const x = r() * S, y = r() * S, a = r() * Math.PI, l = S * (0.03 + r() * 0.12);
    go.beginPath(); go.moveTo(x, y); go.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); go.stroke();
  }

  const tex = (cv, srgb) => {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };
  return { map: tex(albedo, true), normalMap: tex(normal, false), roughnessMap: tex(orm, false) };
}

/** メダルの側面：細かいギザ（リード） */
export function makeCoinEdgeTextures() {
  const W = 256, H = 8, N = 64;
  const h = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x / W) * N;
    const f = u - Math.floor(u);
    h[y * W + x] = Math.min(1, Math.abs(f - 0.5) * 2.4);
  }
  const normal = normalFromHeight(h, W, H, 1.6, true);
  const t = new THREE.CanvasTexture(normal);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.repeat.set(2, 1);
  return { normalMap: t };
}

/** テーブル（島の台）の天板：濃い木目調メラミン */
export function makeTableTexture() {
  const S = 512;
  const c = canvas(S);
  const g = c.getContext('2d');
  g.fillStyle = '#2c2420';
  g.fillRect(0, 0, S, S);
  const r = rng(3);
  for (let i = 0; i < 240; i++) {
    const y = r() * S;
    g.strokeStyle = `rgba(${r() < 0.5 ? '70,55,45' : '20,15,12'},${0.15 + r() * 0.25})`;
    g.lineWidth = 0.5 + r() * 2.5;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= S; x += 32) g.lineTo(x, y + Math.sin(x * 0.01 + i) * 3 + (r() - 0.5) * 2);
    g.stroke();
  }
  const id = g.getImageData(0, 0, S, S);
  for (let i = 0; i < id.data.length; i += 4) {
    const n = (r() - 0.5) * 10;
    id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n;
  }
  g.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  t.anisotropy = 8;
  return t;
}

/** 背景：ホールのぼけた照明 */
export function makeBackgroundTexture() {
  const W = 1024, H = 640;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, '#0d0a1c');
  grd.addColorStop(0.55, '#1b1028');
  grd.addColorStop(1, '#09060f');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  const r = rng(11);
  const cols = ['255,60,80', '255,190,60', '80,140,255', '255,90,200', '90,255,200', '255,255,255'];
  g.globalCompositeOperation = 'lighter';
  // 天井の照明の列
  for (let i = 0; i < 14; i++) {
    const x = (i / 13) * W;
    const rg = g.createRadialGradient(x, 40, 0, x, 40, 70);
    rg.addColorStop(0, 'rgba(255,250,235,0.35)');
    rg.addColorStop(1, 'rgba(255,250,235,0)');
    g.fillStyle = rg;
    g.fillRect(x - 80, 0, 160, 140);
  }
  // 台の液晶・ランプのぼけ
  for (let i = 0; i < 150; i++) {
    const x = r() * W, y = H * (0.25 + r() * 0.45), rr = 8 + r() * 38;
    const col = cols[(r() * cols.length) | 0];
    const rg = g.createRadialGradient(x, y, 0, x, y, rr);
    const a = 0.08 + r() * 0.22;
    rg.addColorStop(0, `rgba(${col},${a})`);
    rg.addColorStop(0.7, `rgba(${col},${a * 0.8})`);
    rg.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = rg;
    g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * 映り込み用の環境：パチンコホールの照明（天井の白い蛍光灯、台の色とりどりの液晶）。
 * メダルや箱の表面にホールの光が映る。
 */
export function makeHallEnvironment(renderer) {
  const scene = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(60, 20, 60), new THREE.MeshBasicMaterial({ color: 0x3a3242, side: THREE.BackSide }));
  room.position.y = 7;
  scene.add(room);
  const plane = (w, h, color, mult, pos, rot) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(mult), side: THREE.DoubleSide }));
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    scene.add(m);
    return m;
  };
  // 天井の蛍光灯
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) plane(7, 1.6, 0xfff6ea, 7, [i * 10, 16.9, j * 10], [Math.PI / 2, 0, 0]);
  // 正面上の大きなライト（メダルのハイライト）と床の照り返し
  plane(14, 5, 0xffffff, 3.2, [0, 14, 14], [Math.PI / 2.6, 0, 0]);
  plane(14, 5, 0xfff0e0, 2.2, [-14, 12, -10], [Math.PI / 2.4, 0.8, 0]);
  plane(60, 60, 0x4a3a34, 1, [0, -2.9, 0], [-Math.PI / 2, 0, 0]);
  // 台の液晶とランプ（四方の壁）
  const cols = [0xff3050, 0xffc040, 0x4090ff, 0xff60c8, 0x40ffc0, 0xffffff];
  const r = rng(5);
  for (let side = 0; side < 4; side++) {
    for (let i = -5; i <= 5; i++) {
      const col = cols[(r() * cols.length) | 0];
      const w = 2.2, h = 3;
      const a = (side * Math.PI) / 2;
      const d = 29.8;
      const x = Math.sin(a) * d + Math.cos(a) * i * 5;
      const z = Math.cos(a) * d - Math.sin(a) * i * 5;
      plane(w, h, col, 1.6 + r() * 1.4, [x, 4 + r() * 2, z], [0, a + Math.PI, 0]);
    }
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(scene, 0.03);
  pm.dispose();
  scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  return rt.texture;
}

/** 計数機の 7 セグ表示 */
export function draw7seg(g, text, x, y, h, on, off) {
  const w = h * 0.55, t = h * 0.11, sk = h * 0.08;
  const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g', ' ': '' };
  const segs = {
    a: [[t, 0], [w - t, 0]], b: [[w, t], [w, h / 2 - t / 2]], c: [[w, h / 2 + t / 2], [w, h - t]],
    d: [[t, h], [w - t, h]], e: [[0, h / 2 + t / 2], [0, h - t]], f: [[0, t], [0, h / 2 - t / 2]], g: [[t, h / 2], [w - t, h / 2]],
  };
  const gap = w * 0.45;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const ox = x + i * (w + gap);
    for (const [k, [[x1, y1], [x2, y2]]] of Object.entries(segs)) {
      const lit = (SEG[ch] || '').includes(k);
      g.strokeStyle = lit ? on : off;
      g.lineWidth = t;
      g.lineCap = 'round';
      if (lit) { g.shadowColor = on; g.shadowBlur = h * 0.15; } else g.shadowBlur = 0;
      const skew = (yy) => sk * (1 - yy / h);
      g.beginPath();
      g.moveTo(ox + x1 + skew(y1), y + y1);
      g.lineTo(ox + x2 + skew(y2), y + y2);
      g.stroke();
    }
  }
  g.shadowBlur = 0;
}
