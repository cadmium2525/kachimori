import * as THREE from 'three';
import { BOX } from './config.js';
import { audio } from './audio.js';

const _m = new THREE.Matrix4();
const _s = new THREE.Vector3(1, 1, 1);
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/** 最後のドル箱の様子を撮る（スコアカード用） */
export function takeSnapshot(game) {
  const r = game.renderer;
  const cam = new THREE.PerspectiveCamera(32, 4 / 3, 0.5, 300);
  const target = new THREE.Vector3(0, 2.5, 0).applyMatrix4(game.boxMatrix);
  const az = 0.32, el = 0.92;
  const dist = 17 / Math.sin((32 * Math.PI) / 180 / 2);
  cam.position.set(target.x + Math.cos(el) * Math.sin(az) * dist, target.y + Math.sin(el) * dist, target.z + Math.cos(el) * Math.cos(az) * dist);
  cam.lookAt(target);
  const handVis = game.hand.visible, fingVis = game.fingerGroup.visible;
  game.hand.visible = false;
  game.fingerGroup.visible = false;
  const size = new THREE.Vector2();
  r.getSize(size);
  const pr = r.getPixelRatio();
  r.setPixelRatio(1);
  r.setSize(1200, 900, false);
  r.render(game.scene, cam);
  let url = null;
  try { url = r.domElement.toDataURL('image/jpeg', 0.9); } catch (e) { console.warn(e); }
  r.setPixelRatio(pr);
  r.setSize(size.x, size.y, false);
  game.hand.visible = handVis;
  game.fingerGroup.visible = fingVis;
  r.render(game.scene, game.camera); // 大きさを戻すと絵が消えるので描き直す（一瞬まっ黒にならないように）
  return url;
}

/**
 * 計数機へ流し込む演出。
 * 箱を持ち上げて計数機の上で傾け、口に近いメダル・上のメダルから順に流れ出る。
 * 計数機のホッパーに入ったメダルを 1 枚ずつ数える。
 */
export class Ending {
  constructor(game, onCounted) {
    this.game = game;
    this.onCounted = onCounted;
  }

  start() {
    const g = this.game;
    this.t = 0;
    this.phase = 'lift';
    this.total = g.frozen.length;
    this.counted = 0;
    this.shown = -1;
    this.detached = 0;
    this.flowRate = 0;
    g.boxGroup.updateMatrixWorld(true);
    this.fromPos = g.boxGroup.position.clone();
    this.fromQuat = g.boxGroup.quaternion.clone();
    this.lipLocal = new THREE.Vector3(BOX.inL / 2 + BOX.flangeEnd * 0.4, BOX.depth, 0);
    const c = g.counter;
    this.lipWorld = new THREE.Vector3(c.mouth.x - 6.5, c.topY + 3.5, c.mouth.z);
    this.readyPos = this.lipWorld.clone().sub(this.lipLocal);
    // 流れ出る順：口に近い・上にあるメダルから
    this.order = [...g.frozen].sort((a, b) => (b.local.p.x + b.local.p.y * 2.4) - (a.local.p.x + a.local.p.y * 2.4));
    this.pourDur = THREE.MathUtils.clamp(this.total / 380, 2.6, 5.2);
    this.angle = 0;
    this.motor = null;
    this.pour = null;
    g.counter.draw(0);
    g.flying = [];
    g.flyMesh.count = 0;
    if (g.flyMesh.instanceMatrix.count < this.total + 10) {
      while (g.flyMesh.instanceMatrix.count < this.total + 10) g.growMesh('flyMesh');
    }
  }

  boxPoseAtAngle(phi, outPos, outQuat) {
    outQuat.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -phi);
    outPos.copy(this.lipLocal).applyQuaternion(outQuat).negate().add(this.lipWorld);
  }

  update(dt) {
    const g = this.game;
    this.t += dt;
    const bg = g.boxGroup;
    if (this.phase === 'lift') {
      const u = ease(Math.min(1, this.t / 1.5));
      bg.position.lerpVectors(this.fromPos, this.readyPos, u);
      bg.position.y += Math.sin(u * Math.PI) * 6;
      bg.quaternion.slerpQuaternions(this.fromQuat, new THREE.Quaternion(), u);
      if (this.t >= 1.5) {
        this.phase = 'pour';
        this.t = 0;
        this.motor = audio.loop('motor', 0.5);
      }
    } else if (this.phase === 'pour') {
      const u = Math.min(1, this.t / this.pourDur);
      // ゆっくり傾け始めて、最後は 130° まで
      this.angle = THREE.MathUtils.degToRad(132) * (u < 0.15 ? (u / 0.15) * 0.2 : 0.2 + 0.8 * ease((u - 0.15) / 0.85));
      const p = new THREE.Vector3(), q = new THREE.Quaternion();
      this.boxPoseAtAngle(this.angle, p, q);
      bg.position.copy(p);
      bg.quaternion.copy(q);
      bg.updateMatrixWorld(true);
      // 角度に応じてメダルを流し出す
      const deg = THREE.MathUtils.radToDeg(this.angle);
      const frac = THREE.MathUtils.clamp((deg - 22) / (118 - 22), 0, 1);
      const want = Math.floor(Math.pow(frac, 0.85) * this.total);
      let n = 0;
      while (this.detached < want) {
        this.detach(this.order[this.detached]);
        this.detached++;
        n++;
      }
      this.flowRate += (n / Math.max(dt, 1e-3) - this.flowRate) * Math.min(1, dt * 6);
      if (n > 0 && !this.pour) this.pour = audio.loop('pour', 0.2);
      if (this.pour) this.pour.setGain(THREE.MathUtils.clamp(this.flowRate / 300, 0.12, 1), 0.15);
      if (u >= 1 && this.detached >= this.total) { this.phase = 'drain'; this.t = 0; }
    } else if (this.phase === 'drain') {
      if (g.flying.length === 0 && this.t > 0.3) {
        this.phase = 'done';
        this.t = 0;
        if (this.pour) this.pour.stop(0.4);
        this.pour = null;
        setTimeout(() => this.motor && this.motor.stop(0.5), 500);
        audio.play('done', { gain: 0.7 });
        g.counter.receiptPivot.visible = true;
      }
      if (this.pour) this.pour.setGain(THREE.MathUtils.clamp(g.flying.length / 60, 0.05, 1), 0.1);
    } else if (this.phase === 'done') {
      // 箱をテーブルへ戻し、レシートを出す
      const u = ease(Math.min(1, this.t / 1.4));
      const p = new THREE.Vector3(), q = new THREE.Quaternion();
      this.boxPoseAtAngle(this.angle * (1 - u), p, q);
      p.lerp(new THREE.Vector3(0, 0, 0), u);
      bg.position.copy(p);
      bg.quaternion.copy(q);
      g.counter.receiptPivot.scale.y = Math.max(0.001, Math.min(1, this.t / 1.2));
      if (this.t > 1.8 && !this.reported) {
        this.reported = true;
        this.onCounted(this.counted);
      }
    }
    this.updateFlying(dt);
    if (this.shown !== this.counted) {
      this.shown = this.counted;
      g.counter.draw(this.counted);
    }
  }

  detach(coin) {
    const g = this.game;
    if (!coin || coin.fidx < 0) return;
    const wm = new THREE.Matrix4().compose(coin.local.p, coin.local.q, _s).premultiply(g.boxGroup.matrixWorld);
    const P0 = new THREE.Vector3(), Q0 = new THREE.Quaternion(), sc = new THREE.Vector3();
    wm.decompose(P0, Q0, sc);
    g.removeFrozen(coin);
    const lip = this.lipWorld;
    const mouth = g.counter.mouth;
    const P1 = new THREE.Vector3(lip.x + 1.5 + Math.random() * 1.5, lip.y - 0.5 + (Math.random() - 0.5) * 1.5, lip.z + (Math.random() - 0.5) * (BOX.inW * 0.7));
    const P2 = new THREE.Vector3(mouth.x + (Math.random() - 0.5) * 3.4, mouth.y - 0.6, mouth.z + (Math.random() - 0.5) * 10);
    const len = P0.distanceTo(P1) + P1.distanceTo(P2);
    const f = {
      coin, P0, P1, P2, Q0,
      axis: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
      spin: 6 + Math.random() * 14,
      t: 0,
      dur: 0.22 + len / 95 + Math.random() * 0.12,
    };
    g.flying.push(f);
    g.flyMesh.setColorAt(g.flying.length - 1, coin.tint);
    g.flyMesh.instanceColor.needsUpdate = true;
  }

  updateFlying(dt) {
    const g = this.game;
    const fl = g.flying;
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), a = new THREE.Vector3(), b = new THREE.Vector3();
    let w = 0;
    for (let i = 0; i < fl.length; i++) {
      const f = fl[i];
      f.t += dt;
      const u = Math.min(1, f.t / f.dur);
      if (u >= 1) {
        this.counted++;
        if (Math.random() < 0.08) audio.play('chak', { gain: 0.2, rate: 0.8 + Math.random() * 0.4 });
        continue;
      }
      const e = Math.pow(u, 1.55);
      a.lerpVectors(f.P0, f.P1, e);
      b.lerpVectors(f.P1, f.P2, e);
      p.lerpVectors(a, b, e);
      q.setFromAxisAngle(f.axis, f.spin * f.t * e).premultiply(f.Q0);
      _m.compose(p, q, _s);
      g.flyMesh.setMatrixAt(w, _m);
      if (w !== i) g.flyMesh.setColorAt(w, f.coin.tint);
      fl[w++] = f;
    }
    fl.length = w;
    g.flyMesh.count = fl.length;
    g.flyMesh.instanceMatrix.needsUpdate = true;
    if (g.flyMesh.instanceColor) g.flyMesh.instanceColor.needsUpdate = true;
  }
}

