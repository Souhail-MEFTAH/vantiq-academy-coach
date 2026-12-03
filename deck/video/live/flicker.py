r"""Check a video for flicker: stills cannot show it. Exit code 1 when something is found.

    python flicker.py video.mp4

Reports (1) flashes: a region that changes for one to three frames and then goes back to exactly what it was, which is
what torn captures look like, and (2) blinks: the whole IDE area turning brighter or darker for under 0.4 s and back.
"""
import subprocess
import sys

import imageio_ffmpeg
import numpy as np

FF = imageio_ffmpeg.get_ffmpeg_exe()
W, H, FPS = 480, 270, 30
raw = subprocess.Popen([FF, '-v', 'error', '-i', sys.argv[1], '-vf', f'scale={W}:{H}:flags=area', '-fps_mode', 'passthrough',
                        '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], stdout=subprocess.PIPE).stdout.read()
F = np.frombuffer(raw, np.uint8).reshape(-1, H, W).astype(np.int16)
n = len(F)
print(f'{n} frames, {n / FPS:.1f} s')

flashes = []
for gap in (1, 2, 3):
    for i in range(1, n - gap):
        before, during, after = F[i - 1], F[i], F[i + gap]
        hit = (np.abs(during - before) > 12) & (np.abs(during - after) > 12) & (np.abs(before - after) <= 4)
        if hit.mean() > 0.02:  # 2% of the picture; smaller changes are the pointer, carets and click ripples
            ys, xs = np.nonzero(hit)
            flashes.append((i, gap, hit.mean(), xs.min() * 4, ys.min() * 4, xs.max() * 4, ys.max() * 4))
seen = set()
unique = []
for f in sorted(flashes, key=lambda f: -f[2]):
    if not any(abs(f[0] - s) <= 3 for s in seen):
        seen.add(f[0])
        unique.append(f)
# A dialog sliding and fading over the page also looks like a small two- or three-frame flash: list those, don't fail.
maybe = [f for f in unique if f[1] > 1 and f[2] < 0.2]
unique = [f for f in unique if f not in maybe]
for name, found in (('flashes', unique), ('look at these (usually a dialog animating)', maybe)):
    print(f'{name}: {len(found)}')
    for i, gap, area, x0, y0, x1, y1 in sorted(found)[:40]:
        print(f'  t={i / FPS:.2f}s for {gap} frame(s), {100 * area:.0f}% of the picture, ({x0},{y0})-({x1},{y1})')

# The IDE area (left 1480 px), as plateaus of median brightness.
level = np.median(F[:, 15:230, 3:370].reshape(n, -1), axis=1)
blinks = []
i = 1
while i < n - 1:
    if abs(level[i] - level[i - 1]) > 8:
        for k in range(1, int(0.4 * FPS)):
            if i + k < n and abs(level[i + k] - level[i - 1]) <= 4:
                blinks.append((i, k, int(level[i - 1]), int(level[i])))
                i += k
                break
    i += 1
print(f'blinks: {len(blinks)}')
for i, k, a, b in blinks[:40]:
    print(f'  t={i / FPS:.2f}s for {k / FPS:.2f}s, brightness {a} to {b} and back')
sys.exit(1 if unique or blinks else 0)
