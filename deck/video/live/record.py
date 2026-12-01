"""Record a screen region with ffmpeg (gdigrab) until a stop file appears.

    python record.py --x 1928 --y 122 --out raw.mkv --stop stop.flag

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
cmd = [imageio_ffmpeg.get_ffmpeg_exe(), '-hide_banner', '-loglevel', 'warning', '-y',
       '-f', 'gdigrab', '-framerate', str(a.fps), '-draw_mouse', '0',
       '-offset_x', str(a.x), '-offset_y', str(a.y), '-video_size', f'{a.w}x{a.h}', '-i', 'desktop',
       '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p', a.out]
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
