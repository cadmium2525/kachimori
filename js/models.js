import * as THREE from 'three';
import { COIN, BOX, TABLE_Y, COUNTER_POS } from './config.js';
import { makeCoinFaceTextures, makeCoinEdgeTextures, draw7seg, MEDAL_PALETTES } from './textures.js';

/* ---------------- 共通：三角形の向きをそろえる ---------------- */
function fixWinding(pos, idx, wantFn) {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = new THREE.Vector3(), ctr = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    a.fromArray(pos, idx[i] * 3); b.fromArray(pos, idx[i + 1] * 3); c.fromArray(pos, idx[i + 2] * 3);
    n.subVectors(b, a).cross(c.clone().sub(a));
    ctr.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    if (n.dot(wantFn(ctr, idx[i], idx[i + 1], idx[i + 2])) < 0) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  }
}

/* ---------------- メダル ---------------- */
/**
 * 面（星・文字のある面、ふちの丸み）と側面（ギザ）の 2 グループからなるメダルの形。
 * 面は平面的な UV、側面は円周方向の UV。
 */
export function makeCoinGeometry(seg = 40) {
  const { R, HT } = COIN;
  const P = [], N = [], U = [];
  const face = [], edge = [];
  const add = (x, y, z, nx, ny, nz, u, v) => {
    P.push(x, y, z);
    const l = Math.hypot(nx, ny, nz) || 1;
    N.push(nx / l, ny / l, nz / l);
    U.push(u, v);
    return P.length / 3 - 1;
  };
  // 上面の断面（r, y, 法線 r 成分, 法線 y 成分）
  const prof = [
    [R - 0.075, HT, 0, 1],
    [R - 0.03, HT - 0.008, 0.45, 0.9],
    [R - 0.006, HT - 0.03, 0.9, 0.42],
    [R, HT - 0.048, 1, 0.05],
  ];
  for (const top of [true, false]) {
    const s = top ? 1 : -1;
    const center = add(0, s * HT, 0, 0, s, 0, 0.5, 0.5);
    const rings = prof.map(([r, y, nr, ny]) => {
      const ids = [];
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const u = top ? 0.5 + x / (2 * R) : 0.5 - x / (2 * R);
        const v = 0.5 - z / (2 * R);
        ids.push(add(x, s * y, z, Math.cos(a) * nr, s * ny, Math.sin(a) * nr, u, v));
      }
      return ids;
    });
    for (let i = 0; i < seg; i++) face.push(center, rings[0][i], rings[0][(i + 1) % seg]);
    for (let k = 0; k < rings.length - 1; k++) {
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg;
        face.push(rings[k][i], rings[k + 1][i], rings[k][j], rings[k][j], rings[k + 1][i], rings[k + 1][j]);
      }
    }
  }
  // 側面（継ぎ目のため seg+1 個）
  const yTop = HT - 0.048;
  const top = [], bot = [];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const x = Math.cos(a) * R, z = Math.sin(a) * R;
    top.push(add(x, yTop, z, Math.cos(a), 0, Math.sin(a), i / seg, 1));
    bot.push(add(x, -yTop, z, Math.cos(a), 0, Math.sin(a), i / seg, 0));
  }
  for (let i = 0; i < seg; i++) edge.push(top[i], bot[i], top[i + 1], top[i + 1], bot[i], bot[i + 1]);
  const all = face.concat(edge);
  const want = (ctr, i0, i1, i2) => new THREE.Vector3(N[i0 * 3] + N[i1 * 3] + N[i2 * 3], N[i0 * 3 + 1] + N[i1 * 3 + 1] + N[i2 * 3 + 1], N[i0 * 3 + 2] + N[i1 * 3 + 2] + N[i2 * 3 + 2]);
  fixWinding(P, all, want);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  geo.setIndex(all);
  geo.addGroup(0, face.length, 0);
  geo.addGroup(face.length, edge.length, 1);
  geo.computeBoundingSphere();
  return geo;
}

export function makeCoinMaterials(texSize = 512, palette = 'silver') {
  const f = makeCoinFaceTextures(texSize, palette);
  const e = makeCoinEdgeTextures();
  const faceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: f.map,
    normalMap: f.normalMap,
    normalScale: new THREE.Vector2(1, 1),
    roughnessMap: f.roughnessMap,
    roughness: 1,
    metalness: 1,
    envMapIntensity: 1.15,
  });
  const edgeMat = new THREE.MeshStandardMaterial({
    color: (MEDAL_PALETTES[palette] || MEDAL_PALETTES.silver).edge,
    normalMap: e.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.32,
    metalness: 1,
    envMapIntensity: 1.1,
  });
  return [faceMat, edgeMat];
}

/* ---------------- ドル箱 ---------------- */
// 角の丸い長方形の輪郭。まっすぐな辺も細かく分ける（長い辺 segL、短い辺 segW）：壁のたわみで曲げるため
function roundedRect(hl, hw, r, nc, y, segL = 26, segW = 4) {
  const pts = [];
  const corners = [[hl - r, hw - r, 0], [-hl + r, hw - r, 1], [-hl + r, -hw + r, 2], [hl - r, -hw + r, 3]];
  corners.forEach(([cx, cz, k], ci) => {
    for (let i = 0; i <= nc; i++) {
      const a = (k + i / nc) * (Math.PI / 2);
      pts.push(new THREE.Vector3(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r));
    }
    // 次の角までのまっすぐな辺（角 0→1 と 2→3 が長い辺）
    const [nx, nz, nk] = corners[(ci + 1) % 4];
    const a1 = nk * (Math.PI / 2);
    const from = pts[pts.length - 1];
    const to = new THREE.Vector3(nx + Math.cos(a1) * r, y, nz + Math.sin(a1) * r);
    const seg = k % 2 === 0 ? segL : segW;
    for (let i = 1; i < seg; i++) pts.push(from.clone().lerp(to, i / seg));
  });
  return pts;
}

class Builder {
  constructor() { this.parts = []; }
  loft(A, B, hint) {
    const P = [], idx = [];
    for (const p of A) P.push(p.x, p.y, p.z);
    for (const p of B) P.push(p.x, p.y, p.z);
    const n = A.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      idx.push(i, j, n + i, j, n + j, n + i);
    }
    this._push(P, idx, hint);
  }
  fill(A, hint) {
    const P = [], idx = [];
    const c = new THREE.Vector3();
    for (const p of A) c.add(p);
    c.multiplyScalar(1 / A.length);
    P.push(c.x, c.y, c.z);
    for (const p of A) P.push(p.x, p.y, p.z);
    for (let i = 0; i < A.length; i++) idx.push(0, 1 + i, 1 + ((i + 1) % A.length));
    this._push(P, idx, hint);
  }
  _push(P, idx, hint) {
    fixWinding(P, idx, hint);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.parts.push(g.toNonIndexed());
  }
  addGeometry(g) { this.parts.push(g.index ? g.toNonIndexed() : g); }
  build() {
    let n = 0;
    for (const g of this.parts) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
    let o = 0;
    for (const g of this.parts) {
      pos.set(g.attributes.position.array, o * 3);
      nor.set(g.attributes.normal.array, o * 3);
      o += g.attributes.position.count;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.computeBoundingSphere();
    return geo;
  }
}

const out = (c) => new THREE.Vector3(c.x, 0, c.z * 2);
const inw = (c) => new THREE.Vector3(-c.x, 0, -c.z * 2);
const up = () => new THREE.Vector3(0, 1, 0);
const down = () => new THREE.Vector3(0, -1, 0);

export const BOX_COLORS = {
  red: { label: '赤', color: 0xb3121a },
  blue: { label: '青', color: 0x1546b8 },
  black: { label: '黒', color: 0x1c1c20 },
  yellow: { label: '黄', color: 0xf0b000 },
  green: { label: '緑', color: 0x128a3a },
  pink: { label: 'ピンク', color: 0xe8508f },
  white: { label: '白', color: 0xeeeeea },
  // 半透明のクリア（中のメダルが壁ごしに見える）
  clear: { label: 'クリア', color: 0xbfe4f2, swatch: 'linear-gradient(135deg, #e8f7ff, #8fc7dc 55%, #dff3fb)', mat: { transparent: true, opacity: 0.38, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false } },
  // 金メッキ
  gold: { label: '金', color: 0xe2b33c, swatch: 'linear-gradient(135deg, #fff3b0, #d49a1a 50%, #fff0a0 70%, #a86e00)', mat: { metalness: 1, roughness: 0.22, clearcoat: 0.6, clearcoatRoughness: 0.1, envMapIntensity: 1.3 } },
};

/**
 * ドル箱の長い壁のたわみ（見た目）。flex.uFlex に壁の板ごとの外への傾き（ラジアン、+z 側 6 枚・−z 側 6 枚）、
 * flex.uFlexX に板の中心の x を入れると、底を軸に外へふくらむ。板の間はなめらかにつなぎ、四隅は動かない。
 */
export function makeBoxFlex(panels) {
  return { uFlex: { value: new Float32Array(panels * 2) }, uFlexX: { value: new Float32Array(panels) }, panels };
}
function addBoxFlex(mat, flex) {
  const n = flex.panels, H = (BOX.inL / 2).toFixed(3);
  // 壁の板が動く範囲（底の端の少し内側から外）：箱の幅で変わる
  const z0 = (BOX.botW / 2 - 2.9).toFixed(2), z1 = (BOX.botW / 2 - 0.3).toFixed(2), D = (BOX.depth + 0.5).toFixed(2);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFlex = flex.uFlex;
    sh.uniforms.uFlexX = flex.uFlexX;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uFlex[${n * 2}];
uniform float uFlexX[${n}];
// 節：四隅（0）と板の中心。節の間は 3 次エルミート曲線でなめらかにつなぐ
float bfX(int i) { return i <= 0 ? -${H} : (i >= ${n + 1} ? ${H} : uFlexX[clamp(i - 1, 0, ${n - 1})]); }
float bfV(int i, int o) { return (i <= 0 || i >= ${n + 1}) ? 0.0 : uFlex[o + clamp(i - 1, 0, ${n - 1})]; }
float boxFlexAngle(float x, int o) {
  for (int i = 0; i <= ${n}; i++) {
    float x0 = bfX(i), x1 = bfX(i + 1);
    if (x > x1 && i < ${n}) continue;
    float y0 = bfV(i, o), y1 = bfV(i + 1, o), h = max(x1 - x0, 1e-3);
    float m0 = i == 0 ? (y1 - y0) / h : (y1 - bfV(i - 1, o)) / (x1 - bfX(i - 1));
    float m1 = i == ${n} ? (y1 - y0) / h : (bfV(i + 2, o) - y0) / (bfX(i + 2) - x0);
    float t = clamp((x - x0) / h, 0.0, 1.0), t2 = t * t, t3 = t2 * t;
    return max(0.0, (2.0 * t3 - 3.0 * t2 + 1.0) * y0 + (t3 - 2.0 * t2 + t) * h * m0 + (3.0 * t2 - 2.0 * t3) * y1 + (t3 - t2) * h * m1);
  }
  return 0.0;
}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float sz = transformed.z >= 0.0 ? 1.0 : -1.0;
  float th = boxFlexAngle(transformed.x, sz > 0.0 ? 0 : ${n});
  transformed.z += sz * th * clamp(transformed.y, 0.0, ${D}) * smoothstep(${z0}, ${z1}, abs(transformed.z));
}`);
  };
  mat.customProgramCacheKey = () => `box-flex-${H}-${z0}-${D}`;
}

export function makeBoxMesh(colorKey = 'red', flex = null) {
  const B = BOX;
  const nc = 6;
  const b = new Builder();
  const cr = B.cornerR;
  const inBot = roundedRect(B.botL / 2, B.botW / 2, cr, nc, 0);
  const inTop = roundedRect(B.inL / 2, B.inW / 2, cr + 0.05, nc, B.depth);
  const flOut = roundedRect(B.inL / 2 + B.flangeEnd, B.inW / 2 + B.flange, cr + 0.9, nc, B.depth);
  const flOutLow = roundedRect(B.inL / 2 + B.flangeEnd, B.inW / 2 + B.flange, cr + 0.9, nc, B.depth - B.flangeT);
  const skOut = roundedRect(B.inL / 2 + B.flangeEnd - 0.05, B.inW / 2 + B.flange - 0.05, cr + 0.85, nc, B.depth - B.flangeT - B.skirt);
  const skIn = roundedRect(B.inL / 2 + B.flangeEnd - 0.3, B.inW / 2 + B.flange - 0.3, cr + 0.6, nc, B.depth - B.flangeT - B.skirt);
  const skInTop = roundedRect(B.inL / 2 + B.flangeEnd - 0.3, B.inW / 2 + B.flange - 0.3, cr + 0.6, nc, B.depth - B.flangeT);
  const outTop = roundedRect(B.inL / 2 + B.wall, B.inW / 2 + B.wall, cr + 0.3, nc, B.depth - B.flangeT);
  const outBot = roundedRect(B.botL / 2 + B.wall, B.botW / 2 + B.wall, cr + 0.3, nc, -B.floor);

  b.loft(inBot, inTop, inw); // 内側の壁
  b.loft(inTop, flOut, up); // つばの上面
  b.loft(flOut, flOutLow, out); // つばの外周
  b.loft(flOutLow, skOut, out); // たれ
  b.loft(skOut, skIn, down);
  b.loft(skIn, skInTop, inw);
  b.loft(skInTop, outTop, down); // つばの裏
  b.loft(outTop, outBot, out); // 外側の壁
  b.fill(outBot, down); // 底の裏
  b.fill(inBot, up); // 底

  // 外側のリブ（補強の縦すじ）
  const slopeL = Math.atan2((B.inL - B.botL) / 2, B.depth);
  const slopeW = Math.atan2((B.inW - B.botW) / 2, B.depth);
  const ribH = B.depth - B.flangeT + B.floor - 0.1;
  for (const sx of [-1, 1]) {
    for (let i = -3; i <= 3; i++) {
      if (i === 0 || Math.abs(i * 3.2) > B.botL / 2 - 1.2) continue;
      const g = new THREE.BoxGeometry(0.22, ribH, 0.28);
      const yMid = (B.depth - B.flangeT - B.floor) / 2;
      const t = (yMid + B.floor) / (B.depth - B.flangeT + B.floor);
      const zHalf = B.botW / 2 + B.wall + ((B.inW - B.botW) / 2) * t + 0.1;
      g.rotateX(sx * slopeW);
      g.translate(i * 3.2, yMid, sx * zHalf);
      b.addGeometry(g);
    }
  }
  for (const sx of [-1, 1]) {
    for (const i of [-1, 1]) {
      const g = new THREE.BoxGeometry(0.28, ribH, 0.22);
      const yMid = (B.depth - B.flangeT - B.floor) / 2;
      const t = (yMid + B.floor) / (B.depth - B.flangeT + B.floor);
      const xHalf = B.botL / 2 + B.wall + ((B.inL - B.botL) / 2) * t + 0.1;
      g.rotateZ(-sx * slopeL);
      g.translate(sx * xHalf, yMid, i * 3);
      b.addGeometry(g);
    }
  }
  // 底の脚（レール）
  for (const sz of [-1, 1]) {
    const g = new THREE.BoxGeometry(B.botL - 1.5, B.foot, 0.6);
    g.translate(0, -B.floor - B.foot / 2, sz * (B.botW / 2 - 1.2));
    b.addGeometry(g);
  }
  for (const sx of [-1, 1]) {
    const g = new THREE.BoxGeometry(0.6, B.foot, B.botW - 1.2);
    g.translate(sx * (B.botL / 2 - 1.2), -B.floor - B.foot / 2, 0);
    b.addGeometry(g);
  }

  const geo = b.build();
  const look = BOX_COLORS[colorKey] || BOX_COLORS.red;
  const mat = new THREE.MeshPhysicalMaterial({
    color: look.color,
    roughness: 0.5,
    metalness: 0,
    clearcoat: 0.7,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.0,
    side: THREE.DoubleSide,
    ...(look.mat || {}),
  });
  if (flex) addBoxFlex(mat, flex);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = !look.mat?.transparent; // 透明な箱は影を落とさない（中のメダルの影は落ちる）
  mesh.receiveShadow = true;
  if (look.mat?.transparent) mesh.renderOrder = 2; // 中のメダルを描いてから重ねる
  return mesh;
}

/* ---------------- 指（親指と人差し指） ---------------- */
/**
 * 1 本の指は「指先の節」と「中の節」の 2 つ。ローカル座標で x が外向き（メダルから離れる向き）、y が上。
 * 原点が指の腹（メダルに触れる所）。
 */
export function makeFingers() {
  const group = new THREE.Group();
  const skin = new THREE.MeshPhysicalMaterial({ color: 0xeab89a, roughness: 0.5, sheen: 0.7, sheenRoughness: 0.45, sheenColor: new THREE.Color(0xffc8b0), envMapIntensity: 0.55 });
  const nailMat = new THREE.MeshPhysicalMaterial({ color: 0xf7d9d0, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 0.9 });
  const fingers = [];
  const Y = new THREE.Vector3(0, 1, 0);
  for (let k = 0; k < 2; k++) {
    const thumb = k === 0;
    const f = new THREE.Group();
    const r1 = thumb ? 0.74 : 0.64, r2 = thumb ? 0.82 : 0.7;
    const L1 = thumb ? 2.2 : 2.5, L2 = thumb ? 2.6 : 3.2;
    const d1 = new THREE.Vector3(0.5, 1, 0).normalize();
    const d2 = new THREE.Vector3(-0.28, 1, 0).normalize();
    // 指先の腹がメダルの縁に当たるよう、少し外側から始める
    const base = new THREE.Vector3(r1 * 0.9, r1 * 0.35, 0);
    const seg1 = new THREE.Mesh(new THREE.CapsuleGeometry(r1, L1, 6, 18), skin);
    seg1.quaternion.setFromUnitVectors(Y, d1);
    seg1.position.copy(base).addScaledVector(d1, L1 / 2);
    seg1.scale.set(1, 1, 0.88);
    const joint = base.clone().addScaledVector(d1, L1);
    const seg2 = new THREE.Mesh(new THREE.CapsuleGeometry(r2, L2, 6, 18), skin);
    seg2.quaternion.setFromUnitVectors(Y, d2);
    seg2.position.copy(joint).addScaledVector(d2, L2 / 2 + 0.2);
    seg2.scale.set(1, 1, 0.9);
    // 爪：指先の節の背中側（外側）
    const nail = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 10), nailMat);
    const n = new THREE.Vector3(d1.y, -d1.x, 0); // 爪の向き（外側）
    nail.position.copy(base).addScaledVector(d1, L1 * 0.32).addScaledVector(n, r1 * 0.86);
    nail.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(d1, n), d1, n));
    nail.scale.set(r1 * 0.72, r1 * 1.15, 0.14);
    for (const m of [seg1, seg2]) { m.castShadow = true; f.add(m); }
    f.add(nail);
    group.add(f);
    fingers.push(f);
  }
  return { group, fingers };
}

/* ---------------- メダルの補給の山（飾り） ---------------- */
export function makeSupplyHeap(geo, mats, count = 260) {
  const mesh = new THREE.InstancedMesh(geo, mats, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
  let seed = 9;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let n = 0;
  const layers = 9;
  for (let L = 0; L < layers && n < count; L++) {
    const rad = 9 * (1 - L / layers) + 1;
    const pts = [];
    for (let tries = 0; tries < 400 && n < count; tries++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * rad;
      const x = Math.cos(a) * d, z = Math.sin(a) * d * 0.7;
      if (pts.some(([px, pz]) => Math.hypot(px - x, pz - z) < 2.45)) continue;
      pts.push([x, z]);
      e.set((r() - 0.5) * 0.35, r() * Math.PI * 2, (r() - 0.5) * 0.35);
      q.setFromEuler(e);
      p.set(x, TABLE_Y + COIN.HT + L * 0.3 + (1 - d / rad) * 0.25, z);
      m.compose(p, q, s);
      mesh.setMatrixAt(n, m);
      const c = 0.86 + r() * 0.14;
      mesh.setColorAt(n, new THREE.Color(c, c, c * (0.97 + r() * 0.03)));
      n++;
    }
  }
  mesh.count = n;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/* ---------------- 計数機 ---------------- */
export function makeCounter() {
  const group = new THREE.Group();
  group.position.set(COUNTER_POS.x, TABLE_Y, COUNTER_POS.z);
  const body = new THREE.MeshPhysicalMaterial({ color: 0xc9ccd2, roughness: 0.38, metalness: 0.35, clearcoat: 0.4, envMapIntensity: 1 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x24262c, roughness: 0.5, metalness: 0.2 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xe6e8ec, roughness: 0.22, metalness: 1, envMapIntensity: 1.2 });
  const W = 20, D = 20, H = 15;
  const add = (geo, mat, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };
  add(new THREE.BoxGeometry(W, H, D), body, 0, H / 2 + 0.6, 0);
  add(new THREE.BoxGeometry(W - 1, 0.6, D - 1), dark, 0, 0.3, 0);
  // 前面の斜めのパネル
  const panelGeo = new THREE.BoxGeometry(W - 0.6, 5.5, 1.2);
  add(panelGeo, dark, 0, H - 2.4, D / 2 + 0.2, -0.25);
  // 表示部
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 160;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const disp = add(new THREE.PlaneGeometry(W - 3, (W - 3) * (160 / 512)), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), 0, H - 2.35, D / 2 + 0.83, -0.25);
  disp.castShadow = false;
  const draw = (n, blink = false) => {
    const g = cv.getContext('2d');
    g.fillStyle = '#120406';
    g.fillRect(0, 0, 512, 160);
    g.fillStyle = '#8a8d96';
    g.font = 'bold 20px Arial, sans-serif';
    g.fillText('MEDAL COUNTER', 18, 30);
    g.fillStyle = '#5a5d66';
    g.fillText('KM-25', 420, 30);
    const s = String(Math.min(99999, n)).padStart(5, ' ');
    draw7seg(g, s, 40, 46, 92, blink ? '#661010' : '#ff2a22', 'rgba(255,40,30,0.07)');
    g.fillStyle = '#ff5a50';
    g.font = 'bold 30px sans-serif';
    g.fillText('枚', 452, 134);
    tex.needsUpdate = true;
  };
  draw(0);
  // ホッパー（メダルを入れる受け皿）
  const b = new Builder();
  const top = roundedRect(W / 2 - 0.3, D / 2 - 0.3, 1.2, 4, H + 5.5);
  const topOut = roundedRect(W / 2 + 0.2, D / 2 + 0.2, 1.5, 4, H + 5.5);
  const topOutLow = roundedRect(W / 2 + 0.2, D / 2 + 0.2, 1.5, 4, H + 0.6);
  const slot = roundedRect(2.2, 6, 0.8, 4, H + 1.4);
  b.loft(slot, top, (c) => new THREE.Vector3(-c.x, 0.5, -c.z));
  b.loft(top, topOut, up);
  b.loft(topOut, topOutLow, (c) => new THREE.Vector3(c.x, 0, c.z));
  b.fill(slot, up);
  const hopper = new THREE.Mesh(b.build(), new THREE.MeshStandardMaterial({ color: 0xd4d8de, roughness: 0.3, metalness: 0.75, side: THREE.DoubleSide, envMapIntensity: 1.4 }));
  hopper.castShadow = true;
  hopper.receiveShadow = true;
  group.add(hopper);
  // 投入口（黒いすき間）
  add(new THREE.BoxGeometry(4.2, 0.05, 12), new THREE.MeshBasicMaterial({ color: 0x050505 }), 0, H + 1.43, 0);
  // 飾りの帯とボタン
  add(new THREE.BoxGeometry(W + 0.05, 0.5, D + 0.05), steel, 0, H + 0.6, 0);
  for (let i = 0; i < 3; i++) add(new THREE.CylinderGeometry(0.55, 0.55, 0.4, 20).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: [0x2bd94a, 0xf2c230, 0xe2342c][i], roughness: 0.3, emissive: [0x0a4012, 0x403008, 0x400a08][i] }), -6 + i * 2.2, 3.8, D / 2 + 0.2);
  // レシートの出口とレシート
  add(new THREE.BoxGeometry(6, 0.5, 0.4), dark, 5, 4.2, D / 2 + 0.1);
  const rc = document.createElement('canvas');
  rc.width = 128;
  rc.height = 256;
  const rg = rc.getContext('2d');
  rg.fillStyle = '#f7f5ef';
  rg.fillRect(0, 0, 128, 256);
  rg.fillStyle = '#333';
  for (let i = 0; i < 14; i++) rg.fillRect(12, 16 + i * 16, 40 + ((i * 37) % 60), 4);
  const rtex = new THREE.CanvasTexture(rc);
  rtex.colorSpace = THREE.SRGBColorSpace;
  const receiptPivot = new THREE.Group();
  receiptPivot.position.set(5, 4.2, D / 2 + 0.3);
  group.add(receiptPivot);
  const receipt = new THREE.Mesh(new THREE.PlaneGeometry(5, 10), new THREE.MeshStandardMaterial({ map: rtex, roughness: 0.9, side: THREE.DoubleSide }));
  receipt.position.set(0, -5, 0.05);
  receiptPivot.add(receipt);
  receiptPivot.scale.set(1, 0.001, 1);
  receiptPivot.visible = false;

  const mouth = new THREE.Vector3(COUNTER_POS.x, TABLE_Y + H + 1.4, COUNTER_POS.z);
  return {
    group,
    draw,
    mouth,
    topY: TABLE_Y + H + 5.5,
    halfW: W / 2,
    receiptPivot,
  };
}
