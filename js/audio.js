// 効果音・BGM（音はすべて tools/make-sounds.mjs で「かなでる」から作ったもの）
const FILES = {
  clink: ['clink0.wav', 'clink1.wav', 'clink2.wav', 'clink3.wav', 'clink4.wav', 'clink5.wav'],
  chak: ['chak0.wav', 'chak1.wav', 'chak2.wav', 'chak3.wav'],
  tock: ['tock0.wav', 'tock1.wav', 'tock2.wav'],
  place: ['place0.mp3', 'place1.mp3', 'place2.mp3'],
  grab: ['grab0.mp3', 'grab1.mp3'],
  tonton: ['tonton.mp3'],
  press: ['press.wav'],
  spill: ['spill.mp3'],
  pour: ['pour.mp3'],
  motor: ['motor.mp3'],
  done: ['done.mp3'],
  fanfare: ['fanfare.mp3'],
  result: ['result.mp3'],
  oops: ['oops.mp3'],
  click: ['click.wav'],
  start: ['start.mp3'],
  pinpon: ['pinpon.mp3'],
  creak: ['creak0.wav', 'creak1.wav'],
  slide: ['slide.wav'],
  thud: ['thud.wav'],
  unlock: ['unlock.mp3'],
  danger: ['danger.wav'],
  bgm: ['bgm.mp3'],
};

class Audio {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.sfxOn = localStorage.getItem('km_sfx') !== '0';
    this.bgmOn = localStorage.getItem('km_bgm') !== '0';
    this.bgmNode = null;
    this.voices = 0;
    this.loaded = false;
    this.stats = {};
  }

  /** ユーザー操作の中で呼ぶ（iOS の制限） */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      const c = this.ctx;
      this.master = c.createGain();
      this.master.gain.value = 0.9;
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 8;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.15;
      this.master.connect(comp).connect(c.destination);
      this.sfx = c.createGain();
      this.sfx.gain.value = this.sfxOn ? 1 : 0;
      this.sfx.connect(this.master);
      this.music = c.createGain();
      this.music.gain.value = this.bgmOn ? 0.55 : 0;
      this.music.connect(this.master);
      // 無音を 1 回鳴らして iOS のロックを外す
      const b = c.createBuffer(1, 1, 22050);
      const s = c.createBufferSource();
      s.buffer = b;
      s.connect(c.destination);
      s.start(0);
    }
    if (this.ctx.state !== 'running') this.ctx.resume();
    return this.load();
  }

  load() {
    if (this._loading) return this._loading;
    const c = this.ctx;
    const jobs = [];
    for (const [k, list] of Object.entries(FILES)) {
      this.buffers[k] = [];
      list.forEach((f, i) => {
        jobs.push(
          fetch(`assets/audio/${f}`)
            .then((r) => r.arrayBuffer())
            .then((ab) => new Promise((res, rej) => c.decodeAudioData(ab, res, rej)))
            .then((buf) => { this.buffers[k][i] = buf; })
            .catch((e) => console.warn('音を読めません', f, e)),
        );
      });
    }
    this._loading = Promise.all(jobs).then(() => { this.loaded = true; });
    return this._loading;
  }

  _pick(name) {
    const l = this.buffers[name];
    if (!l || !l.length) return null;
    return l[(Math.random() * l.length) | 0] || l.find(Boolean);
  }

  play(name, { gain = 1, rate = 1, pan = 0, delay = 0 } = {}) {
    this.stats[name] = (this.stats[name] || 0) + 1;
    if (!this.ctx || !this.sfxOn) return null;
    const buf = this._pick(name);
    if (!buf) return null;
    if (this.voices > 40) return null;
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain;
    let node = src.connect(g);
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      node = node.connect(p);
    }
    node.connect(this.sfx);
    this.voices++;
    src.onended = () => { this.voices--; };
    src.start(c.currentTime + delay);
    return src;
  }

  /** ループ再生。戻り値の setGain / stop で操作 */
  loop(name, gain = 1) {
    if (!this.ctx) return { setGain() {}, stop() {} };
    const buf = this._pick(name);
    if (!buf) return { setGain() {}, stop() {} };
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = c.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(gain, c.currentTime, 0.05);
    src.connect(g).connect(this.sfx);
    src.start();
    return {
      setGain: (v, tc = 0.08) => g.gain.setTargetAtTime(v, c.currentTime, tc),
      stop: (fade = 0.25) => {
        g.gain.setTargetAtTime(0, c.currentTime, fade / 3);
        setTimeout(() => { try { src.stop(); } catch (e) { /* */ } }, fade * 1000 + 200);
      },
    };
  }

  startBgm() {
    if (!this.ctx || this.bgmNode) return;
    const buf = this._pick('bgm');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.music);
    src.start();
    this.bgmNode = src;
  }

  setSfx(on) {
    this.sfxOn = on;
    localStorage.setItem('km_sfx', on ? '1' : '0');
    if (this.sfx) this.sfx.gain.value = on ? 1 : 0;
  }

  setBgm(on) {
    this.bgmOn = on;
    localStorage.setItem('km_bgm', on ? '1' : '0');
    if (this.music) this.music.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.1);
  }

  duckBgm(v) {
    if (this.music && this.bgmOn) this.music.gain.setTargetAtTime(0.55 * v, this.ctx.currentTime, 0.3);
  }
}

export const audio = new Audio();
