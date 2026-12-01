# Live demo recording

`../Vantiq-Academy-Coach-live-demo.mp4` is a real screen recording of the coach page on dev.vantiq.com
(`sm_Academy_Install`): the partner's pointer, real clicks in the IDE, typing into the IDE's dialogs and the chat,
Show me driving the IDE, a coach answer with a highlight and sources, and a co-pilot fix applied. Only the two
model waits are sped up (marked on screen).

## Files

- `driver.js`: evaluated in the coach page. Draws a presenter pointer (white arrow; the coach's own Show me
  pointer is black), clicks real controls, types one character at a time, shows captions in a strip below the page
  and title slates, and records `window.__demo.marks` (epoch ms) for the edit. The page's CSP allows styles only
  through CSSOM, so it sets no inline style attributes and adds no style elements.
- `reset.mjs`: puts the namespace back in the starting state (deletes `my.partner.DogSchema`, restores the broken
  `my.partner.averageOf`); `--page` also uploads `dist/coach.html` there. Token: `VANTIQ_INSTALL_TOKEN`.
- `record.py`: ffmpeg `gdigrab` capture of a 1920x1080 screen region (OS pointer hidden) until a stop file appears
  or `--max` seconds pass. Writes `<out>.json` with the start time.
- `edit.py`: syncs the recording to the page clock on the intro slate, speeds up each `ff-start`/`ff-end` wait to
  about 3.5 s, fades in, and writes the 1080p and 720p MP4s. Warns if the caption strip leaves the frame.

## How to record again

1. Open the coach page in Chrome on the monitor you will record and let the IDE finish loading in
   `sm_Academy_Install` with `EngineMonitorProject` open. The learner is shown as `my.partner`: override
   `__academy.panel.d.vars.learnerPkg` (getter) and `__academy.panel.scope` before running.
2. `node deck/video/live/reset.mjs`, close any `Type:`/`Procedure:` panes, show the Design Model pane.
3. Paste `driver.js`, run `await __demo.prep()`. The page is laid out at 1745x982 CSS px, which is 1920x1080 at
   the browser's 110% zoom here.
4. Calibrate: put 20 px magenta squares at the page's top-left and bottom-right, grab one desktop frame with
   ffmpeg and find them (the region here was x 1920, y 121 on the virtual desktop). Remove them.
5. Schedule the run (`setTimeout(() => __demo.run(), 45000)`), start `record.py --max 255` in the background, and
   do not touch the tab until it stops. Every Claude in Chrome call shows Chrome's "started debugging this browser"
   bar, which pushes the page down about 60 px and stays about 25 s, plus a "Claude is working here" pill.
6. Read `__demo.marks` into a JSON file and run `edit.py raw.mkv marks.json ../Vantiq-Academy-Coach-live-demo.mp4`.

A run takes about 2.5 minutes, about 20 s of it waiting for the model; the cut is about 2:20.
