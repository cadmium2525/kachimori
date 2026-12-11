import * as THREE from 'three';

/*
 * ホールの雰囲気：まわりの台のランプが机に落とす色の光。
 * 机の材質の「自分で光る分」に「机の色 × 光」を足す（照らされたように見える。影の中も少し色づく）。
 * ランプはそれぞれゆっくり、わずかに明るさが変わる（点滅はしない）。
 * 自己ベストのときだけ「フィーバー」で、虹色の光がなめらかに机のまわりを回る（光の点滅はなし）。
 * 端末で「視差効果を減らす（動きを減らす）」がオンなら、明るさは変えずフィーバーもしない。
 */
const LAMPS = [
  // x, z, 半径（cm）, 色, 強さ, 明るさが変わる速さ（ラジアン/秒。0.4 で 1 周 16 秒）
  [-6, -25, 17, 0xff2238, 1.1, 0.36],
  [15, -27, 16, 0xffa81c, 1.0, 0.24],
  [-26, -19, 14, 0x3a6cff, 1.0, 0.42],
  [28, -17, 14, 0xff36c8, 0.9, 0.3],
  [-23, 17, 15, 0x26ffb0, 0.7, 0.38],
  [6, 25, 17, 0xffb028, 0.8, 0.27],
  [25, 15, 13, 0xff2a44, 0.8, 0.45],
  [-31, 1, 13, 0xff3ad0, 0.9, 0.33],
  [25, 0, 11, 0x4a80ff, 0.8, 0.4],
  [-14, 13, 10, 0xffc040, 0.6, 0.2],
];
const CALM = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function addHallGlow(mat) {
  const N = LAMPS.length;
  const u = {
    uHallT: { value: 0 },
    uHallFever: { value: 0 },
    uHallGain: { value: 3.2 },
    uHallSwing: { value: CALM ? 0 : 0.12 },
    uHallPos: { value: LAMPS.map(([x, z, r]) => new THREE.Vector3(x, z, r)) },
    uHallCol: { value: LAMPS.map(([, , , c]) => new THREE.Color(c)) },
    uHallAnim: { value: LAMPS.map(([, , , , k, rate], i) => new THREE.Vector3(rate, i * 1.7, k)) },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vHallXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHallXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vHallXZ;
uniform float uHallT, uHallFever, uHallGain, uHallSwing;
uniform vec3 uHallPos[${N}], uHallCol[${N}], uHallAnim[${N}];
vec3 hallGlow(vec2 p) {
  vec3 c = vec3(0.0);
  for (int i = 0; i < ${N}; i++) {
    vec2 d = (p - uHallPos[i].xy) / uHallPos[i].z;
    float f = max(0.0, 1.0 - dot(d, d));
    c += uHallCol[i] * (f * f) * uHallAnim[i].z * (0.88 + uHallSwing * sin(uHallT * uHallAnim[i].x + uHallAnim[i].y));
  }
  if (uHallFever > 0.001) {
    float ang = atan(p.y, p.x);
    float r = length(p);
    float ring = smoothstep(12.0, 26.0, r) * (1.0 - smoothstep(55.0, 100.0, r));
    float h = fract(ang / 6.2831853 - uHallT * 0.12);
    vec3 rb = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
    c += rb * ring * uHallFever * 0.9;
  }
  return c * uHallGain;
}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += (diffuseColor.rgb * 0.8 + 0.025) * hallGlow(vHallXZ);');
  };
  mat.customProgramCacheKey = () => 'hall-glow';

  let feverAt = -1e9, feverLen = 5;
  return {
    uniforms: u,
    update(t) {
      u.uHallT.value = t;
      const k = (t - feverAt) / feverLen;
      // ふわっと明るくなって、ゆっくり消える
      u.uHallFever.value = k < 0 || k > 1 ? 0 : Math.min(1, k * 4, (1 - k) * 2);
    },
    /** 虹色の光を回す（今から sec 秒）。自己ベストのときだけ */
    fever(t, sec = 5) {
      if (CALM) return;
      feverAt = t;
      feverLen = sec;
    },
  };
}
