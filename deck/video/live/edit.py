"""Cut the raw screen recording into the final demo video.

    python edit.py raw.mkv marks.json out.mp4

marks.json is window.__demo.marks from the page: [{t: epoch ms, label}]. The recording is synced to the page clock
by finding the first frame where the intro slate is fully on screen (the first "slate:…" mark). The video
starts at the intro slate, waits between "ff-start" and "ff-end" are sped up to about 5 seconds each, stretches between
"fast-start" and "fast-end" play 3 times as fast, and it ends
shortly after the outro slate ("end"). Also writes a 720p copy.
"""
import json
import subprocess
import sys

import imageio_ffmpeg
import numpy as np

FF = imageio_ffmpeg.get_ffmpeg_exe()
BT709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']
WAIT_SECONDS = 5.0  # each model wait is sped up to about this long: short, but the coach's progress lines stay readable
raw, marks_path, out = sys.argv[1], sys.argv[2], sys.argv[3]
marks = json.load(open(marks_path, encoding='utf-8'))
meta = json.load(open(raw + '.json'))
W, H, FPS = meta['w'], meta['h'], meta['fps']
NAVY = np.array([0x12, 0x32, 0x4F])


def navy_fractions(seconds, fps=10, start=0.0):
    """Yield (time, navy fraction of the whole frame, of the caption strip) at 1/8 size."""
    w, h = W // 8, H // 8
    p = subprocess.Popen([FF, '-v', 'error', '-ss', str(start), '-t', str(seconds), '-i', raw, '-vf', f'fps={fps},scale={w}:{h}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], stdout=subprocess.PIPE)
    i = 0
    try:
        while True:
            buf = p.stdout.read(w * h * 3)
            if len(buf) < w * h * 3:
                break
            a = np.frombuffer(buf, np.uint8).reshape(h, w, 3).astype(int)
            navy = np.abs(a - NAVY).max(axis=2) < 10
            # The caption strip is the bottom 80 of 982 page pixels; skip its text in the middle.
            strip = navy[h - 8:h - 2, :]
            yield start + i / fps, navy.mean(), strip.mean()
            i += 1
    finally:
        p.kill()
        p.wait()


t_page = {m['label']: m['t'] / 1000 for m in reversed(marks)}  # first occurrence wins
# The intro slate is the first one shown (driver.js and lab-driver.js give it different titles).
slate_mark = next(m['t'] / 1000 for m in marks if m['label'].startswith('slate:'))
# Expected from the wall clock (ffmpeg starts within a few hundred ms), refined by finding the slate on screen.
expected = slate_mark - meta['started']
# ffmpeg's first frame comes a second or more after `started`, so the wall clock alone cuts late.
HIDE_AFTER = 4.13  # driver: slate mark, 3.6 s on screen, 0.23 s caption swap, then half of the 0.6 s fade-out
sync = None
scan_from = max(0.0, expected - 8)
already_up = None
for t, frac, _ in navy_fractions(25, start=scan_from):
    if already_up is None:
        already_up = frac > 0.8
    if not already_up and frac > 0.8:  # the slate's text covers the rest
        sync = t
        break
    if already_up and frac < 0.5:  # a slate was left up from an earlier take: sync on the intro slate fading out
        sync = t - HIDE_AFTER
        break
if sync is None:
    sys.exit(f'intro slate not found near {expected:.1f}s')
to_video = lambda epoch: sync + (epoch - slate_mark)  # noqa: E731
print(f'slate fully on screen at {sync:.2f}s')

start = sync  # open on the fully shown intro slate
end = to_video(t_page['end']) + 1.0 if 'end' in t_page else None
# Chrome's "started debugging this browser" bar pushes the page down: the caption strip then leaves the frame.
shifted = [t for t, _, strip in navy_fractions((end or start + 600) - start, fps=2, start=start) if strip < 0.5]
if shifted:
    print(f'WARNING: caption strip missing in {len(shifted)} frames, first at {shifted[0]:.1f}s (page shifted?)')
# Sped-up segments: waits ("ff-start"/"ff-end", each shortened to about WAIT_SECONDS) and stretches played FAST times as
# fast ("fast-start"/"fast-end"). A wait inside a fast stretch gets the stronger of the two.
FAST = 3.0


def segments(start_label, end_label):
    out, open_at = [], None
    for m in marks:
        if m['label'] == start_label:
            open_at = to_video(m['t'] / 1000)
        elif m['label'] == end_label and open_at is not None:
            out.append((open_at, to_video(m['t'] / 1000)))
            open_at = None
    return out


ffs, fasts = segments('ff-start', 'ff-end'), segments('fast-start', 'fast-end')
last = end if end is not None else max([start] + [b for _, b in ffs + fasts])
cuts = sorted({start, last, *[t for s in ffs + fasts for t in s if start < t < last]})


def factor_at(t):
    f = 1.0
    for a, b in fasts:
        if a <= t < b:
            f = max(f, FAST)
    for a, b in ffs:
        if a <= t < b:
            f = max(f, (b - a) / WAIT_SECONDS)
    return f


pieces = []
for a, b in zip(cuts, cuts[1:]):
    f = factor_at((a + b) / 2)
    if pieces and abs(pieces[-1][2] - f) < 1e-9 and pieces[-1][1] == a:
        pieces[-1] = (pieces[-1][0], b, f)
    else:
        pieces.append((a, b, f))
if end is None:
    pieces.append((last, None, 1.0))
for a, b, f in pieces:
    print(f'  {a:7.2f} - {"end" if b is None else f"{b:7.2f}"}  x{f:.1f}')

filters, labels = [], []
for i, (a, b, f) in enumerate(pieces):
    trim = f'trim=start={a:.3f}' + (f':end={b:.3f}' if b is not None else '')
    filters.append(f'[0:v]{trim},setpts=(PTS-STARTPTS)/{f:.4f},fps={FPS}[v{i}]')
    labels.append(f'[v{i}]')
total = sum(((b if b is not None else a) - a) / f for a, b, f in pieces)
filters.append(f'{"".join(labels)}concat=n={len(pieces)}:v=1:a=0,fade=t=in:st=0:d=0.5[cat]')
filters.append('[cat]split=2[hd][sd]')
filters.append('[sd]scale=1280:720:flags=lanczos[sd2]')
cmd = [FF, '-v', 'error', '-y', '-i', raw, '-filter_complex', ';'.join(filters),
       '-map', '[hd]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', *BT709, '-movflags', '+faststart', out,
       '-map', '[sd2]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-pix_fmt', 'yuv420p', *BT709, '-movflags', '+faststart', out.replace('.mp4', '-720p.mp4')]
subprocess.run(cmd, check=True)
print('wrote', out)
