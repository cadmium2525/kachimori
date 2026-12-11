import * as THREE from 'three';

/*
 * ホールの雰囲気：まわりの台のランプが机に落とす色の光。
 * 机の材質の「自分で光る分」に「机の色 × 光」を足す（照らされたように見える。影の中も少し色づく）。
 * ランプはそれぞれゆっくり明滅し、ときどき「フィーバー」で虹色の光が机のまわりをぐるっと回る。
 */
const LAMPS = [
  // x, z, 半径（cm）, 色, 強さ, 明滅の速さ
  [-6, -25, 17, 0xff2238, 1.1, 0.9],
  [15, -27, 16, 0xffa81c, 1.0, 0.6],
  [-26, -19, 14, 0x3a6cff, 1.0, 1.3],
  [28, -17, 14, 0xff36c8, 0.9, 0.8],
  [-23, 17, 15, 0x26ffb0, 0.7, 1.1],
  [6, 25, 17, 0xffb028, 0.8, 0.7],
  [25, 15, 13, 0xff2a44, 0.8, 1.5],
  [-31, 1, 13, 0xff3ad0, 0.9, 1.0],
  [25, 0, 11, 0x4a80ff, 0.8, 1.2],
  [-14, 13, 10, 0xffc040, 0.6, 0.5],
];

export function addHallGlow(mat) {
  const N = LAMPS.length;
  const u = {
    uHallT: { value: 0 },
    uHallFever: { value: 0 },
    uHallGain: { value: 3.2 },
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
uniform float uHallT, uHallFever, uHallGain;
uniform vec3 uHallPos[${N}], uHallCol[${N}], uHallAnim[${N}];
vec3 hallGlow(vec2 p) {
  vec3 c = vec3(0.0);
  for (int i = 0; i < ${N}; i++) {
    vec2 d = (p - uHallPos[i].xy) / uHallPos[i].z;
    float f = max(0.0, 1.0 - dot(d, d));
    c += uHallCol[i] * (f * f) * uHallAnim[i].z * (0.62 + 0.38 * sin(uHallT * uHallAnim[i].x + uHallAnim[i].y));
  }
  if (uHallFever > 0.001) {
    float ang = atan(p.y, p.x);
    float r = length(p);
    float ring = smoothstep(12.0, 26.0, r) * (1.0 - smoothstep(55.0, 100.0, r));
    float h = fract(ang / 6.2831853 - uHallT * 0.4);
    vec3 rb = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
    float chase = 0.5 + 0.5 * sin(ang * 8.0 - uHallT * 10.0);
    c += rb * ring * chase * uHallFever * 1.6;
  }
  return c * uHallGain;
}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += (diffuseColor.rgb * 0.8 + 0.025) * hallGlow(vHallXZ);');
  };
  mat.customProgramCacheKey = () => 'hall-glow';

  let nextFever = 30 + Math.random() * 25;
  let feverAt = -1e9, feverLen = 5;
  return {
    uniforms: u,
    update(t) {
      u.uHallT.value = t;
      if (t > nextFever) this.fever(t, 4.5);
      const k = (t - feverAt) / feverLen;
      u.uHallFever.value = k < 0 || k > 1 ? 0 : Math.min(1, k * 6, (1 - k) * 3);
    },
    /** 虹色の光を回す（今から sec 秒） */
    fever(t, sec = 5) {
      feverAt = t;
      feverLen = sec;
      nextFever = t + sec + 40 + Math.random() * 35;
    },
  };
}
