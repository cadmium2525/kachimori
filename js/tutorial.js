/*
 * はじめての 1 箱目だけの操作ガイド。1 手ずつ案内し、やってみたら次へ進む。
 * 案内中も操作はそのままできる（案内の札はタッチを通す）。
 */
export class Tutorial {
  constructor({ el, isTouch, onEnd }) {
    this.el = el;
    this.onEnd = onEnd;
    this.text = el.querySelector('.coach-text');
    this.count = el.querySelector('.coach-step');
    el.querySelector('.coach-skip').addEventListener('click', () => this.end());
    const t = isTouch;
    this.steps = [
      { text: t ? '画面を指でなぞって、メダルを置く場所を決めよう' : 'マウスを動かして、メダルを置く場所を決めよう', until: 'aim' },
      { text: t ? '「置く」をタップ！ つまんだメダルが箱に入ります' : 'クリック（または Space）で置こう', focus: '#dropBtn', until: 'drop', count: 1 },
      { text: '立てたメダルを、となりにぴったり並べよう。これが「カチ盛り」の基本', until: 'drop', count: 3 },
      { text: t ? '角度のボタンで「木の葉」や「平置き」にもできる。試してみよう' : '角度のボタンか 1〜4 キー（平置き・寝かせ・木の葉・立て）で変えられる。試してみよう', focus: '.chips', until: 'tilt' },
      { text: t ? '「トントン」で箱をたたくと、メダルがすき間に落ち着く' : 'T キー（「トントン」）で箱をたたくと、メダルがすき間に落ち着く', focus: '#tontonBtn', until: 'tonton' },
      { text: t ? '1 枚でもこぼれたら終了。終盤は「置く」を長押しして押し込もう。がんばって！' : '1 枚でもこぼれたら終了。終盤は長押しで押し込もう。がんばって！', focus: '#dropBtn', until: 'time', sec: 6 },
    ];
    this.i = -1;
    this.active = false;
  }

  start() {
    this.active = true;
    this.i = -1;
    this.drops = 0;
    this.aim = 0;
    this.el.classList.remove('hidden');
    this.next();
  }

  next() {
    this.clearFocus();
    this.i++;
    if (this.i >= this.steps.length) { this.end(true); return; }
    const s = this.steps[this.i];
    this.text.textContent = s.text;
    this.count.textContent = `${this.i + 1} / ${this.steps.length}`;
    this.el.classList.remove('pop');
    void this.el.offsetWidth; // アニメーションをやり直す
    this.el.classList.add('pop');
    if (s.focus) document.querySelectorAll(s.focus).forEach((e) => e.classList.add('coach-focus'));
    this.t0 = performance.now();
  }

  clearFocus() {
    document.querySelectorAll('.coach-focus').forEach((e) => e.classList.remove('coach-focus'));
  }

  /** 遊んでいる間に起きたこと：aim（狙いを動かした距離 cm）・drop・tilt・tonton */
  notify(ev, v = 0) {
    if (!this.active) return;
    const s = this.steps[this.i];
    if (ev === 'drop') this.drops++;
    if (ev === 'aim') this.aim += v;
    if (s.until === 'aim' && this.aim > 5) this.next();
    else if (s.until === 'drop' && ev === 'drop' && this.drops >= s.count) this.next();
    else if (s.until === ev && ev !== 'drop' && ev !== 'aim') this.next();
  }

  update() {
    if (!this.active) return;
    const s = this.steps[this.i];
    if (s.until === 'time' && performance.now() - this.t0 > s.sec * 1000) this.next();
  }

  end(done = false) {
    if (!this.active) return;
    this.active = false;
    this.clearFocus();
    this.el.classList.add('hidden');
    localStorage.setItem('km_tut', 'done');
    if (this.onEnd) this.onEnd(done);
  }
}
