#!/usr/bin/env python3
"""PV の仕上げ：tools/make-pv.cjs で撮ったコマを並べ、記録した効果音と BGM をミックスして MP4 にする。

  python3 tools/make-pv-mix.py            → pv-work/kachimori_pv.mp4（1080×1920, 30fps, H.264 + AAC）
  PREVIEW=1 python3 tools/make-pv-mix.py  → pv-work/preview_sheet.jpg と preview.mp4（構図・音の確認用）

音はすべてゲームの音（assets/audio。tools/make-sounds.mjs で「かなでる」から作ったもの）。
"""
import json
import math
import os
import random
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
WORK = Path(os.environ.get('PV_WORK', ROOT / 'pv-work'))
PREVIEW = os.environ.get('PREVIEW') == '1'
AUDIO = ROOT / 'assets' / 'audio'
SR = 48000
# PV に並べる順（撮る順とはちがう）
ORDER = ['hook', 'kachi', 'konoha', 'tonton', 'press', 'spill', 'count', 'result', 'end']
# 場面ごとの BGM の大きさ（ゲームと同じく、こぼれた後は下げる）
BGM_LEVEL = {'hook': 0.9, 'kachi': 1, 'konoha': 1, 'tonton': 1, 'press': 0.9, 'spill': 0.6, 'count': 0.5, 'result': 0.75, 'end': 1}
BGM_GAIN = 0.8  # ゲームより少し大きく（ゲームは 0.55）
FILES = {
    'clink': [f'clink{i}.wav' for i in range(6)], 'chak': [f'chak{i}.wav' for i in range(4)],
    'tock': [f'tock{i}.wav' for i in range(3)], 'place': [f'place{i}.mp3' for i in range(3)],
    'grab': ['grab0.mp3', 'grab1.mp3'], 'tonton': ['tonton.mp3'], 'press': ['press.wav'], 'spill': ['spill.mp3'],
    'pour': ['pour.mp3'], 'motor': ['motor.mp3'], 'done': ['done.mp3'], 'fanfare': ['fanfare.mp3'], 'result': ['result.mp3'],
    'oops': ['oops.mp3'], 'click': ['click.wav'], 'start': ['start.mp3'], 'pinpon': ['pinpon.mp3'], 'bgm': ['bgm.mp3'],
}


def decode(path):
    """音のファイルを 48kHz ステレオの float 配列（長さ×2）にする"""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).astype(np.float64)


_cache = {}


def sound(name, rng):
    files = FILES[name]
    f = files[rng.randrange(len(files))]
    if f not in _cache:
        _cache[f] = decode(AUDIO / f)
    return _cache[f]


def resample(x, rate):
    if abs(rate - 1) < 1e-4:
        return x
    n = int(len(x) / rate)
    idx = np.arange(n) * rate
    i0 = np.floor(idx).astype(int)
    fr = (idx - i0)[:, None]
    i1 = np.minimum(i0 + 1, len(x) - 1)
    return x[i0] * (1 - fr) + x[i1] * fr


def add(out, x, t, gain=1.0, pan=0.0):
    s = int(round(t * SR))
    if s >= len(out):
        return
    if s < 0:
        x = x[-s:]
        s = 0
    x = x[: len(out) - s]
    a = (max(-1, min(1, pan)) + 1) * math.pi / 4
    out[s:s + len(x), 0] += x[:, 0] * gain * math.cos(a) * math.sqrt(2)
    out[s:s + len(x), 1] += x[:, 1] * gain * math.sin(a) * math.sqrt(2)


def envelope(n, t0, start_gain, changes, stop):
    """setTargetAtTime と同じ近づき方の音量の変化（1ms きざみで計算して引きのばす）"""
    step = 0.001
    m = int(n / SR / step) + 2
    env = np.zeros(m)
    val, target, tc = 0.0, start_gain, 0.05
    ch = sorted(changes, key=lambda c: c[0])
    j = 0
    for i in range(m):
        t = t0 + i * step
        while j < len(ch) and ch[j][0] <= t:
            target, tc = ch[j][1], max(1e-3, ch[j][2])
            j += 1
        val += (target - val) * (1 - math.exp(-step / tc))
        env[i] = val
    ts = np.arange(n) / SR / step
    return np.interp(ts, np.arange(m), env)


def main():
    meta = json.loads((WORK / ('clips-preview.json' if PREVIEW else 'clips.json')).read_text())
    fps = meta['fps']
    clips = {c['name']: c for c in meta['clips']}
    order = [n for n in ORDER if n in clips]
    frames_root = WORK / ('preview' if PREVIEW else 'frames')

    if PREVIEW:
        from PIL import Image
        thumbs = []
        for n in order:
            for f in sorted((frames_root / n).glob('*.jpg')):
                thumbs.append((n, f))
        w, h = 180, 320
        cols = 10
        rows = math.ceil(len(thumbs) / cols)
        sheet = Image.new('RGB', (cols * w, rows * h), 'white')
        for i, (n, f) in enumerate(thumbs):
            im = Image.open(f).convert('RGB').resize((w - 4, h - 4))
            sheet.paste(im, ((i % cols) * w + 2, (i // cols) * h + 2))
        sheet.save(WORK / 'preview_sheet.jpg', quality=85)
        print('preview sheet', WORK / 'preview_sheet.jpg', len(thumbs), 'frames')

    # ---- コマを順に並べる ----
    seq = WORK / 'seq'
    if seq.exists():
        for f in seq.iterdir():
            f.unlink()
    seq.mkdir(exist_ok=True)
    # （確認用は 10 コマに 1 枚なので、1 枚を 10 コマぶん映す）
    rep = 10 if PREVIEW else 1
    starts = {}
    k = 0
    t = 0.0
    for n in order:
        starts[n] = t
        for f in sorted((frames_root / n).glob('*.jpg')):
            (seq / f'{k:05d}.jpg').symlink_to(f.resolve())
            k += 1
        t += clips[n]['frames'] / fps
    total = t
    print(f'{k} frames, {total:.2f}s', {n: round(starts[n], 2) for n in order})

    # ---- 音 ----
    rng = random.Random(3)
    out = np.zeros((int(total * SR) + SR, 2))
    sfx = np.zeros_like(out)
    for n in order:
        c = clips[n]
        t0 = starts[n]
        clip_end = t0 + c['frames'] / fps
        loops = {}
        for e in c['events']:
            t = t0 + e['t']
            if e['k'] == 'play':
                x = resample(sound(e['name'], rng), e['rate'])
                add(sfx, x, t, e['gain'], e['pan'])
            elif e['k'] == 'loop':
                loops[e['id']] = {'name': e['name'], 't': t, 'gain': e['gain'], 'changes': [], 'stop': None}
            elif e['k'] == 'gain' and e['id'] in loops:
                loops[e['id']]['changes'].append((t, e['v'], e['tc']))
            elif e['k'] == 'stop' and e['id'] in loops:
                L = loops[e['id']]
                L['changes'].append((t, 0.0, e['fade'] / 3))
                L['stop'] = t + e['fade'] + 0.2
        for L in loops.values():
            # 場面の終わりまでに止まらなかったループは、終わりで短く消す
            if L['stop'] is None:
                L['changes'].append((clip_end, 0.0, 0.06))
                L['stop'] = clip_end + 0.3
            buf = sound(L['name'], rng)
            n_s = int((L['stop'] - L['t']) * SR)
            reps = n_s // len(buf) + 1
            x = np.tile(buf, (reps, 1))[:n_s]
            env = envelope(n_s, L['t'], L['gain'], L['changes'], L['stop'])
            add(sfx, x * env[:, None], L['t'])
    # おしまいの画面でジングル
    add(sfx, sound('start', rng), starts['end'] + 0.05, 0.55)

    # BGM：ループして全体に。場面ごとの大きさへなめらかに移り、最後は消える
    bgm = sound('bgm', rng)
    n_all = len(out)
    x = np.tile(bgm, (n_all // len(bgm) + 1, 1))[:n_all]
    lv = np.zeros(n_all)
    for n in order:
        a = int(starts[n] * SR)
        b = int((starts[n] + clips[n]['frames'] / fps) * SR)
        lv[a:b] = BGM_LEVEL.get(n, 1)
    lv[int(total * SR):] = 0
    # 0.15 秒の移動平均でなめらかに
    w = int(0.15 * SR)
    lv = np.convolve(lv, np.ones(w) / w, mode='same')
    fade_out = np.clip((total - np.arange(n_all) / SR) / 1.3, 0, 1)
    fade_in = np.clip(np.arange(n_all) / SR / 0.25, 0, 1)
    out += x * (BGM_GAIN * lv * fade_out * fade_in)[:, None]
    out += sfx
    out *= 0.9
    # やわらかく頭を抑える
    out = np.tanh(out * 1.1) / 1.1
    out = out[: int((total + 0.2) * SR)]
    wav = WORK / 'mix.wav'
    pcm = (np.clip(out, -1, 1) * 32767).astype('<i2')
    import wave
    with wave.open(str(wav), 'wb') as f:
        f.setnchannels(2)
        f.setsampwidth(2)
        f.setframerate(SR)
        f.writeframes(pcm.tobytes())
    print('mix', wav, f'peak {np.abs(out).max():.2f}')

    mp4 = WORK / ('preview.mp4' if PREVIEW else 'kachimori_pv.mp4')
    subprocess.run([
        'ffmpeg', '-v', 'error', '-y', '-framerate', str(fps / rep), '-i', str(seq / '%05d.jpg'), '-i', str(wav),
        '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11',
        '-c:v', 'libx264', '-preset', 'veryfast' if PREVIEW else 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.2',
        '-r', str(fps), '-c:a', 'aac', '-b:a', '192k', '-ar', str(SR), '-movflags', '+faststart', '-shortest', str(mp4),
    ], check=True)
    print('video', mp4)


if __name__ == '__main__':
    sys.exit(main())
