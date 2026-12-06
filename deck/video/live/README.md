# Live demo recording

`../Vantiq-Academy-Coach-live-demo.mp4` is a real screen recording of the coach page on dev.vantiq.com
(`sm_Academy_Install`): the partner's pointer, real clicks in the IDE, typing into the IDE's dialogs and the chat,
Show me typing into the IDE, a suggested question, the coach's progress lines while it works, an answer with a code
block and Copy, and a co-pilot fix applied. Only the two model waits are sped up (marked on screen), to about 5 s
each so the progress lines stay readable.

## Scenes

intro slate → IDE tour in Guide (Add, Show tick themselves) → schema-type lesson, the partner typing into the New
Type dialog → Show me for the property steps and Save (server check) → the broken `my.partner.averageOf` opens, the
chip "Why doesn't averageOf compile?" is clicked, progress lines, the answer with a code block, Copy → Co-pilot
consent, "Can you fix it for me?", the diff, Apply → closing slate.

## The full-lab demo for executives (`lab-driver.js`, 2026-12-06)

`../Vantiq-Coach-full-lab-demo.mp4` (2026-12-06, 1080p, + `-720p`). One complete lab, *Find your way around the
IDE*, from **Start lab** to **Lab complete**: both videos over the IDE (the first plays a few seconds, then *I've
watched it*), the tour (the partner opens two menus and the steps tick themselves, then **Do it** and **Next**), the
schema section (the partner opens Add ▸ Type and + New Type, **Do it** fills the dialog including the Markdown
description, adds and changes the property, saves; the server check), the AI coach answering a question and the
co-pilot adding a property, then the new property in the type's Properties tab (scenes `ask` and `copilot`, which need
dev's GenAI), the completion card and two closing slates. Captions are written for executives. A run takes about
3.5 minutes (both model waits were under 7 s); the cut is about 3:25.

- Load it differently from `driver.js`: the page's CSP forbids `eval`, the framed IDE has none. Add a file input to the
  page, put the file into it with the extension's file upload, then
  `document.querySelector('iframe').contentWindow.Function('window', 'document', 'navigator', text)(window, document, navigator)`
  (not `'return ' + text`: the file starts with a comment, so that returns nothing).
  Its timers belong to the IDE frame, which this lab never reloads.
- Before recording, bring the Engine Monitor's Design Model to the front
  (`controllerScope.newPaneFromKey('designmodel/com.vantiq.engines.EngineMonitor')`), so the opening shows a real
  application instead of an empty workspace. The pane then counts as edited (a view fit only): never save it.
- `edit.py` syncs on the first slate of any driver.
- `flicker.py` on the first take: two one-frame flashes, both IDE dialogs fading (the Add Property dialog has one frame
  about 13 % lighter before its backdrop dims), and a blink inside the lecture video itself. Nothing torn.
- `await __demo.prep()` resets the lab's progress in the page and the watched videos; `__demo.run(null, { ai: false })`
  leaves out the AI scenes.
- Around a run: back up and restore the progress rows (`demo-progress.mjs backup|restore` in the session scratchpad
  did it: the rows of the lab's sections, and the events the run adds) and the browser's `vantiqAcademy.v1.*` keys;
  afterwards `node deck/video/live/reset.mjs --clean` and take `my.partner.DogSchema` out of the project's list
  (the IDE adds a type created while a project is open, and may save the project with it): change the project on the
  server, then reload the page so the IDE does not write its own copy back. Close the demo tab before restoring the
  progress rows: the page sends its progress when the tab is hidden.
- dev on 1.45 shows an error dialog now and then ("Request failed while getting status on … 502"): dismiss it before
  recording.

## The coach doing an advanced lab by itself (`agents-driver.js`, 2026-12-06)

*Lab: Agents and skills* (AI Multi-Agent Architecture), every hands-on step done by the coach's **Do it** in the real
IDE: the orchestrator agent (created through Add ▸ Service, its description in the Markdown dialog, its model in the
agent options JSON), then the time expert (tag, description, model; its skill's code typed into the procedure editor
from *Add Public Procedure*; the skill switch and examples) in real time, the weather expert at 3× (marks
`fast-start`/`fast-end`, which `edit.py` plays 3 times as fast), the lab complete card, the time expert's *Agent Skills*
in the IDE, and two closing slates. The IDE's *Generating…* after each new agent is an `ff` wait (badge "Sped up while
Vantiq saves the agent"). A run takes about 6 minutes.

- Starting state: project `PartnerAgents` in `sm_Academy_Install` open in the IDE and empty, no `my.partner.*` agents
  (`agents-clean.mjs --delete` in the session scratchpad removed the services, their procedures and GenAI procedures,
  the generated types and documents, and the project's entries). Take the IDE off the page (`onbeforeunload = null`,
  frame to `about:blank`) before deleting, or it writes the project back.
- `prep()` sets the learner to `my.partner`, presses *Continue anyway* on the OpenAI-key card for this lab (the lab names
  the model but never calls it), and clears the lab's progress.
- The lab's course is folded on the home screen; the `home` scene unfolds it.
- The extension's tab group lives in the user's main Chrome window: the tab must be in front while recording (window
  capture shows the active tab). Calibrate with two 20 px magenta squares at the stage's corners (`cal.py` in the
  scratchpad grabs one frame of the whole window): on the maximized ultrawide window it is `--x 0 --y 121`.

## Files

- `driver.js`: evaluated in the coach page. Draws a presenter pointer (white arrow; the coach's own Show me
  pointer is black), clicks real controls, types one character at a time, shows captions in a strip below the page
  and title slates, and records `window.__demo.marks` (epoch ms) for the edit. The page's CSP allows styles only
  through CSSOM, so it sets no inline style attributes and adds no style elements. `prep()` shows the learner as
  `my.partner` (co-pilot scope `my.partner.*`) and lets Copy succeed for the scripted click (a script carries no
  user activation, so the real clipboard would refuse it; a real click was verified separately).
  `run(['ask', 'copilot'])` runs only some scenes, for dry runs.
- `reset.mjs`: puts the namespace back in the starting state (deletes `my.partner.DogSchema`, restores the broken
  `my.partner.averageOf`); `--page` also uploads `dist/coach.html` there; `--clean` deletes both demo resources.
  Token: `VANTIQ_INSTALL_TOKEN`.
- `record.py`: ffmpeg `gfxcapture` (Windows Graphics Capture) of a 1920x1080 region of the demo window only, until a stop
  file appears or `--max` seconds pass. Writes `<out>.json` with the start time. Not `gdigrab` (torn, half-white frames,
  one frame in ten missing) and not `ddagrab` (lost access after 1-50 s here, each time with an NVIDIA driver error).
  It follows the window, not the tab: trim or delete what was recorded after the demo.
- `flicker.py`: checks a video for flashes and blinks; exit code 1 when it finds any. Stills cannot show flicker, so run
  it on every cut before handing it over.
- `edit.py`: syncs the recording to the page clock on the intro slate, speeds up each `ff-start`/`ff-end` wait to
  about 5 s, fades in, and writes the 1080p and 720p MP4s. Warns if the caption strip leaves the frame.

## How to record again

1. Open the coach page in Chrome on the monitor you will record and let the IDE finish loading in
   `sm_Academy_Install` with `EngineMonitorProject` open.
2. `node deck/video/live/reset.mjs`, close any `Type:`/`Procedure:` panes, show the Design Model pane.
3. Load `driver.js` (paste it, or add a file input to the page, upload the file into it and `eval` its text from the
   extension's JavaScript tool), run `await __demo.prep()`. The page is laid out at 1745x982 CSS px, which is 1920x1080 at
   the browser's 110% zoom here. A dry run of the model scenes: `__demo.run(['ask', 'copilot'])`, then reset again.
4. Calibrate: put 20 px magenta squares at the page's top-left and bottom-right, grab one frame of
   the monitor with ffmpeg and find them (here `--x 0 --y 121`, relative to the window).
   Remove them. The window must be maximized on the ultrawide; the laptop screen is too short.
5. Schedule the run (`setTimeout(() => __demo.run(), 45000)`), start `record.py --x 0 --y 121 --max 250` in the background, and
   do not touch the tab until it stops. Every Claude in Chrome call shows Chrome's "started debugging this browser"
   bar, which pushes the page down about 60 px and stays about 25 s, plus a "Claude is working here" pill.
6. Keep the tab open until its marks are read (if it is gone, rebuild them: the slates are navy and the "Sped up" badge
   is on screen exactly during each wait). Read `__demo.marks` into a JSON file and run `edit.py raw.mkv marks.json ../Vantiq-Academy-Coach-live-demo.mp4`.
7. `python flicker.py ../Vantiq-Academy-Coach-live-demo.mp4`, then watch it once.
8. `node deck/video/live/reset.mjs --clean` afterwards.

A run takes about 2.5 minutes, about 25 s of it waiting for the model; the cut is about 2:20.
