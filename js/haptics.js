// スマホの振動（Android の Chrome など。iPhone の Safari は振動を使えないので何もしない）
export const haptics = {
  // PC の Chrome にも vibrate はある（鳴らないだけ）ので、指で触る端末のときだけ使う
  ok: typeof navigator.vibrate === 'function' && matchMedia('(pointer: coarse)').matches,
  on: localStorage.getItem('km_vib') !== '0',
  set(on) {
    this.on = on;
    localStorage.setItem('km_vib', on ? '1' : '0');
  },
  buzz(pattern) {
    if (!this.ok || !this.on) return;
    try { navigator.vibrate(pattern); } catch (e) { /* 使えない */ }
  },
};
