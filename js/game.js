import * as THREE from 'three';
import { COIN, BOX, BOX_TYPES, PHYS, TABLE_Y, TILT_MAX, isMobile, HEAP_SLOPE, TONTON, PRESS, FLEX, boxCapacity } from './config.js';
import { audio } from './audio.js';
import { makeCoinGeometry, makeCoinMaterials, makeBoxMesh, makeBoxFlex, makeFingers, makeSupplyHeap, makeCounter } from './models.js';
import { makeTableTexture, makeBackgroundTexture, makeHallEnvironment, MEDAL_PALETTES } from './textures.js';
import { addHallGlow } from './hall.js';

// すき間探しで試すずらし方（ころの向き, 横）[cm]
const GAP_PROBES = [
  [0.3, 0], [-0.3, 0], [0.6, 0], [-0.6, 0], [0.9, 0], [-0.9, 0], [1.2, 0], [-1.2, 0],
  [0, 0.45], [0, -0.45], [0, 0.9], [0, -0.9],
  [0.6, 0.45], [-0.6, 0.45], [0.6, -0.45], [-0.6, -0.45],
];
const D2R = Math.PI / 180;
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _ZERO = { x: 0, y: 0, z: 0 };
// 当たり判定のグループ（上 16 ビット：自分の属するグループ、下 16 ビット：当たる相手）。
// メダルは何とでも当たる。箱・台と、たわむ壁の板は、メダルとだけ当たる（板が箱の底や台に引っかからないように）
const GROUP_BOX = (0x0002 << 16) | 0xffff;
const GROUP_PANEL = (0x0004 << 16) | 0x0001;
// 固定したメダルは壁の板とは当たらない（板が固定したメダルとの接触を毎回計算すると重い）。
// 代わりに、固定したメダルより内側へは板が戻らないよう、板の関節に「止め」をつける（updatePanelHolds）
const GROUP_FROZEN = (0x0008 << 16) | (0xffff & ~0x0004);
const NEIGHBORS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const _c = new THREE.Color();

/**
 * ゲームの世界：描画（three.js）と物理（Rapier）。
 * ドル箱は「固定」の剛体で、傾けている間だけ「キネマティック」にして動かす。
 * 落ち着いたメダルはドル箱の剛体にくっつけて固定にする（数千枚でも軽く動かすため）。
 */
export class Game {
  constructor(RAPIER, canvas) {
    this.R = RAPIER;
    this.canvas = canvas;
    this.quality = isMobile ? 'low' : 'high';
    this.boxColor = localStorage.getItem('km_boxcolor') || 'red';
    this.medal = localStorage.getItem('km_medal') || 'silver';
    if (!MEDAL_PALETTES[this.medal]) this.medal = 'silver';
    this.boxType = 'normal';
    this.snap = localStorage.getItem('km_snap') !== '0';
    // 外へ知らせる（main.js が音・振動・画面で出す）
    this.onCreak = null; // 壁がミシッ（強さ 0〜1）
    this.onWarn = null; // こぼれそう（山のすそからすべり出したメダルがある）
    this.initRender();
    this.initScene();
    this.initPhysics();
    this.reset();
  }

  /* ================= 描画 ================= */
  initRender() {
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.75 : 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = r;
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.5, 400);
  }

  initScene() {
    const scene = new THREE.Scene();
    this.scene = scene;
    scene.background = makeBackgroundTexture();
    scene.environment = makeHallEnvironment(this.renderer);
    scene.environmentIntensity = 1.0;

    const hemi = new THREE.HemisphereLight(0xfff2e0, 0x201820, 0.35);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4e6, 2.4);
    sun.position.set(-14, 46, 22);
    sun.castShadow = true;
    const sm = isMobile ? 1024 : 2048;
    sun.shadow.mapSize.set(sm, sm);
    const sc = sun.shadow.camera;
    sc.left = -26; sc.right = 26; sc.top = 22; sc.bottom = -22; sc.near = 5; sc.far = 110;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.035;
    sun.shadow.radius = 3;
    scene.add(sun);
    scene.add(sun.target);
    this.sun = sun;
    const rim = new THREE.DirectionalLight(0xb0c8ff, 0.6);
    rim.position.set(20, 18, -30);
    scene.add(rim);

    // テーブル
    const tt = makeTableTexture();
    const tableMat = new THREE.MeshStandardMaterial({ map: tt, roughness: 0.55, metalness: 0.0, envMapIntensity: 0.5 });
    // ホールの台のランプが机に映る色の光（ゆっくり明滅する）
    this.hall = addHallGlow(tableMat);
    const table = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), tableMat);
    table.rotation.x = -Math.PI / 2;
    table.position.y = TABLE_Y;
    table.receiveShadow = true;
    scene.add(table);

    // メダル
    this.coinGeo = makeCoinGeometry(isMobile ? 26 : 40);
    this.coinTex = isMobile ? 512 : 1024;
    this.coinMats = makeCoinMaterials(this.coinTex, this.medal);

    // ドル箱
    this.boxGroup = new THREE.Group();
    scene.add(this.boxGroup);
    this.boxFlex = makeBoxFlex(FLEX.panels);
    this.boxMesh = makeBoxMesh(this.boxColor, this.boxFlex);
    this.boxGroup.add(this.boxMesh);

    // 固定されたメダル（箱と一緒に動く）と、動いているメダル
    this.frozenCap = 3000;
    this.frozenMesh = this.makeInstanced(this.frozenCap);
    this.boxGroup.add(this.frozenMesh);
    this.dynMesh = this.makeInstanced(800);
    scene.add(this.dynMesh);
    this.flyMesh = this.makeInstanced(400);
    scene.add(this.flyMesh);

    // つまんだメダルと指
    this.hand = new THREE.Group();
    scene.add(this.hand);
    this.heldMesh = this.makeInstanced(16);
    this.hand.add(this.heldMesh);
    const f = makeFingers();
    this.fingers = f.fingers;
    this.fingerGroup = f.group;
    scene.add(f.group);
    this.hand.visible = false;
    f.group.visible = false;

    // 補給の山（無限に補給される飾り）
    this.heap = makeSupplyHeap(this.coinGeo, this.coinMats, isMobile ? 160 : 260);
    this.heap.position.set(-27, 0, -10);
    scene.add(this.heap);

    // 計数機
    this.counter = makeCounter();
    scene.add(this.counter.group);
  }

  makeInstanced(cap) {
    const m = new THREE.InstancedMesh(this.coinGeo, this.coinMats, cap);
    m.count = 0;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    return m;
  }

  setBoxColor(key, save = true) {
    this.boxColor = key;
    if (save) localStorage.setItem('km_boxcolor', key);
    this.boxGroup.remove(this.boxMesh);
    this.boxMesh.geometry.dispose();
    this.boxMesh.material.dispose();
    this.boxMesh = makeBoxMesh(key, this.boxFlex);
    this.boxGroup.add(this.boxMesh);
  }

  /** メダルの色（銀・金…）を変える。すべてのメダルが同じ材質の配列を使っているので、中身を入れ替える */
  setMedal(key) {
    if (!MEDAL_PALETTES[key]) return;
    this.medal = key;
    localStorage.setItem('km_medal', key);
    const next = makeCoinMaterials(this.coinTex, key);
    this.coinMats.forEach((m, i) => {
      for (const t of ['map', 'normalMap', 'roughnessMap']) if (m[t]) m[t].dispose();
      m.dispose();
      this.coinMats[i] = next[i];
    });
  }

  /**
   * 箱の種類（大きさ）を変える。メダルがないとき（reset の後）に呼ぶ。
   * 物理の箱と壁の板を作り直し、見た目の箱も作り直す。
   */
  setBoxType(key) {
    const t = BOX_TYPES[key] || BOX_TYPES.normal;
    if (this.boxType === key) return;
    this.boxType = BOX_TYPES[key] ? key : 'normal';
    const w = this.world;
    for (const h of this.boxHandles) {
      const c = w.getCollider(h);
      if (c && c.parent() && c.parent().handle === this.boxBody.handle) w.removeCollider(c, false);
    }
    for (const p of this.panels) w.removeRigidBody(p.body);
    this.boxHandles.clear();
    Object.assign(BOX, { inL: t.inL, inW: t.inW, botL: t.botL, botW: t.botW, depth: t.depth });
    this.buildBoxColliders();
    this.resetPanels();
    this.setBoxColor(this.boxColor, false);
    this._gapCache = null;
    this._narrowCache = null;
  }

  /** この箱にだいたい何枚入るか */
  get capacity() {
    return boxCapacity(BOX);
  }

  resize(w, h) {
    // canvas の大きさを入れ直すと、同じ大きさでも描いた絵が消えて一瞬まっ黒になるので、変わらないときは何もしない
    if (w === this.viewW && h === this.viewH) return false;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewW = w;
    this.viewH = h;
    return true;
  }

  /* ================= 物理 ================= */
  initPhysics() {
    const R = this.R;
    const world = new R.World({ x: 0, y: -PHYS.gravity, z: 0 });
    world.lengthUnit = PHYS.lengthUnit;
    world.timestep = PHYS.dt;
    world.integrationParameters.contact_natural_frequency = PHYS.contactHz;
    this.world = world;
    this.eq = new R.EventQueue(true);

    const table = world.createRigidBody(R.RigidBodyDesc.fixed());
    this.tableCol = world.createCollider(R.ColliderDesc.cuboid(300, 1, 300).setTranslation(0, TABLE_Y - 1, 0).setFriction(0.5).setCollisionGroups(GROUP_BOX), table);

    this.boxBody = world.createRigidBody(R.RigidBodyDesc.fixed());
    this.boxHandles = new Set();
    this.buildBoxColliders();
    this.coinMass = COIN.DENSITY * Math.PI * COIN.R * COIN.R * COIN.HT * 2;
  }

  buildBoxColliders() {
    const R = this.R, B = BOX, w = this.world, body = this.boxBody;
    const add = (desc, to = body) => { const c = w.createCollider(desc.setFriction(B.friction).setRestitution(0.05).setCollisionGroups(to === body ? GROUP_BOX : GROUP_PANEL), to); this.boxHandles.add(c.handle); };
    const quat = (ax, ay, az, a) => { const s = Math.sin(a / 2); return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(a / 2) }; };
    // 底
    add(R.ColliderDesc.cuboid(B.botL / 2 + B.wall + 0.5, B.floor / 2, B.botW / 2 + B.wall + 0.5).setTranslation(0, -B.floor / 2, 0));
    // 長さ方向の端の壁（テーパー）
    const aL = Math.atan2((B.inL - B.botL) / 2, B.depth), sL = B.depth / Math.cos(aL);
    for (const s of [1, -1]) {
      const mx = (s * (B.botL + B.inL)) / 4, my = B.depth / 2;
      const nx = s * Math.cos(aL), ny = -Math.sin(aL);
      add(R.ColliderDesc.cuboid(B.wall / 2, sL / 2, B.inW / 2 + B.wall + 0.6).setTranslation(mx + (nx * B.wall) / 2, my + (ny * B.wall) / 2, 0).setRotation(quat(0, 0, 1, -s * aL)));
    }
    // 長い壁（テーパー）：たわむように FLEX.panels 枚の板に分け、底の縁を軸にばねで箱につなぐ
    const aW = Math.atan2((B.inW - B.botW) / 2, B.depth), sW = B.depth / Math.cos(aW);
    const NP = FLEX.panels, L0 = B.inL / 2 + B.wall + 0.6, seg = (2 * L0) / NP;
    const thMax = FLEX.maxTop / B.depth;
    this.panels = [];
    for (const s of [1, -1]) {
      const mz = (s * (B.botW + B.inW)) / 4, my = B.depth / 2;
      const nz = s * Math.cos(aW), ny = -Math.sin(aW);
      for (let i = 0; i < NP; i++) {
        const xa = -L0 + i * seg, xb = xa + seg, xc = (xa + xb) / 2;
        const pb = w.createRigidBody(R.RigidBodyDesc.dynamic().setCanSleep(true).setGravityScale(0));
        // 板どうしは少し重ねる（すき間にメダルの縁が引っかからないように）
        add(R.ColliderDesc.cuboid(seg / 2 + 0.05, sW / 2, B.wall / 2).setDensity(FLEX.density).setTranslation(xc, my + (ny * B.wall) / 2, mz + (nz * B.wall) / 2).setRotation(quat(1, 0, 0, s * aW)), pb);
        // 上端のつば（板といっしょに動く）
        const fa = Math.max(xa, -B.inL / 2), fb = Math.min(xb, B.inL / 2);
        if (fb > fa) add(R.ColliderDesc.cuboid((fb - fa) / 2, B.flangeT / 2, B.flange / 2).setDensity(FLEX.density).setTranslation((fa + fb) / 2, B.depth - B.flangeT / 2, s * (B.inW / 2 + B.flange / 2)), pb);
        // 角に近いほど、端の壁に支えられて硬い
        const u = Math.min(1, Math.abs(xc) / (B.inL / 2));
        const k = FLEX.k / (0.25 + 0.75 * Math.cos((u * Math.PI) / 2) ** 2);
        // 板の固有振動数を FLEX.hz に下げる重さ（見かけの重さ。自分の重さでは傾かない）
        const I = k / (2 * Math.PI * FLEX.hz) ** 2;
        pb.setAdditionalMass(Math.max(0, (3 * I) / (B.depth * B.depth) - pb.mass()), true);
        const hinge = { x: xc, y: 0, z: (s * B.botW) / 2 };
        const j = w.createImpulseJoint(R.JointData.revolute(hinge, hinge, { x: 1, y: 0, z: 0 }), body, pb, true);
        j.setContactsEnabled(false);
        j.configureMotorModel(R.MotorModel.ForceBased);
        const c = FLEX.damping * 2 * Math.sqrt(k * I);
        j.configureMotorPosition(0, k, c);
        // x 軸まわりに +θ で +z 側へ開く。外へだけ開く（内へは中のメダルが支える）
        if (s > 0) j.setLimits(0, thMax); else j.setLimits(-thMax, 0);
        this.panels.push({ body: pb, joint: j, side: s, xc, k, c, hold: 0, rest: 0 });
        this.boxFlex.uFlexX.value[i] = xc;
      }
    }
    // 四隅の丸み（面取り）
    const r = B.cornerR;
    for (const sx of [1, -1]) for (const sz of [1, -1]) {
      const hx = (sx * (B.botL + B.inL)) / 4, hz = (sz * (B.botW + B.inW)) / 4;
      const cx = hx - sx * r, cz = hz - sz * r;
      const mx = cx + (sx * r) / Math.SQRT2, mz = cz + (sz * r) / Math.SQRT2;
      add(R.ColliderDesc.cuboid(0.5, B.depth / 2, 0.5).setTranslation(mx + (sx * 0.5) / Math.SQRT2, B.depth / 2, mz + (sz * 0.5) / Math.SQRT2).setRotation(quat(0, 1, 0, Math.PI / 4)));
    }
    // 上端のつば（短い辺＝持ち手。長い辺のつばは壁の板についている）
    for (const s of [1, -1]) {
      add(R.ColliderDesc.cuboid(B.flangeEnd / 2, B.flangeT / 2, B.inW / 2 + B.flange).setTranslation(s * (B.inL / 2 + B.flangeEnd / 2), B.depth - B.flangeT / 2, 0));
    }
  }

  /** 壁の板が外へ開いている角度（ラジアン、外向きが +） */
  panelAngle(p) {
    const r = p.body.rotation();
    const q = _q.set(r.x, r.y, r.z, r.w).premultiply(this.boxQinv);
    return p.side * 2 * Math.atan2(q.x, q.w);
  }

  /**
   * 壁の板は、近くで動いているメダルがなく、板も止まっていれば眠らせる（固定したメダルとの接触の計算を省く）。
   * 動いているメダルが触れれば、物理エンジンが自動で起こす。箱を傾けている間は起きたまま。
   */
  sleepPanels() {
    if (this.boxBody.bodyType() !== this.R.RigidBodyType.Fixed) return;
    const near = new Array(this.panels.length).fill(false);
    const seg = this.panels.length > 1 ? Math.abs(this.panels[1].xc - this.panels[0].xc) : BOX.inL;
    for (const c of this.dyn) {
      if (c.spilled) continue;
      const t = c.body.translation();
      _v.set(t.x, t.y, t.z).applyMatrix4(this.boxInv);
      if (Math.abs(_v.z) < BOX.inW / 2 - 3) continue;
      this.panels.forEach((p, i) => { if (p.side * _v.z > 0 && Math.abs(_v.x - p.xc) < seg / 2 + 3) near[i] = true; });
    }
    this.panels.forEach((p, i) => {
      if (near[i] || p.body.isSleeping()) return;
      const w = p.body.angvel();
      if (Math.hypot(w.x, w.y, w.z) < 0.02) p.body.sleep();
    });
  }

  /**
   * 固定したメダルが壁の板より外へはみ出さないよう、板ごとに「これより内側へは戻れない角度」を関節の止めにする。
   * 固定したメダルは動かないので、板を押し返されても内へ戻れない（実物でも、詰まったメダルが壁を押し広げたまま支える）。
   */
  updatePanelHolds() {
    this.holdDirty = false;
    const B = BOX, n = this.panels.length;
    if (!n) return;
    const holds = new Array(n).fill(0);
    const load = new Array(n).fill(0); // 固まった山が壁を押す力のモーメント（Σ y²）
    const seg = n / 2 > 1 ? Math.abs(this.panels[1].xc - this.panels[0].xc) : B.inL;
    const tanW = (B.inW - B.botW) / 2 / B.depth;
    const thMax = FLEX.maxTop / B.depth;
    const sp = new THREE.Vector3();
    for (const c of this.frozen) {
      const p = c.local.p;
      const s = p.z > 0 ? 1 : -1;
      // 山の重さで壁を横に押す力（土圧）：壁から FLEX.zone 以内の柱にあるメダル 1 枚が、
      // その高さより下の壁を K·mg/(zone·長さ) の圧力で押す → ちょうつがいまわりのモーメントは K·mg·y²/(2·zone)
      const yc = Math.min(Math.max(p.y, 0), B.depth);
      const dw = B.botW / 2 + tanW * yc - s * p.z;
      if (dw < FLEX.zone) {
        let bi = -1, bd = 1e9;
        this.panels.forEach((pn, i) => { const d = Math.abs(p.x - pn.xc); if (pn.side === s && d < bd) { bd = d; bi = i; } });
        if (bi >= 0) load[bi] += yc * yc;
      }
      if (Math.abs(p.z) < B.botW / 2 - COIN.R - 0.3) continue;
      // 壁の向きにいちばん出っぱった所（円板の縁）
      const a = _d.set(0, 1, 0).applyQuaternion(c.local.q);
      const ad = a.z * s;
      let ux = -a.x * ad, uy = -a.y * ad, uz = s - a.z * ad;
      const ul = Math.hypot(ux, uy, uz);
      if (ul > 1e-4) { ux /= ul; uy /= ul; uz /= ul; } else { ux = uy = uz = 0; }
      const k = COIN.HT * Math.sign(ad);
      sp.set(p.x + COIN.R * ux + k * a.x, p.y + COIN.R * uy + k * a.y, p.z + COIN.R * uz + k * a.z);
      // 接触のやわらかさで 0.数mm めり込んで固まったものは数えない（数えると、
      // ちょうつがいに近い下の段のわずかなめり込みが大きな角度になって、壁が開きっぱなしになる）
      const prot = s * sp.z - (B.botW / 2 + tanW * Math.max(0, sp.y)) - FLEX.slack;
      if (prot <= 0) continue;
      const th = prot / Math.max(1.5, sp.y);
      this.panels.forEach((pn, i) => { if (pn.side === s && Math.abs(sp.x - pn.xc) < seg / 2 + 0.3 && th > holds[i]) holds[i] = th; });
    }
    const m = (FLEX.lateral * this.coinMass * PHYS.gravity) / (2 * FLEX.zone);
    this.panels.forEach((pn, i) => {
      // 山に押されて落ち着く角度（ばねの戻る先）
      const rest = Math.min((m * load[i]) / pn.k, thMax);
      if (Math.abs(rest - pn.rest) > 1e-5) {
        pn.rest = rest;
        pn.joint.configureMotorPosition(pn.side * rest, pn.k, pn.c);
        pn.body.wakeUp();
      }
      const h = Math.min(holds[i], thMax);
      if (Math.abs(h - pn.hold) < 1e-5) return;
      pn.hold = h;
      if (pn.side > 0) pn.joint.setLimits(h, thMax);
      else pn.joint.setLimits(-thMax, -h);
      pn.body.wakeUp();
    });
  }

  /** 壁の板を、まっすぐな元の位置に戻す */
  resetPanels() {
    for (const p of this.panels) {
      p.body.setTranslation(this.boxPos, true);
      p.body.setRotation(this.boxQuat, true);
      p.body.setLinvel(_ZERO, true);
      p.body.setAngvel(_ZERO, true);
    }
    // 止めも外す（まっすぐから開く上限まで）
    const thMax = FLEX.maxTop / BOX.depth;
    for (const pn of this.panels) {
      pn.hold = 0;
      pn.rest = 0;
      pn.joint.configureMotorPosition(0, pn.k, pn.c);
      if (pn.side > 0) pn.joint.setLimits(0, thMax);
      else pn.joint.setLimits(-thMax, 0);
    }
    this.holdDirty = false;
  }

  coinDesc() {
    // 摩擦は接する 2 つの小さい方を使う（トントンでメダルの摩擦を下げたとき、箱の底の上でもすべるように）
    return this.R.ColliderDesc.cylinder(COIN.HT, COIN.R).setDensity(COIN.DENSITY).setFriction(COIN.FRICTION).setFrictionCombineRule(this.R.CoefficientCombineRule.Min).setRestitution(COIN.RESTITUTION);
  }

  /* ================= 状態のリセット ================= */
  reset() {
    // 物理のメダルを全部消す
    if (this.coins) {
      for (const c of this.coins) {
        if (c.body) this.world.removeRigidBody(c.body);
      }
    }
    for (const ch of this.chunks || []) this.world.removeRigidBody(ch.body);
    this.chunks = [];
    if (this.boxBody.bodyType() !== this.R.RigidBodyType.Fixed) this.boxBody.setBodyType(this.R.RigidBodyType.Fixed, true);
    this.boxBody.setTranslation({ x: 0, y: 0, z: 0 }, true);
    this.boxBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.boxQinv = new THREE.Quaternion();
    this.boxPos = new THREE.Vector3();
    this.boxQuat = new THREE.Quaternion();
    this.resetPanels();
    this.coins = [];
    this.dyn = [];
    this.frozen = [];
    this.flying = [];
    this.byHandle = new Map();
    this.dynMesh.count = 0;
    this.frozenMesh.count = 0;
    this.flyMesh.count = 0;
    this.tilt = { x: 0, z: 0 };
    this.tiltTarget = { x: 0, z: 0 };
    this.boxPos = new THREE.Vector3();
    this.boxQuat = new THREE.Quaternion();
    this.boxMatrix = new THREE.Matrix4();
    this.boxInv = new THREE.Matrix4();
    this.boxQinv = new THREE.Quaternion();
    this.boxMoving = 0;
    this.boxBump = 0;
    this.updateBoxPose();
    this.boxGroup.position.set(0, 0, 0);
    this.boxGroup.quaternion.identity();
    this.acc = 0;
    this.spilled = 0;
    this.spillEvent = null;
    this.time = 0;
    this.pinchCount = 0;
    this.coinsPlaced = 0;
    this.lastPlaced = null;
    this.press = null;
    this.held = { n: 10, tilt: 90, yaw: 0, ax: -BOX.inL / 2 + 3, az: 0, y: 3, visible: true, lift: 0 };
    this.hoverLocalY = BOX.depth * 0.5;
    this.lastSoundTime = 0;
    this.soundBudget = 0;
    this.counter.draw(0);
    this.counter.receiptPivot.visible = false;
    this.counter.receiptPivot.scale.y = 0.001;
    this.slowmo = 1;
    this.stats = { tonton: 0, press: 0 };
    this.creakTop = 0;
    this.creakCool = 0;
    this.warnCool = 0;
  }

  /* ================= ドル箱の姿勢 ================= */
  poseFor(tx, tz, outPos, outQuat) {
    outQuat.setFromEuler(new THREE.Euler(tx * D2R, 0, tz * D2R, 'XYZ'));
    let minY = Infinity;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      _v.set(sx * (BOX.botL / 2 + BOX.wall), BOX.bottomY, sz * (BOX.botW / 2 + BOX.wall)).applyQuaternion(outQuat);
      minY = Math.min(minY, _v.y);
    }
    outPos.set(0, TABLE_Y - minY, 0);
  }

  updateBoxPose() {
    this.poseFor(this.tilt.x, this.tilt.z, this.boxPos, this.boxQuat);
    this.boxMatrix.compose(this.boxPos, this.boxQuat, _s);
    this.boxInv.copy(this.boxMatrix).invert();
    this.boxQinv.copy(this.boxQuat).invert();
  }

  setTiltTarget(x, z) {
    this.tiltTarget.x = THREE.MathUtils.clamp(x, -TILT_MAX, TILT_MAX);
    this.tiltTarget.z = THREE.MathUtils.clamp(z, -TILT_MAX, TILT_MAX);
  }

  /** ドル箱と、固定したメダルの入れ物（いっしょに動く） */
  boxBodies() {
    return [this.boxBody, ...this.chunks.map((c) => c.body)];
  }

  /**
   * 固定したメダルをくっつける剛体。1 つの剛体にコライダーが何千もあると、くっつけるたびに
   * 全部の位置が更新されて重くなるので、200 枚ずつの入れ物に分ける（箱と同じ姿勢で、いっしょに動く）。
   */
  chunkFor() {
    let ch = this.chunks.find((c) => c.n < 200);
    if (!ch) {
      const R = this.R;
      const body = this.world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(this.boxPos.x, this.boxPos.y, this.boxPos.z).setRotation(this.boxQuat));
      ch = { body, n: 0 };
      this.chunks.push(ch);
    }
    return ch;
  }

  /**
   * 箱を傾け始めたとき：立てた・斜めのメダルは固定を外して、転がったり倒れたりできるようにする。
   * 平らに置いたメダルは 15° ではすべらないので固定のまま。重くならないよう、山の上の方・新しく置いたものから。
   */
  loosenForTilt() {
    const cap = Math.max(0, 70 - this.dyn.length);
    if (!cap || !this.frozen.length) return;
    let top = -Infinity;
    for (const c of this.frozen) top = Math.max(top, c.local.p.y);
    const cand = [];
    for (const c of this.frozen) {
      if (c.local.p.y < top - 3.2) continue;
      const ay = Math.abs(_d.set(0, 1, 0).applyQuaternion(c.local.q).y);
      if (ay > 0.8) continue;
      cand.push(c);
    }
    cand.sort((a, b) => b.order - a.order);
    for (const c of cand.slice(0, cap)) this.unfreeze(c);
  }

  stepTilt(dt) {
    const rate = 18 * dt;
    const dx = this.tiltTarget.x - this.tilt.x, dz = this.tiltTarget.z - this.tilt.z;
    const R = this.R;
    if (Math.abs(dx) > 1e-4 || Math.abs(dz) > 1e-4) {
      this.tilt.x += THREE.MathUtils.clamp(dx, -rate, rate);
      this.tilt.z += THREE.MathUtils.clamp(dz, -rate, rate);
      const bodies = this.boxBodies();
      if (this.boxBody.bodyType() !== R.RigidBodyType.KinematicPositionBased) {
        for (const b of bodies) b.setBodyType(R.RigidBodyType.KinematicPositionBased, true);
        this.loosenForTilt();
        for (const c of this.dyn) c.body.wakeUp();
      }
      this.updateBoxPose();
      for (const b of bodies) {
        b.setNextKinematicTranslation(this.boxPos);
        b.setNextKinematicRotation(this.boxQuat);
      }
      for (const p of this.panels) p.body.wakeUp();
      this.boxMoving = 0.25;
    } else if (this.boxMoving > 0) {
      this.boxMoving -= dt;
      if (this.boxMoving <= 0 && this.boxBody.bodyType() !== R.RigidBodyType.Fixed) {
        for (const b of this.boxBodies()) {
          b.setBodyType(R.RigidBodyType.Fixed, true);
          b.setTranslation(this.boxPos, true);
          b.setRotation(this.boxQuat, true);
        }
        for (const c of this.dyn) c.body.wakeUp();
      }
    }
  }

  /* ================= つまんだメダル ================= */
  heldLocalQuat(out = new THREE.Quaternion()) {
    const h = this.held;
    const qz = _q.setFromAxisAngle(_v.set(0, 0, 1), -h.tilt * D2R);
    out.setFromAxisAngle(new THREE.Vector3(0, 1, 0), h.yaw * D2R).multiply(qz);
    return out;
  }

  heldHalf() {
    return this.held.n * COIN.HT + ((this.held.n - 1) * COIN.GAP) / 2;
  }

  /** つまんだメダルが箱の内側に収まるように、狙う位置を制限する */
  clampAim() {
    const h = this.held;
    const ql = this.heldLocalQuat();
    const a = new THREE.Vector3(0, 1, 0).applyQuaternion(ql);
    const half = this.heldHalf();
    const ex = COIN.R * Math.sqrt(Math.max(0, 1 - a.x * a.x)) + half * Math.abs(a.x);
    const ez = COIN.R * Math.sqrt(Math.max(0, 1 - a.z * a.z)) + half * Math.abs(a.z);
    const ey = COIN.R * Math.sqrt(Math.max(0, 1 - a.y * a.y)) + half * Math.abs(a.y);
    // 壁は下ほど内側に入っている（テーパー）ので、メダルが下りる高さでの内寸で制限する
    const yb = THREE.MathUtils.clamp(((this.hoverLocalY ?? 0) - ey) / BOX.depth, 0, 1);
    const hl = BOX.botL / 2 + ((BOX.inL - BOX.botL) / 2) * yb;
    const hw = BOX.botW / 2 + ((BOX.inW - BOX.botW) / 2) * yb;
    const lx = hl - ex - 0.1, lz = hw - ez - 0.1;
    h.ax = THREE.MathUtils.clamp(h.ax, -lx, lx);
    h.az = THREE.MathUtils.clamp(h.az, -lz, lz);
    this.aimLimit = { lx, lz };
  }

  /**
   * 狙った所のすぐ近く（ころの向きに ±1.2cm、横に ±0.9cm）で、0.5cm 以上低く置ける所を探す。
   * 狙いも箱の中身も変わっていなければ前の結果を使い回す（シェイプキャストは 1 回 0.1ms ほどかかる）。
   */
  findLowerSpot(start, qw, down, upB, dirH, shape, toi, dt) {
    const h = this.held;
    const q = this.boxQuat;
    const key = [h.ax, h.az, h.tilt, h.yaw].map((x) => x.toFixed(2)).join() + `|${h.n}|${q.x.toFixed(3)},${q.z.toFixed(3)}|${this.coins.length}|${this.frozen.length}`;
    const tmp = new THREE.Vector3();
    const costAt = (off) => {
      tmp.copy(start).add(off);
      const hh = this.world.castShape(tmp, qw, down, shape, 0.0, 80, true);
      const t2 = hh ? hh.time_of_impact : 80;
      // 低いほど良いが、遠くへずらすほど損（1cm ずらすなら 0.6cm 以上低いこと）
      return { cost: -t2 + 0.6 * off.length(), toi: t2, off };
    };
    const c = this._gapCache;
    if (c && c.key === key && c.age < 0.25) {
      c.age += dt;
      if (!c.off) return null;
      const r = costAt(c.off);
      return r.cost < -toi - 0.5 ? r : null;
    }
    const u = dirH.length() > 0.45 ? dirH.clone().normalize() : new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const v = new THREE.Vector3().crossVectors(upB, u).normalize();
    const lim = this.aimLimit || { lx: 0, lz: 0 };
    const uL = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const vL = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    let best = null;
    for (const [su, sv] of GAP_PROBES) {
      const off = u.clone().multiplyScalar(su).addScaledVector(v, sv);
      // 箱の内側に収まる範囲だけ
      if (Math.abs(h.ax + off.dot(uL)) > lim.lx || Math.abs(h.az + off.dot(vL)) > lim.lz) continue;
      const r = costAt(off);
      if (!best || r.cost < best.cost) best = r;
    }
    const ok = best && best.cost < -toi - 0.5 ? best : null;
    this._gapCache = { key, age: 0, off: ok ? ok.off : null };
    return ok;
  }

  /** 真上から下ろしていき、最初に何かに当たる高さのすぐ上で止める */
  updateHeld(dt) {
    const h = this.held;
    this.clampAim();
    const R = this.R;
    const ql = this.heldLocalQuat();
    const qw = this.boxQuat.clone().multiply(ql);
    const half = this.heldHalf();
    const start = new THREE.Vector3(h.ax, BOX.depth + 22, h.az).applyMatrix4(this.boxMatrix);
    const shape = new R.Cylinder(half + 0.01, COIN.R + 0.01);
    // 箱の底に垂直な向きに下ろす（箱を傾けていても、狙った所の真上から）
    const down = new THREE.Vector3(0, -1, 0).applyQuaternion(this.boxQuat);
    const hit = this.world.castShape(start, qw, down, shape, 0.0, 80, true);
    const toi = hit ? hit.time_of_impact : 80;
    const target = start.clone().addScaledVector(down, toi - 0.04);
    // ぴったり寄せ：ころ（立てた・斜めのメダル）は、近くの列や壁に横からくっつける
    h.snapped = false;
    if (this.snap) {
      const upB = down.clone().negate();
      const axisW = new THREE.Vector3(0, 1, 0).applyQuaternion(qw);
      const dirH = axisW.clone().projectOnPlane(upB);
      // まず、となりのころに半分乗り上げるような所なら、近くの低いすき間へずらす
      const gap = this.findLowerSpot(start, qw, down, upB, dirH, shape, toi, dt);
      if (gap) {
        target.copy(start).add(gap.off).addScaledVector(down, gap.toi - 0.04);
        h.snapped = true;
      }
      if (dirH.length() > 0.45) {
        dirH.normalize();
        const from = target.clone().addScaledVector(upB, 0.05);
        let best = null;
        for (const sgn of [1, -1]) {
          const d = dirH.clone().multiplyScalar(sgn);
          const hh = this.world.castShape(from, qw, d, shape, 0, 1.1, true);
          if (hh && hh.time_of_impact > 0.002 && (!best || hh.time_of_impact < best.toi)) best = { toi: hh.time_of_impact, d };
        }
        if (best) {
          const moved = from.addScaledVector(best.d, best.toi - 0.015).addScaledVector(upB, 0.4);
          const h2 = this.world.castShape(moved, qw, down, shape, 0, 4, true);
          if (h2 && h2.time_of_impact > 0.001) {
            target.copy(moved).addScaledVector(down, h2.time_of_impact - 0.04);
            h.snapped = true;
          }
        }
      }
    }
    // 指で持ち上げている高さ（置いた直後は上から降りてくる）
    h.lift = Math.max(0, h.lift - dt * 28);
    const pos = target.clone().addScaledVector(down, -h.lift);
    h.worldPos = target;
    h.worldQuat = qw;
    const tl = target.clone().applyMatrix4(this.boxInv);
    this.hoverLocalY = tl.y;
    // 置こうとしている所が山のすそより外（崩れる）なら知らせる：両端のメダルで調べる
    {
      const a = new THREE.Vector3(0, 1, 0).applyQuaternion(ql).multiplyScalar(half - COIN.HT);
      h.unsafe = this.unsupportedDir(tl.clone().add(a), _d) || this.unsupportedDir(tl.clone().sub(a), _d);
    }
    // 押し込めそうな所か：少し薄いメダルなら 0.5cm 以上深く入る（すき間がほんの少しせまいだけ）
    h.pressable = this.narrowGapBelow(start, qw, down, half, target, dt);

    // 押し込んでいる間は、次のメダルはまだつままない（指は押しているメダルの上）
    if (this.press) {
      h.lift = Math.max(h.lift, 7);
      this.hand.visible = false;
      this.poseFingerPress();
      return;
    }
    // 見た目
    this.hand.position.copy(pos);
    this.hand.quaternion.copy(qw);
    this.hand.visible = h.visible;
    const n = h.n;
    for (let i = 0; i < n; i++) {
      const o = (i - (n - 1) / 2) * (2 * COIN.HT + COIN.GAP);
      _m.compose(_p.set(0, o, 0), _q.identity(), _s);
      this.heldMesh.setMatrixAt(i, _m);
      const b = 0.93 + ((i * 37) % 7) * 0.01;
      if (h.unsafe) this.heldMesh.setColorAt(i, _c.setRGB(b, b * 0.32, b * 0.28));
      else this.heldMesh.setColorAt(i, _c.setScalar(b));
    }
    this.heldMesh.count = n;
    this.heldMesh.instanceMatrix.needsUpdate = true;
    if (this.heldMesh.instanceColor) this.heldMesh.instanceColor.needsUpdate = true;
    // 指：ころ（棒状）なら両端の面を、平らな山なら左右の縁をつまむ
    const axisW = new THREE.Vector3(0, 1, 0).applyQuaternion(qw);
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion).setY(0).normalize();
    let grip, reach;
    if (Math.abs(axisW.y) < 0.8) {
      grip = axisW.clone();
      if (grip.dot(camRight) < 0) grip.negate();
      reach = half + 0.02;
    } else {
      grip = camRight.clone();
      reach = COIN.R + 0.02;
    }
    const up = new THREE.Vector3(0, 1, 0);
    this.fingerGroup.visible = h.visible;
    this.fingers[0].visible = true;
    this.fingers.forEach((f, k) => {
      const s = k ? 1 : -1;
      const g = grip.clone().multiplyScalar(s);
      f.position.copy(pos).addScaledVector(g, reach);
      const outH = g.clone().setY(0);
      if (outH.lengthSq() < 1e-4) outH.copy(camRight).multiplyScalar(s);
      outH.normalize();
      const z = new THREE.Vector3().crossVectors(outH, up);
      f.quaternion.setFromRotationMatrix(_m.makeBasis(outH, up, z));
    });
  }

  /**
   * 狙った所の下が「ほんの少しせまいすき間」か。厚さを片側 0.6mm 薄くした形で同じ所へ下ろしてみて、
   * 0.5cm 以上深く入るなら、押し込めば入るかもしれない。狙いと箱の中身が変わらなければ前の結果を使う。
   */
  narrowGapBelow(start, qw, down, half, target, dt) {
    const h = this.held;
    const key = [h.ax, h.az, h.tilt, h.yaw].map((x) => x.toFixed(2)).join() + `|${h.n}|${this.coins.length}|${this.frozen.length}|${target.y.toFixed(2)}`;
    const c = this._narrowCache;
    if (c && c.key === key) return c.v;
    if (c && c.age < 0.12) { c.age += dt; return c.v; }
    // 置く所（ぴったり寄せでずらした後）の真上から下ろす
    const from = target.clone().addScaledVector(down, -20);
    const thin = new this.R.Cylinder(Math.max(0.03, half - 0.06), COIN.R - 0.02);
    const hit = this.world.castShape(from, qw, down, thin, 0.0, 60, true);
    const t2 = hit ? hit.time_of_impact : 60;
    const v = t2 - 20 > 0.5 && t2 < 59;
    this._narrowCache = { key, v, age: 0 };
    return v;
  }

  /** 押し込んでいる指：人差し指の腹を、押しているメダルのてっぺんに当てる */
  poseFingerPress() {
    const pr = this.press;
    const p = new THREE.Vector3(), tp = new THREE.Vector3();
    let n = 0;
    for (const c of pr.coins) {
      if (!c.body || c.spilled) continue;
      p.add(this.coinTop(c, tp));
      n++;
    }
    if (!n) return;
    p.multiplyScalar(1 / n);
    // 指はまわりのメダルより下へは入らない（押したメダルがその下の空きへ落ちても、指は表面に残る）
    let fl = -Infinity;
    for (const f of pr.floors) fl = Math.max(fl, f);
    p.y = Math.max(p.y, fl);
    p.applyMatrix4(this.boxMatrix);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.boxQuat);
    // 指は向こう側へ伸びる（カメラから見て奥）、腹が下を向く
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).projectOnPlane(up);
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    const z = new THREE.Vector3().crossVectors(up, fwd);
    const f = this.fingers[1];
    f.position.copy(p);
    f.quaternion.setFromRotationMatrix(_m.makeBasis(up, fwd, z));
    this.fingers[0].visible = false;
    this.fingerGroup.visible = true;
  }

  /** つまんだメダルを放す */
  release() {
    const h = this.held;
    if (!h.worldPos || h.lift > 2.5) return false;
    const R = this.R;
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(h.worldQuat);
    const n = h.n;
    const thr = this.coinMass * PHYS.gravity * 1.6;
    const placed = [];
    for (let i = 0; i < n; i++) {
      const o = (i - (n - 1) / 2) * (2 * COIN.HT + COIN.GAP);
      const p = h.worldPos.clone().addScaledVector(axis, o);
      const body = this.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation(h.worldQuat).setCanSleep(true));
      const col = this.world.createCollider(this.coinDesc().setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(thr), body);
      const tint = 0.9 + Math.random() * 0.1;
      const coin = { body, collider: col, tint: new THREE.Color(tint, tint, tint * (0.975 + Math.random() * 0.025)), still: 0, age: 0, speed: 0, cool: 0, spilled: false, local: null, idx: -1, order: this.coins.length, fric: COIN.FRICTION, slipT: 0, loose: false };
      this.byHandle.set(col.handle, coin);
      this.coins.push(coin);
      this.addDyn(coin);
      placed.push(coin);
    }
    this.lastPlaced = placed;
    this.pinchCount++;
    this.coinsPlaced += n;
    // 音：ジャラッ
    audio.play('place', { gain: 0.35 + n / 30, rate: 0.95 + Math.random() * 0.1 });
    // 次をつまむ
    h.lift = 7;
    setTimeout(() => audio.play('grab', { gain: 0.45, rate: 0.95 + Math.random() * 0.1 }), 160);
    return true;
  }

  addDyn(coin) {
    coin.idx = this.dyn.length;
    this.dyn.push(coin);
    if (this.dyn.length > this.dynMesh.instanceMatrix.count) this.growMesh('dynMesh');
    this.dynMesh.setColorAt(coin.idx, coin.tint);
    this.dynMesh.instanceColor.needsUpdate = true;
  }

  removeDyn(coin) {
    const last = this.dyn.pop();
    if (last !== coin) {
      this.dyn[coin.idx] = last;
      last.idx = coin.idx;
      this.dynMesh.setColorAt(last.idx, last.tint);
      this.dynMesh.instanceColor.needsUpdate = true;
    }
    coin.idx = -1;
  }

  addFrozen(coin) {
    coin.fidx = this.frozen.length;
    this.frozen.push(coin);
    if (this.frozen.length > this.frozenMesh.instanceMatrix.count) this.growMesh('frozenMesh');
    _m.compose(coin.local.p, coin.local.q, _s);
    this.frozenMesh.setMatrixAt(coin.fidx, _m);
    this.frozenMesh.setColorAt(coin.fidx, coin.tint);
    this.frozenMesh.count = this.frozen.length;
    this.frozenMesh.instanceMatrix.needsUpdate = true;
    this.frozenMesh.instanceColor.needsUpdate = true;
  }

  removeFrozen(coin) {
    const last = this.frozen.pop();
    if (last !== coin) {
      this.frozen[coin.fidx] = last;
      last.fidx = coin.fidx;
      _m.compose(last.local.p, last.local.q, _s);
      this.frozenMesh.setMatrixAt(last.fidx, _m);
      this.frozenMesh.setColorAt(last.fidx, last.tint);
      this.frozenMesh.instanceColor.needsUpdate = true;
    }
    coin.fidx = -1;
    this.frozenMesh.count = this.frozen.length;
    this.frozenMesh.instanceMatrix.needsUpdate = true;
  }

  growMesh(key) {
    const old = this[key];
    const cap = old.instanceMatrix.count * 2;
    const m = this.makeInstanced(cap);
    m.instanceMatrix.array.set(old.instanceMatrix.array);
    m.instanceColor.array.set(old.instanceColor.array);
    m.count = old.count;
    old.parent.add(m);
    old.parent.remove(old);
    old.dispose();
    this[key] = m;
  }

  /** 落ち着いたメダルを箱にくっつけて固定する */
  freeze(coin) {
    const t = coin.body.translation(), r = coin.body.rotation();
    const p = new THREE.Vector3(t.x, t.y, t.z).applyMatrix4(this.boxInv);
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w).premultiply(this.boxQinv);
    this.byHandle.delete(coin.collider.handle);
    this.world.removeRigidBody(coin.body);
    coin.body = null;
    const ch = this.chunkFor();
    coin.collider = this.world.createCollider(this.coinDesc().setTranslation(p.x, p.y, p.z).setRotation(q).setCollisionGroups(GROUP_FROZEN), ch.body);
    if (Math.abs(p.z) > BOX.botW / 2 - FLEX.zone) this.holdDirty = true; // 壁の止め・山の押す力を数え直す
    coin.chunk = ch;
    ch.n++;
    this.byHandle.set(coin.collider.handle, coin);
    coin.local = { p, q };
    this.removeDyn(coin);
    this.addFrozen(coin);
  }

  unfreeze(coin) {
    const R = this.R;
    this.byHandle.delete(coin.collider.handle);
    this.world.removeCollider(coin.collider, false);
    if (Math.abs(coin.local.p.z) > BOX.botW / 2 - FLEX.zone) this.holdDirty = true;
    if (coin.chunk) coin.chunk.n--;
    coin.chunk = null;
    const p = coin.local.p.clone().applyMatrix4(this.boxMatrix);
    const q = coin.local.q.clone().premultiply(this.boxQuat);
    const body = this.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation(q));
    const col = this.world.createCollider(this.coinDesc().setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(this.coinMass * PHYS.gravity * 1.6), body);
    coin.body = body;
    coin.collider = col;
    coin.still = 0;
    coin.age = 0.3;
    coin.fric = COIN.FRICTION;
    coin.slipT = 0;
    coin.loose = false;
    this.byHandle.set(col.handle, coin);
    this.removeFrozen(coin);
    this.addDyn(coin);
  }

  /**
   * 押し込み：置いたばかりのメダルを指で下へ押す（pressEnd まで、最長 PRESS.maxTime 秒）。
   * まわりの固定したメダルは外して、押されたらずれたり傾いたりできるようにする。入るかどうかは物理で決まる。
   */
  pressStart() {
    if (this.press || !this.lastPlaced) return false;
    const coins = this.lastPlaced.filter((c) => c.body && !c.spilled);
    if (!coins.length) return false;
    const mine = new Set(coins);
    const tops = coins.map((c) => this.coinTop(c, new THREE.Vector3()));
    let minY = Infinity;
    for (const t of tops) minY = Math.min(minY, t.y);
    // 指先が止まる高さ：押しているメダルのてっぺんのまわり（指先の幅）にある、ほかのメダルのてっぺん。
    // それより下へは指が入らないので、まわりと同じ高さ（指先が少しへこむ分だけ下）まで押せる
    const pad2 = PRESS.pad * PRESS.pad;
    const floors = tops.map((t) => t.y - PRESS.maxDepth);
    const tp = new THREE.Vector3();
    const r2 = PRESS.radius * PRESS.radius;
    const near = [];
    const visit = (c) => {
      if (mine.has(c) || c.spilled) return;
      this.coinTop(c, tp);
      tops.forEach((t, i) => {
        if ((tp.x - t.x) ** 2 + (tp.z - t.z) ** 2 < pad2) floors[i] = Math.max(floors[i], tp.y - PRESS.squish);
      });
      // 山のすそ近く（ふちより上で、すべり出す境目に近い）メダルは、押しても動かさない（山の外側の皮）
      if (!c.body && c.local.p.y > minY - PRESS.below && this.heapMargin(c.local.p) > PRESS.edge) {
        let d2 = Infinity;
        for (const t of tops) d2 = Math.min(d2, (c.local.p.x - t.x) ** 2 + (c.local.p.z - t.z) ** 2);
        if (d2 < r2) near.push([d2, c]);
      }
    };
    for (const c of this.frozen) visit(c);
    for (const c of this.dyn) visit(c);
    // 押されてずれたり傾いたりできるよう、すぐまわりのメダルの固定を外す
    near.sort((x, y) => x[0] - y[0]);
    for (const [, c] of near.slice(0, PRESS.free)) this.unfreeze(c);
    for (const c of this.dyn) c.body.wakeUp();
    // 指先で押さえているので、押しているメダルは傾いて倒れにくい
    for (const c of coins) c.body.setAngularDamping(PRESS.hold);
    this.press = { coins, floors, t: 0, sunk: 0 };
    this.stats.press++;
    return true;
  }

  /** ふちより上の山で、すべり出す境目までの余裕（cm）。ふちより下なら Infinity */
  heapMargin(p) {
    const h = p.y - BOX.depth;
    if (h <= 0.05) return Infinity;
    return Math.min(BOX.inL / 2 - Math.abs(p.x), BOX.inW / 2 - Math.abs(p.z)) - h / HEAP_SLOPE;
  }

  /** メダルのいちばん高い所（箱の座標） */
  coinTop(c, out) {
    let q;
    if (c.body) {
      const t = c.body.translation(), r = c.body.rotation();
      out.set(t.x, t.y, t.z).applyMatrix4(this.boxInv);
      q = _q.set(r.x, r.y, r.z, r.w).premultiply(this.boxQinv);
    } else {
      out.copy(c.local.p);
      q = c.local.q;
    }
    const a = _d.set(0, 1, 0).applyQuaternion(q);
    // 円盤の面の中で、いちばん上を向いた向き
    const ux = -a.x * a.y, uy = 1 - a.y * a.y, uz = -a.z * a.y;
    const ul = Math.hypot(ux, uy, uz);
    if (ul > 1e-4) out.x += (ux / ul) * COIN.R, out.y += (uy / ul) * COIN.R, out.z += (uz / ul) * COIN.R;
    out.y += COIN.HT * Math.abs(a.y);
    return out;
  }

  /** コライダーがほかとめり込んでいる深さの最大（cm） */
  maxPenetration(col) {
    let pen = 0;
    this.world.contactPairsWith(col, (o) => {
      this.world.contactPair(col, o, (m) => {
        for (let j = 0, n = m.numContacts(); j < n; j++) pen = Math.max(pen, -m.contactDist(j));
      });
    });
    return pen;
  }

  pressEnd() {
    if (this.press) for (const c of this.press.coins) if (c.body) c.body.setAngularDamping(0);
    this.press = null;
  }

  stepPress(dt) {
    const pr = this.press;
    pr.t += dt;
    const down = _p.set(0, -1, 0).applyQuaternion(this.boxQuat);
    const k = this.coinMass * PHYS.gravity * PRESS.force * dt;
    const tp = new THREE.Vector3();
    pr.coins.forEach((c, i) => {
      if (!c.body || c.spilled) return;
      // 指先がまわりのメダルに当たる高さまで（それより下へ落ちたら、もう指は触れていない）
      if (this.coinTop(c, tp).y <= pr.floors[i]) return;
      const v = c.body.linvel();
      const vd = v.x * down.x + v.y * down.y + v.z * down.z;
      // 指先の摩擦：押さえているメダルは横へは逃げない（山のふちで押しても外へすべり出さない）
      const lx = v.x - down.x * vd, ly = v.y - down.y * vd, lz = v.z - down.z * vd;
      const lv = Math.hypot(lx, ly, lz);
      if (lv > 1e-3) {
        const j = Math.min(this.coinMass * lv, PRESS.grip * k) / lv;
        c.body.applyImpulse({ x: -lx * j, y: -ly * j, z: -lz * j }, true);
      }
      // メダルは硬いので、すき間がもう広がらない（となりとの接触がめり込みはじめる）なら、それ以上は押せない
      if (this.maxPenetration(c.collider) > PRESS.maxPen) return;
      if (vd < PRESS.maxSpeed) c.body.applyImpulse({ x: down.x * k, y: down.y * k, z: down.z * k }, true);
    });
    if (pr.t > PRESS.maxTime) this.pressEnd();
  }

  /**
   * トントン：箱を台に軽く打ちつける。表面のメダルは衝撃で少し跳ね、揺れている間はすべりやすくなるので、
   * 箱が傾いていれば低い方へ寄り、平らならすき間に落ち着く。
   */
  tonton() {
    if (this.boxBump > 0) return false;
    this.boxBump = 0.45;
    this.stats.tonton++;
    // 詰まっているほど箱は重い：跳ねは小さく、音は低く鈍くなる
    const fill = Math.min(1.2, this.inBox / this.capacity);
    this.bumpScale = 1 - 0.55 * Math.min(1, fill);
    const cap = Math.max(0, TONTON.max - this.dyn.length);
    for (const c of this.surfaceCoins(cap)) this.unfreeze(c);
    const m = this.coinMass;
    for (const c of this.dyn) {
      if (c.spilled) continue;
      c.body.applyImpulse({ x: (Math.random() - 0.5) * m * 1.5, y: m * (9 + Math.random() * 7), z: (Math.random() - 0.5) * m * 1.5 }, true);
      c.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * m * 0.3, y: 0, z: (Math.random() - 0.5) * m * 0.3 }, true);
      c.slipT = TONTON.slipTime;
      c.still = 0;
    }
    audio.play('tonton', { gain: 0.8 + 0.25 * fill, rate: 1.04 - 0.22 * Math.min(1, fill) });
    if (fill > 0.15) {
      audio.play('thud', { gain: 0.25 + 0.75 * Math.min(1, fill), rate: 1.05 - 0.15 * fill });
      audio.play('thud', { gain: 0.2 + 0.6 * Math.min(1, fill), rate: 1 - 0.15 * fill, delay: 0.16 });
    }
    return true;
  }

  /**
   * トントンで動けるメダルを最大 cap 枚選ぶ。同じ場所の上の方にあって（埋もれていない）、
   * 箱が傾いていれば坂の下の方向のどこかにすき間があるもの、平らならとなりに低い所があるもの。
   * 詰まっていて動けないメダルまで動かすと重いだけなので選ばない。
   */
  surfaceCoins(cap) {
    if (!cap || !this.frozen.length) return [];
    const cell = 1.3;
    const ix = (v) => Math.floor(v / cell);
    const tops = new Map();
    const put = (p) => {
      const k = ix(p.x) * 1000 + ix(p.z);
      if (!(tops.get(k) >= p.y)) tops.set(k, p.y);
    };
    for (const c of this.frozen) put(c.local.p);
    for (const c of this.dyn) {
      if (c.spilled) continue;
      const t = c.body.translation();
      put(_v.set(t.x, t.y, t.z).applyMatrix4(this.boxInv));
    }
    const topAt = (x, z) => tops.get(ix(x) * 1000 + ix(z)) ?? -Infinity;
    const inside = (x, z, y) => {
      const u = THREE.MathUtils.clamp(y / BOX.depth, 0, 1);
      return Math.abs(x) < BOX.botL / 2 + ((BOX.inL - BOX.botL) / 2) * u - 0.3 && Math.abs(z) < BOX.botW / 2 + ((BOX.inW - BOX.botW) / 2) * u - 0.3;
    };
    const gl = _d.set(0, -1, 0).applyQuaternion(this.boxQinv);
    const slope = Math.hypot(gl.x, gl.z);
    const tilted = slope > 0.035;
    const dx = tilted ? gl.x / slope : 0, dz = tilted ? gl.z / slope : 0;
    const cand = [];
    for (const c of this.frozen) {
      const p = c.local.p;
      if (p.y < topAt(p.x, p.z) - 1.8) continue;
      let free = false;
      if (tilted) {
        for (let k = 1; k <= 24 && !free; k++) {
          const x = p.x + dx * k * cell, z = p.z + dz * k * cell;
          if (!inside(x, z, p.y)) break;
          if (topAt(x, z) < p.y - 0.6) free = true;
        }
      } else {
        for (const [ox, oz] of NEIGHBORS8) {
          const x = p.x + ox * cell, z = p.z + oz * cell;
          if (inside(x, z, p.y) && topAt(x, z) < p.y - 0.6) { free = true; break; }
        }
      }
      if (free) cand.push(c);
    }
    // 傾いていれば坂の下の方（すき間に近い方）から：前が動けば、次のトントンで後ろも続く
    if (tilted) cand.sort((a, b) => b.local.p.x * dx + b.local.p.z * dz - (a.local.p.x * dx + a.local.p.z * dz));
    else cand.sort((a, b) => b.local.p.y - a.local.p.y || b.order - a.order);
    return cand.slice(0, cap);
  }

  /* ================= 1 フレーム ================= */
  stepPhysics(dt) {
    const t0 = performance.now();
    this.acc += dt * this.slowmo;
    let n = 0;
    if (this.holdDirty) this.updatePanelHolds();
    while (this.acc >= PHYS.dt && n < PHYS.maxSubsteps) {
      this.stepTilt(PHYS.dt);
      if (this.press) this.stepPress(PHYS.dt);
      this.world.step(this.eq);
      this.acc -= PHYS.dt;
      n++;
      this.handleEvents();
    }
    if (n === PHYS.maxSubsteps) this.acc = 0;
    this.time += dt;
    this.physMs = (this.physMs || 0) * 0.9 + (performance.now() - t0) * 0.1;
    this.physSteps = n;
  }

  handleEvents() {
    let budget = 3;
    this.eq.drainContactForceEvents((e) => {
      if (budget <= 0) return;
      const a = this.byHandle.get(e.collider1()), b = this.byHandle.get(e.collider2());
      const ca = a && a.body ? a : null, cb = b && b.body ? b : null;
      const c = ca && cb ? (ca.speed > cb.speed ? ca : cb) : ca || cb;
      if (!c || c.cool > 0) return;
      const sp = Math.max(ca ? ca.speed : 0, cb ? cb.speed : 0);
      if (sp < 2.5) return;
      const other = c === ca ? e.collider2() : e.collider1();
      const isBox = this.boxHandles.has(other) || other === this.tableCol.handle;
      const g = Math.min(1, Math.pow((sp - 2) / 45, 0.75));
      const pan = THREE.MathUtils.clamp(this.projectX(c), -0.8, 0.8);
      if (isBox) audio.play('tock', { gain: 0.25 + g * 0.6, rate: 0.9 + Math.random() * 0.2, pan });
      else if (sp > 22) audio.play('clink', { gain: 0.15 + g * 0.55, rate: 0.9 + Math.random() * 0.25, pan });
      else audio.play('chak', { gain: 0.15 + g * 0.6, rate: 0.85 + Math.random() * 0.3, pan });
      c.cool = 0.06 + Math.random() * 0.05;
      budget--;
    });
  }

  projectX(coin) {
    const t = coin.body.translation();
    _v.set(t.x, t.y, t.z).project(this.camera);
    return _v.x;
  }

  /**
   * 箱の座標 p のメダルが、ふちより上の山のすそより外にあるか。外なら、すべり落ちる向き（箱の座標）を out に入れて true。
   */
  unsupportedDir(p, out) {
    const h = p.y - BOX.depth;
    if (h <= 0.05) return false;
    const ex = BOX.inL / 2 - Math.abs(p.x), ez = BOX.inW / 2 - Math.abs(p.z);
    if (Math.min(ex, ez) >= h / HEAP_SLOPE) return false;
    if (ex < ez) out.set(Math.sign(p.x) || 1, 0, 0);
    else out.set(0, 0, Math.sign(p.z) || 1);
    return true;
  }

  /**
   * メダルの摩擦を変える。Rapier は接触ができたときの摩擦を覚えていて setFriction だけでは今の接触に効かないので、
   * コライダーを「変更あり」にして接触を作り直させる。
   */
  setCoinFriction(c, fr) {
    c.collider.setFriction(fr);
    c.collider.setTranslationWrtParent(_ZERO);
    c.fric = fr;
  }

  /** 動いているメダルの見た目の更新・固定・こぼれの判定 */
  updateCoins(dt, allowFreeze = true) {
    const dyn = this.dyn;
    const B = BOX;
    let spilledNow = null;
    let looseNow = null;
    this.warnCool -= dt;
    const canFreeze = allowFreeze && this.boxBody.bodyType() === this.R.RigidBodyType.Fixed && this.boxBump <= 0 && !this.press;
    const toFreeze = [];
    for (let i = 0; i < dyn.length; i++) {
      const c = dyn[i];
      const body = c.body;
      const t = body.translation(), r = body.rotation();
      _m.compose(_p.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _s);
      this.dynMesh.setMatrixAt(i, _m);
      const v = body.linvel(), w = body.angvel();
      c.speed = Math.hypot(v.x, v.y, v.z);
      const ws = Math.hypot(w.x, w.y, w.z);
      c.age += dt;
      c.cool -= dt;
      if (c.slipT > 0) c.slipT -= dt;
      if (!c.spilled) {
        // こぼれたか（箱の座標で判定）
        _v.set(t.x, t.y, t.z).applyMatrix4(this.boxInv);
        // ふちより上：山のすそより外にはみ出したメダルは支えがなく、外へすべり落ちる
        const loose = this.unsupportedDir(_v, _d);
        c.loose = loose;
        if (loose && c.age > 0.25 && c.speed > 1.5) looseNow = c;
        if (loose) {
          const k = this.coinMass * PHYS.gravity * 0.45 * dt;
          _d.applyQuaternion(this.boxQuat);
          body.applyImpulse({ x: _d.x * k, y: 0, z: _d.z * k }, true);
        }
        const outside = Math.abs(_v.x) > B.inL / 2 + B.flangeEnd + 0.1 || Math.abs(_v.z) > B.inW / 2 + B.flange + 0.1;
        if ((outside && _v.y < B.depth - 0.2) || _v.y < -0.6) {
          c.spilled = true;
          this.spilled++;
          spilledNow = c;
        }
      }
      // 摩擦：山のすそからはみ出した（すべり落ちる）> トントンの揺れ > ふつう
      const fr = c.loose ? 0.08 : c.slipT > 0 ? TONTON.slipFriction : COIN.FRICTION;
      if (c.fric !== fr) this.setCoinFriction(c, fr);
      if (body.isSleeping() || (c.speed < 0.6 && ws < 0.6)) c.still += dt;
      else c.still = 0;
      // ふちより上の山は、ゆっくりすべり出すこともあるので長めに見てから固定する
      const need = !c.spilled && _v.y > B.depth - 0.5 ? 0.9 : 0.45;
      if (canFreeze && !c.spilled && !c.loose && !(c.slipT > 0) && c.age > 0.4 && (c.still > need || (c.age > 8 && c.speed < 3 && ws < 3))) toFreeze.push(c);
    }
    // 動いているメダルが多すぎると重くなるので、落ち着いたものから固定する
    if (canFreeze && dyn.length - toFreeze.length > 160) {
      const rest = dyn.filter((c) => !c.spilled && !c.loose && !toFreeze.includes(c) && c.age > 0.5).sort((a, b) => a.speed - b.speed);
      for (const c of rest.slice(0, dyn.length - toFreeze.length - 160)) if (c.speed < 4) toFreeze.push(c);
    }
    this.dynMesh.count = dyn.length;
    this.dynMesh.instanceMatrix.needsUpdate = true;
    for (const c of toFreeze) this.freeze(c);
    this.sleepPanels();
    // こぼれそう：山のすそからすべり出したメダルがある（こぼれる少し前）
    if (looseNow && !spilledNow && this.warnCool <= 0 && allowFreeze) {
      this.warnCool = 1.6;
      if (this.onWarn) this.onWarn(looseNow);
    }
    // 固定で並びが変わったので書き直す
    if (toFreeze.length) {
      for (let i = 0; i < dyn.length; i++) {
        const t = dyn[i].body.translation(), r = dyn[i].body.rotation();
        _m.compose(_p.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _s);
        this.dynMesh.setMatrixAt(i, _m);
      }
      this.dynMesh.count = dyn.length;
    }
    return spilledNow;
  }

  /** 見た目のドル箱の姿勢（トントンの揺れを含む） */
  syncBoxVisual(dt) {
    let bump = 0;
    if (this.boxBump > 0) {
      this.boxBump -= dt;
      const t = 0.45 - this.boxBump;
      bump = Math.max(0, Math.sin(t * Math.PI * 9)) * 0.22 * (this.bumpScale ?? 1) * Math.exp(-t * 4);
    }
    this.boxGroup.position.copy(this.boxPos);
    this.boxGroup.position.y += bump;
    this.boxGroup.quaternion.copy(this.boxQuat);
    // 壁のたわみ（見た目）
    const f = this.boxFlex.uFlex.value;
    let top = 0, at = 0;
    this.panels.forEach((p, i) => {
      f[i] = Math.max(0, this.panelAngle(p));
      if (f[i] * BOX.depth > top) { top = f[i] * BOX.depth; at = p.xc * p.side; }
    });
    // ミシッ：壁のてっぺんが前より 0.4mm 以上外へ開いたら鳴る（戻るときは鳴らさず、基準だけゆっくり下げる）
    this.creakCool -= dt;
    if (top > this.creakTop + 0.04 && top > 0.07 && this.creakCool <= 0) {
      const k = Math.min(1, 0.35 + (top - this.creakTop) * 6);
      this.creakTop = top;
      this.creakCool = 0.3;
      if (this.onCreak) this.onCreak(k, at);
    } else if (top < this.creakTop) {
      this.creakTop = Math.max(top, this.creakTop - dt * 0.05);
    }
  }

  get inBox() {
    return this.coins.length - this.spilled;
  }

  /** ゲーム終了時：動いているメダルも箱の中のものは箱にくっつける（見た目だけ） */
  freezeAllVisual() {
    for (const c of [...this.dyn]) {
      if (c.spilled) continue;
      const t = c.body.translation(), r = c.body.rotation();
      c.local = {
        p: new THREE.Vector3(t.x, t.y, t.z).applyMatrix4(this.boxInv),
        q: new THREE.Quaternion(r.x, r.y, r.z, r.w).premultiply(this.boxQinv),
      };
      this.removeDyn(c);
      this.addFrozen(c);
    }
    for (let i = 0; i < this.dyn.length; i++) {
      const t = this.dyn[i].body.translation(), r = this.dyn[i].body.rotation();
      _m.compose(_p.set(t.x, t.y, t.z), _q.set(r.x, r.y, r.z, r.w), _s);
      this.dynMesh.setMatrixAt(i, _m);
      this.dynMesh.setColorAt(i, this.dyn[i].tint);
    }
    this.dynMesh.count = this.dyn.length;
    this.dynMesh.instanceMatrix.needsUpdate = true;
    this.dynMesh.instanceColor.needsUpdate = true;
  }

  render() {
    this.hall.update(performance.now() / 1000);
    this.renderer.render(this.scene, this.camera);
  }
}
