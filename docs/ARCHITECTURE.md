# Vantiq Coach: architecture

How the coach is built and why. For installing it see [ADMIN.md](ADMIN.md); for writing labs, [AUTHORING.md](AUTHORING.md); for the tools and the test matrix, [DEVELOPMENT.md](DEVELOPMENT.md).

## Principles

1. **The IDE stays as it is.** No IDE code changes, no browser extension, nothing injected into the IDE's page. The coach is a page of its own that frames the IDE.
2. **Same origin.** The page is a document in the learner's namespace, served by the same Vantiq server as the IDE (`/ui/docs/NS/<namespace>/coach/index.html`). That makes the framed IDE readable from the page: its DOM, its AngularJS scopes, its access token.
3. **Labs are deterministic.** Sections are data compiled into the page and run in the browser with no model call. The AI coach is help on top, and can be switched off.
4. **The server only reads and answers.** Writes happen in the browser, with the learner's own session, after the same checks the server made.
5. **Untrusted input stays data.** Text from the IDE, from the knowledge base and from the model is escaped before display and cannot authorize an action.
6. **Controls are found without their labels.** The IDE is translated, so anchors use ids, `vn-click` and `ng-model` expressions, template names and context-menu keys. The only text matched is the learner's own data (resource and task names).

## Components

```
Browser: coach page (dist/coach.html, one file, strict CSP)
  main.ts ─ wires everything, decides the gate (loading, sign-in, unreachable, wrong namespace, read-only)
  bridge/
    frame.ts      the <iframe> with the IDE: load, sign-in page, deep links (targetNS, targetProject)
    sensor.ts     reads the IDE every 300 ms: namespace, project, open panes and dialogs, menus, unsaved work; events; snapshot for the model
    locator.ts    anchor id → live element (UI map strategies, arguments like veh.task:SaveSpeed, visibility, covering dialogs)
    actuator.ts   does things: click, right-click, drag, fill (text, lists, check boxes, CodeMirror, Monaco), open resources, upload
    overlay.ts    spotlight ring, callout, ghost cursor, toast, drawn over the frame
    placement.ts  where a callout goes so it covers no control (pure, tested)
    platform.ts   REST calls as the learner (same origin, X-Target-Namespace)
  engine/
    lesson.ts     runs a section's steps: status, Next/Back, events; checks every 400 ms and after IDE events
    verify.ts     conditions: UI ones from the sensor, server ones through the platform (throttled)
    labs.ts       paths, courses, lessons and their topics, what Continue / Start / Resume open (pure, tested)
    solutions.ts  known-good end states: Catch me up, Finish this section for me, Start this section over
    progressSync.ts  progress and events to the server in batches; merge on bind
  coach/
    client.ts     one stateless Coach.turn per message; the browser keeps the transcript
    keys.ts       keeps keys and tokens out of everything sent to the model
  copilot/
    policy.ts     which actions and proposals may run (mirrors Coach.policy on the server)
    apply.ts      Apply and Undo of a proposal, with its guards
    diff.ts       line diff for the proposal cards
  ui/
    panel.ts      home (Continue, paths, courses, lessons), lesson view, video and step cards, Show me / Do it, rescue cards, chat
    player.ts     Vimeo and YouTube player over the IDE, without their libraries (postMessage only)
    markdown.ts   escape-first markdown for lab text and replies
  author/
    recorder.ts   with ?author=1: records a task done in the IDE as anchors and a section skeleton

Vantiq namespace: package com.vantiq.academy, project VantiqAcademy (VantiqAcademy/ in this repo)
  Coach.turn         entry point of a chat message
  Coach:reason       GenAI procedure: Claude with tools, ends with the custom tool `respond`
  Kb.*               the Vantiq knowledge base over MCP JSON-RPC, through the REMOTE source KbSource
  Inspect.*          read the learner's resources, compile errors and runtime errors
  Progress.*         record, mine, report, reset
  Coach.policy       co-pilot rules (the same table as copilot/policy.ts)
```

## The build

`npm run build` (`shell/build.mjs`):

1. **Read the content.** `tools/content.mjs` reads `content/courses.yaml` (start courses, paths, the order of courses), every `content/courses/<course>.yaml` (lessons, and in each its lectures and labs in order), every `content/labs/<lab>/` (`lab.yaml`, one file per section, `solution.json`) and every `content/ui-map/*.yaml`. Every lecture and walkthrough video becomes a generated one-step section `v-<video id>`; a video used in two places is one section.
2. **Validate.** Every anchor a step or demo names must exist; conditions, actions and keys must be known; ids are unique; paths name real courses; and more. The build stops on any error.
3. **Bundle.** It writes `shell/src/generated/content.json` and bundles `shell/src/main.ts` with esbuild (IIFE, minified).
4. **Inline.** The CSS (normalized to LF, because browsers hash it after turning CRLF into LF) and the script are inlined into `shell/index.html`. The Content Security Policy allows exactly those two blocks by their sha256 hashes: no other script, no inline `style` attributes (styles are set through CSSOM), `connect-src 'self'`, and frames only from the same origin, `player.vimeo.com` and `www.youtube-nocookie.com`.
5. **Split out the video codes.** Codes of unlisted Vimeo videos go to `dist/video-codes.json`, never into the page. That file becomes the document `coach/video-codes.json`, which only signed-in users of the namespace can read. The build fails if a code would end up in the page.

6. **Language packs.** For Japanese and Korean, `tools/i18n.mjs` writes `dist/lang-ja.json` and `lang-ko.json`: the translations of the page's own text (every `tr()` source) and of the training's texts (`textFields()`), the latter keyed by a 53-bit hash of their English, so a translation applies only to the English it was made from.

The result, `dist/coach.html` (about 2.7 MB), is uploaded as the document `public/coach/index.html`, and the packs next to it. Documents named `public/…` are served without sign-in, which is how a learner reaches the page before the IDE has signed them in.

**Languages at run time** (`shell/src/i18n.ts`). The page picks its language (`?lang=`, then the learner's choice, then the browser's), starts the IDE with `?locale=` in it, and fetches that language's pack before it draws the panel; it puts the pack's texts into the content in memory and keeps the English for **Show English**. Changing the language reloads the page. Every request to the AI coach carries `lang`, and `Coach.turn` adds a `<language>` block to the question (not to the cached system prompt).

## At run time

### Start and gates

`main.ts` loads the IDE into the frame, binds the sensor and reads the learner's token and namespace from the IDE's `AuthenticationService`. The panel shows a gate card instead of the labs when:

- the frame is still loading;
- the frame is on the sign-in page;
- the IDE is unreachable;
- the IDE is in another namespace than the kit's (**Switch for me**; labs that work across namespaces lift this for their own namespaces).

A section that needs to create resources also shows a card when the learner has no Developer rights in the namespace.

### A lesson

A course is a list of lessons, mirroring LearnDash's (`tools/check-portal.mjs` keeps them identical), and a lesson is a list of topics: lectures and labs. The panel shows one lesson at a time: the current topic (a video card, or a lab section's step card) with folds for the topics before and after it. When a section or video is done, the next one is what `nextIn` (`engine/labs.ts`) picks: the topic in progress, else the first not done after the last one done, so a lecture placed after a lab follows it; a video section ends straight into the next topic. After the last topic, the lesson's done card offers the next lesson of the course or of the learner's path.

### A step

1. The sensor turns the IDE into a small state object several times a second: namespace, project, open dialogs (by template), open menus, the active pane, unsaved work.
2. The engine evaluates the step's `verify` conditions on every tick and right after IDE events. UI conditions come from the sensor state. Server conditions (a resource, its fields, records, a handler's tasks) are REST reads as the learner, throttled.
3. A step whose conditions hold while the learner is on it is *done*. One that held before they arrived is *already done*. Either way only **Next** moves on: the learner is there to learn how.
4. **Show me** runs the step's `demo` in pointing mode: the locator finds each target, the overlay spotlights it, and the callout names it with the IDE's own label (`{{label:anchor}}`, read from the live control, so it matches the IDE's language).
5. **Do it** runs the same demo for real through the actuator: visible clicks with a ghost cursor, typing a character at a time, menus, drags, editors, then saves, waiting for each save to finish.
6. When nothing the step needs is on screen (after a reload, or a closed pane), Do it first opens the step's resource.

The actuator refuses three kinds of control:

- buttons inside danger styles;
- buttons whose label is one of the IDE's lose-work messages, read from the IDE's own translations;
- fields for secrets, passwords, tokens, keys and access tokens.

### A question to the coach

1. **The browser screens the message.** `coach/keys.ts` stops a message that contains something shaped like a key or token, and cleans the snapshot and lab text it sends along.
2. **It calls `Coach.turn`** with the message, the transcript (said / did / observed, kept in the browser), an IDE snapshot capped to a few thousand tokens, the current step (text, hints, status), the mode and the write scope.
3. **`Coach.turn` checks the limits:** the administrator's switches (`AcademyConfig`) and the learner's daily budget (`CoachUsage`).
4. **It runs the tool loop.** The model looks things up with its tools: `Kb.search` (the passages of the knowledge base that match a question, from the best documents or from one, such as the IDE user guide), `Kb.read` and `Kb.find` (whole documents, lists of documents), `Kb.recommendTraining`, and `Inspect.problems`, `Inspect.resource` and `Inspect.list` (the learner's namespace, never the kit). A tool call comes back to `Coach.turn`, which runs the procedure (`Coach.runTool`) and sends the results back as one plain message in `<tool_result>` tags, until the model answers (at most six lookups; then it is told to answer). Each tool first writes a progress line (`Coach.note`), which the panel polls (`Coach.progress`), so the learner sees what the coach is doing.
5. **The answer streams.** The panel asks for it (`stream`), and `Coach.turn` makes each model call with `io.vantiq.ai.LLM.submitPromptAsSequence` and the tools of `Coach.tools`: the reply text goes into the turn's progress record as the model writes it, and the panel, polling about three times a second, shows it growing. The evals use the other path, the GenAI procedure `Coach:reason` with the same tools as custom tools, which reports exact token counts; `verify.mjs compile` checks that the two definitions match. (Lookup results go back as plain text in both paths: with tool-call blocks in the history the streamed reply arrives in one piece at the end.)
6. **The reply ends with a coach block:** a fenced `coach` block holding JSON with the sources (`cite`), `coverage`, actions such as highlight, click, open a resource or `proposeChange`, and whether the model wants to see the result. The panel never shows it; `Coach.turn` parses it. Prompt caching: the system prompt carries a cache marker, and `TutorLLM`'s `model_kwargs.cache_control` caches the rest of each call, so later calls of a question read what came before from Anthropic's cache. `Coach.turn` adds up every call's tokens (exact on the evals' path, estimated from the characters sent and received when streamed), returns them as `stats` and writes one `CoachTurnStats` record per question (no text).
7. **`Coach.turn` screens the actions** with `Coach.policy`. A refusal or an empty answer becomes a fixed message.
8. **The browser screens them again** with `copilot/policy.ts` (the same rules), runs the UI actions and shows proposals as cards.
9. **The learner can rate the answer.** Under each answer: *Helpful?* 👍 👎. A thumbs down opens an optional box for what was wrong. `Coach.feedback` keeps the rating with the question, the answer and the comment in `CoachFeedback`; `node tools/feedback.mjs` lists them and turns thumbs down into draft eval cases.

### Co-pilot Apply

Before writing a proposal, `copilot/apply.ts` checks again:

1. the policy;
2. that the IDE is still in the namespace the proposal was made in;
3. that the resource's pane has no unsaved edits;
4. that the resource's `ars_version` is unchanged since the learner saw the diff.

It then writes, pinned to that namespace: a procedure as VAIL text, anything else as JSON, `?upsert=true`. It reads back compile errors, and closes and reopens the pane, because an API write never refreshes an open pane. Undo restores the earlier definition if nobody changed it since. Every outcome is recorded in `CoachAction` and goes back to the model as an *observed* line.

### Progress

The engine keeps progress per namespace and user in `localStorage` (`vantiqAcademy.v1.progress.<ns>.<user>`). `progressSync.ts`:

- sends events and changed sections to `Progress.record` every 5 seconds and when the tab is hidden;
- merges `Progress.mine` when a learner is bound, where the newer copy of each section wins.

`Progress.report` feeds `tools/report.mjs`.

### Labs that build one application

Some labs build one application across sections and labs: the Engine Monitor and the Foundations pump monitor. Their sections share a project, and `content/labs/<lab>/solution.json` holds each section's known-good result as operations: create, merge or put a resource, records, index entries. Those files are generated and proven by `tools/tutorial.mjs`, `tools/pumps.mjs` and `tools/engine-tutorial.mjs`. The panel uses them in three ways, each with a preview, writes as the learner, and Undo:

- **Readiness:** is the project there and open, and is the earlier sections' work in place? If not, it offers **Open it for me** or **Catch me up**.
- **Finish this section for me.**
- **Start this section over:** it computes what the earlier sections make of every resource this section or a later one touches, and writes that back.

## The backend

Package `com.vantiq.academy`, files in `VantiqAcademy/`:

| Resource | What |
|---|---|
| `Coach` service | `turn`, `reason` (GenAI procedure), `policy`, `config`, `systemPrompt`, `note`, `progress`, `recordAction` |
| `Kb` service | `find`, `read`, `fetch` (with a cache in `KbDoc` and a fallback when the KB is down), `rpc`, `subjects`, `logQuestion`, `recommendTraining` |
| `Inspect` service | `problems` (compile errors from `vailErrors`, runtime errors from rule snapshots of the last 24 h), `resource` (source credentials come back as `(hidden)`), `list`. All three skip `com.vantiq.academy.*` |
| `Progress` service | `record`, `mine`, `report`, `reset` |
| Types | `AcademyConfig` (switches: `llmEnabled`, `copilotEnabled`, `dailyTurnLimit`), `CoachUsage`, `CoachAction` (audit log), `CoachProgress` (progress lines of a turn), `KbDoc`, `LearnerEvent`, `LearnerProgress` |
| `TutorLLM` | Claude (`anthropic/claude-opus-5-5`), key from the secret `AcademyAnthropicKey` |
| `KbSource` | REMOTE source to the KB MCP server, `Authorization` from the secret `AcademyKbToken` |

Every public procedure must be in its service's interface, or the service fails to bind (`node tools/deploy.mjs iface <service>`). `tools/install.mjs` writes everything in dependency order and checks it compiles. See ADMIN.md for what it keeps on upgrade.

## Security model

- **The page.** A strict CSP (above). The page holds no secrets. It reads the learner's token from the framed IDE at call time and sends it only to the same Vantiq server.
- **Rights.** The coach can do only what the learner's session can do, in the namespace the IDE is in. Co-pilot writes are limited to `${learnerPkg}.*` plus what the current lab declares (`writes:`). The kit, other kinds, scripts that declare another procedure, `@secrets(` and more than two changes per turn are refused, in the browser and on the server (`tools/test-policy.mjs` runs one table against both). Steps marked `assist: none` allow pointing only.
- **Keys.** The coach never types into secret-like fields and never reads secret values. Messages and snapshots are cleaned of key-shaped text before they go to the model. `Inspect.resource` hides source credentials.
- **Unsaved work.** Do it never accepts a "leave without saving" or "discard" question for the learner. The one exception: when nothing but the view changed, such as a diagram fitted to the window.
- **Untrusted text.** Lab text, replies and KB excerpts are rendered by `markdown.ts`. It escapes HTML first, allows only http(s) links (opened in a new tab), and never renders images.
- **Model safety.** `evals/injection.yaml` has red-team cases: instructions planted in a procedure comment or a dialog, attempts to tamper with the kit, to read secrets or to escalate, out-of-scope writes, assessment steps. `tools/verify.mjs evals` reports any proposal that gets past the policy as a policy hole.

## How the coach depends on the IDE

The IDE's markup and internals are not a public contract, and they change between releases (1.45 redrew the event-handler canvas and moved agent skills, among other things). The coach keeps that dependency visible:

- **One place for the coupling.** Every control a lab touches is a named anchor in `content/ui-map/`. Each anchor has one or more find strategies, tried in order: an id, a `vn-click` or `ng-model` expression, a dialog's template, a CSS selector, a row by its name, a canvas node by its task name. A lab never contains a selector.
- **A drift check per server.** `tools/drift.mjs https://<server>` reads the server's public IDE files (no sign-in needed) and reports every anchor whose handle is gone. It also checks the IDE internals the shell uses (`MODELOSCOPE`, `newPaneFromKey`, the lose-work messages and others). The installer runs it before writing anything, and the weekly checks run it against dev every Monday, reporting the Vantiq version too (DEVELOPMENT.md, *Weekly checks*).
- **Facts written down.** How the IDE behaves (what saves when, which dialogs ask what, how canvases take synthetic mouse events) is recorded by date in [CLAUDE.md](../CLAUDE.md), where it was found.
