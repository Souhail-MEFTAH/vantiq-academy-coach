"""Record a region of one window with ffmpeg until a stop file appears.

    python record.py --x 0 --y 121 --out raw.mkv --stop stop.flag

Uses gfxcapture (Windows Graphics Capture): finished frames of that one window, nothing else on the screen.
- gdigrab read Chrome's picture while it was being drawn: torn, half-white frames, and about one frame in ten missing.
- ddagrab (Desktop Duplication) lost access after 1-50 s on this machine (887a0026), each time with an NVIDIA driver
  error (nvlddmkm) in the Windows log. Do not use it here.
--x/--y are relative to the window. Frames arrive only when the window changes; driver.js keeps a dot moving outside the
recorded region so they keep coming.
Writes <out>.json with the wall-clock time ffmpeg was started, for syncing with the page's marks.
The OS pointer is not drawn: the demo draws its own presenter pointer in the page.
"""
import argparse
import json
import os
import subprocess
import time

import imageio_ffmpeg

ap = argparse.ArgumentParser()
ap.add_argument('--title', default='^Demo recording - Google Chrome', help='regular expression for the window title')
ap.add_argument('--x', type=int, required=True)
ap.add_argument('--y', type=int, required=True)
ap.add_argument('--w', type=int, default=1920)
ap.add_argument('--h', type=int, default=1080)
ap.add_argument('--fps', type=int, default=30)
ap.add_argument('--out', required=True)
ap.add_argument('--stop', required=True)
ap.add_argument('--max', type=int, default=900, help='stop after this many seconds anyway')
a = ap.parse_args()

if os.path.exists(a.stop):
    os.remove(a.stop)
src = f"gfxcapture=window_title='{a.title}':capture_cursor=0:max_framerate=60"
# HD video is BT.709; without the explicit matrix ffmpeg converts with BT.601 and the colors shift.
BT709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']
cmd = [imageio_ffmpeg.get_ffmpeg_exe(), '-hide_banner', '-loglevel', 'warning', '-stats_period', '60', '-y',
       '-f', 'lavfi', '-i', src, '-vf', f'hwdownload,format=bgra,crop={a.w}:{a.h}:{a.x}:{a.y},scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
       '-fps_mode', 'cfr', '-r', str(a.fps), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', *BT709, a.out]
started = time.time()
p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
with open(a.out + '.json', 'w') as f:
    json.dump({'started': started, 'x': a.x, 'y': a.y, 'w': a.w, 'h': a.h, 'fps': a.fps}, f)
print('recording', a.out, flush=True)
while p.poll() is None:
    if os.path.exists(a.stop) or time.time() - started > a.max:
        p.stdin.write(b'q')
        p.stdin.flush()
        p.wait(timeout=60)
        break
    time.sleep(0.25)
print('stopped after %.1fs, exit %s' % (time.time() - started, p.returncode), flush=True)
