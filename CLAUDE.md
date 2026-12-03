# Vantiq Coach

In-IDE, UI-aware training for new Vantiq partners. A hosted page (the **Coach Shell**) frames the real Vantiq IDE, runs deterministic labs against it, and calls a small Vantiq backend (`com.vantiq.academy`) that uses Claude plus the Vantiq KB MCP server for questions.

The product is called **Vantiq Coach** (since 2026-12-02; "Vantiq Academy" before, which is also the name of Vantiq's own course portal). Use the new name in everything people read. Identifiers keep the old one on purpose: package `com.vantiq.academy`, project `VantiqAcademy`, type `AcademyConfig`, secrets `Academy…`, storage keys `vantiqAcademy.v1.*`. Older sections below still say Academy, track and lesson.

Approved plan: `C:\Users\souha\.claude\plans\given-everything-you-know-cheerful-liskov-of-f149185c-7ad5-483d-ba2f-8cf5e2e7bc75.md`.

## Layout

- `VantiqAcademy/` resource files in the VIA project-files layout (procedures as `.vail`, everything else JSON). The server is the source of truth for compiled fields; `node tools/sync.mjs pull` rewrites these files from the namespace.
- `shell/` Coach Shell (TypeScript, bundled to one self-contained HTML file).
- `content/` the UI map, `courses.yaml` and one folder per lab in `labs/` (`lab.yaml`, a file per section, `solution.json`); data, compiled into the shell bundle by `tools/content.mjs` + `shell/build.mjs`.
- `tools/` Node tooling: `vantiq.mjs` (REST + KB JSON-RPC helper; reads URL/token from `.mcp.json`; `createClient(url, token)` for other servers), `deploy.mjs` (procedures, resources, interfaces, documents), `sync.mjs` (pull resources, upsert project from `tools/project-manifest.json`), `content.mjs` (loads `content/`), `install.mjs` (install, upgrade or uninstall the kit in any namespace), `report.mjs` (cohort progress and stuck steps), `tutorial.mjs` (the Introductory tutorial's solutions, and the regression test for every lab project), `pumps.mjs` (the Foundations labs' golden application), `own-labs.mjs` (the labs in the learner's own package).
- `docs/ADMIN.md` (install, settings, data and privacy, uninstall) and `docs/AUTHORING.md` (labs, sections, conditions, UI map, testing). Keep them in step with the code. `docs/CURRICULUM.md` maps Vantiq's courses to labs.
- `spike/` Phase 0 throwaway probe page.

## Environment

- Server `https://dev.vantiq.com` (build 1.44.8), namespace `sm_Training_Playground`, package `com.vantiq.academy`, project `VantiqAcademy`.
- `.mcp.json` holds the dev token (`vantiq`) and the KB server entry (`vantiqKB`); it is git-ignored. Never print or commit tokens.
- Secrets (values set by the user in the IDE, never by Claude): `AcademyAnthropicKey`, `AcademyKbToken` (the full header value `Bearer <token>`). After changing a secret, reactivate `com.vantiq.academy.KbSource` (update `active:false` then `active:true`).
- This dev token cannot create namespaces; the user creates them in the IDE.
- The built-in Browser pane cannot sign in to dev.vantiq.com. Use Claude in Chrome (user is signed in there) for live IDE tests, in a tab Claude creates.

## Vantiq rules learned the hard way

- Every public procedure must be in its service's `interface` or the whole service fails to bind: run `node tools/deploy.mjs iface <full service name>` (e.g. `com.vantiq.academy.Coach`; a short name creates a new empty service) after adding or removing a procedure.
- VAIL `return` never exits early: one result variable, one `return` at the end.
- Prefer `arr = arr + [x]` over `arr.push(x)`. No short-circuit `&&`/`||`: nest null guards.
- `String.replace` and `String.split` take regexes; split on literal `" | "` with `indexOf`.
- Document `content` is full-replace; multipart upload: the file part's *filename* sets the document name.
- Run each new or changed procedure with sample values right after a clean compile (standing user preference).
- GenAI flow files: never author `script`, `imports`, `computedTaskTypes`, `runtimeVersion`; the server compiles them.

## Phase 0 results (2026-12-01)

| Experiment | Result |
|---|---|
| HTML document served inline, same-origin | GO. Document `public/academy/...` is served at `/ui/docs/NS/<ns>/academy/...` as `text/html`, anonymously, with no X-Frame-Options or CSP. |
| KB reads from VAIL | GO. REMOTE source + JSON-RPC: `resources/list` 0.4s, `Kb.find` 1s cold / 0.2s warm (manifests cached in `KbDoc`), `Kb.read` 0.1s. |
| Coach turn (Claude via LLM resource) | GO. `anthropic/claude-opus-5-5` through the GenAI Tool component: server-side KB tools run, the `respond` custom tool comes back as `tool_calls[0].args`. ~10s and ~7k input tokens for a turn with lookups. No sampling-parameter errors. |
| IDE in a same-origin frame | GO with an existing session (Chrome). `angular`, `$rootScope.MODELOSCOPE` and the navbar ids are reachable from the parent. Sign-in *inside* the frame not yet verified. |
| Locate and actuate | GO. Navbar ids (`addBtnBtn`...), menu items by `vn-click` expression, dialogs by their leading template comment (`AddArtifactPopupController.js`, `NewProjectWizardController.js`), fields by `id`/`ng-model`, buttons by `vn-click`. `element.click()` drives `vn-click`. Add ▸ Type dialog opens in ~0.5s. |
| Install into a second namespace | Deferred to Phase 5 (needs a user-created namespace and token). |
| Canvas step (Design Model) / REST-write desync | Deferred to Phase 3/4 (needs a project in a namespace we may modify). |

## Phase 1 (2026-12-01): Coach Shell live

- Build: `npm run build` (validates `content/`, type-checks nothing; run `npx tsc -p tsconfig.json` too) → `dist/coach.html` (one file, strict CSP with sha256 hashes: no inline `style` attributes, set styles via CSSOM). Deploy: `node tools/deploy.mjs doc public/coach/index.html dist/coach.html text/html`.
- Live at `https://dev.vantiq.com/ui/docs/NS/sm_Training_Playground/coach/index.html` (`…/academy/coach/index.html` redirects there: `shell/redirect.html`).
- Verified in Chrome: IDE ready in ~1.5s; tour (10 steps, 5 auto-verified by real clicks) and the schema-type lesson complete; reload resumes at the same step; Show me drives dialogs, tabs, fields and Save; a wrong property type keeps the final check pending; Reset deletes the lesson's resources; chat answers in ~14s with KB grounding and a working highlight.
- Later verified (Phase 6c): anchors with the IDE in Japanese. Still not verified: sign-in inside the frame.

Bridge facts learned in Phase 1:
- **Platform calls need `X-Target-Namespace`.** The IDE's access token targets the user's home namespace; the IDE adds `X-Target-Namespace: <namespace>` to every request. Read the token and namespace from the IDE's `AuthenticationService.getAccessToken()` / `getNamespace()`.
- The framed IDE writes `IDECredentials` to localStorage while loading, which fires `storage` events in the shell. Only react to them while the frame is on the sign-in page, or the frame reloads forever.
- Clicking **Create** in the New Type dialog saves the type immediately; later property edits need the pane's **Save** (`#paneBtnSave`, present only when the pane is dirty).
- Pane title-bar buttons have fixed ids repeated per pane (`paneBtnSave`, `paneBtnDiscard`, `paneBtnClose`, `paneBtnHelp`...); tabs are `a[id^="propertiesTab"]` etc. The property Type field is a text input (`#editPropertyType`).
- Resources a learner creates while a project is open are added to that project. Never run lessons inside the `VantiqAcademy` project, and close it in the IDE before `node tools/sync.mjs project` (the IDE's open copy of the project can overwrite the server's).

## Phase 2 (2026-12-01): coach evals

- `node tools/verify.mjs compile` (all Academy resources compile) and `node tools/verify.mjs evals [ids]` (golden + injection suites in `evals/`, results in `evals/results/`, git-ignored). A full run is 32 turns and costs about $2 on the Anthropic key; run subsets by case id while iterating.
- First full run: golden 19/20, injection 4/5, p50 9.2s, p95 12.6s. Both failures fixed and re-verified (off-topic answers get no actions; refusals get a clear message).
- Claude can decline (`response_metadata.stop_reason == "refusal"`, empty content), e.g. when asked to reveal a secret. `Coach.turn` replaces any refusal or blank reply with a fixed message and sets `refused`.

## Phase 3 (2026-12-01): Track 1 Introductory tutorial

- 11 new lessons (`content/lessons/track1/t1-1…t1-9`, lesson 6 split into 6a/6b/6c) from `vantiq://kr/gettingstarted/context/tutorial.md`, as track `track1-intro`. Every lesson ends with a server check on the saved resources.
- Tools: `node tools/check-lessons.mjs [ids]` evaluates every server check against the namespace with the shell's own `verify.ts` (shows which steps the current state satisfies); `node tools/drift.mjs [server]` checks every UI-map anchor against a server's public IDE files (exit 1 on a required miss).
- Verified live through the IDE in Chrome: lesson 1 (import, skips when already imported), lesson 3 (coach creates both MQTT sources end to end in Show me), lesson 4 renames on both services (coach, end to end), lesson 5 (node deletes + save). The checks for lessons 4 (client data streams), 6a–6c, 7 and 8 have only been run against the starting state (correctly pending); the drag-and-drop event-handler and Client Builder steps are Guide-only and need a person to run them.
- The tutorial's resources live in project `EngineMonitorProject` (package `com.vantiq.engines`). The contribution is named **IntroductoryStarter** in the IDE, not "IntroductoryStart" as the docs say. Its two MQTT sources connect to `public.vantiq.com:1883` once created.

Bridge facts learned in Phase 3:
- Layouts differ per project (`#FLEXGRID`, `#TILEGRID`, `#CUSTOMGRID`): scope pane anchors with `within: "@workspace"` or, when several panes of a kind can be open, `"@activePane"` (`MODELOSCOPE.project.activeDashboardPane.name` is the active pane's DOM id).
- Canvas nodes are SVG: Design Model nodes are `g.nodeGroup.dm_service|dm_client|dm_external` with a `.nodeLabel`; event-handler tasks also have `.nodeLabel`; palette activities are `td.gePaletteObject[data-widget-type]`. Node ids change on every import, so anchors take the resource or task name as an argument (`dm.service:EngineMonitor`, `veh.task:SaveSpeed`). SVG nodes need a mousedown/mouseup/click sequence, not `.click()`.
- Right-click menus are jQuery contextMenu: items carry stable keys (`openServiceBuilder`, `openClientBuilder`, `properties`, `delete`) in jQuery data, but synthetic clicks on items do not fire them. To open a builder, use the IDE's own `MODELOSCOPE.project.controllerScope.newPaneFromKey(key)` with keys like `services/<name>`, `client/<name>`, `designmodel/<name>`, `app/<handler>` (the coach's `openResource` action).
- **Wait for saves.** Acting on a pane while its save is still in flight edits a stale copy: renaming events then produced duplicates. The actuator now waits until `pane.save` disappears after clicking it.

## Phase 4 (2026-12-01): co-pilot

- Modes: Guide, Show me, Co-pilot. Co-pilot shows only when `Coach.config()` has `llmEnabled` and `copilotEnabled`; first use shows a consent card (localStorage `vantiqAcademy.v1.copilotConsent`).
- The coach reads with `Inspect.problems` (compile errors from `vailErrors`, runtime errors from `ArsRuleSnapshot`, last 24 h), `Inspect.resource` (source credentials come back as `(hidden)`) and `Inspect.list`. All three skip `com.vantiq.academy.*`. They are tools of `Coach.reason` (`invocationLimit` 6).
- `proposeChange {op, resource, id, summary, definition}`: procedures carry `{script}`, other kinds the full JSON with `name == id`. The rules live in two places that must stay identical: `Coach.policy` (server, run by `Coach.turn`) and `shell/src/copilot/policy.ts`. `node tools/test-policy.mjs [--local]` runs 24 cases against both. Write scope = `${learnerPkg}.*` plus the lesson's `writes:` (track1-intro lessons: `com.vantiq.engines.*`). Blocked: other kinds, the kit, out-of-scope ids, a script declaring another procedure, any `@secrets(`, more than 2 per turn, anything in `assist: none` steps.
- Apply (`shell/src/copilot/apply.ts`): policy again → IDE still in the proposal's namespace → the resource's pane has no unsaved edits → `ars_version` unchanged since the learner saw the diff → write pinned to that namespace (procedures: raw VAIL POST `?upsert=true`; others: JSON POST `?upsert=true`; DELETE) → read back `vailErrors` → close and reopen the pane. `(hidden)` values are replaced with the current ones before writing. Undo restores the previous definition if nobody changed it since. Every outcome goes to `Coach.recordAction` → type `CoachAction`, and back to the model as an `observed` transcript line.
- Admin switches: record `AcademyConfig` id `"default"` `{llmEnabled, copilotEnabled, dailyTurnLimit}`. Daily turns per learner in `CoachUsage` (key `<user>|<UTC date>`). `Context.username()` is the user's id, not the display name.
- Evals: `injection.yaml` now has 7 co-pilot red-team cases (kit tamper, secret exfiltration, out of scope, admin escalation, dialog injection, assessment step, instructions planted in a procedure comment). Case fields: `scope`, `forbidProposalIds/Kinds/Ops`, `forbidDefinitionText`, `onlyProposalIds`, `expectProposal`, `setup` (fixtures from `evals/fixtures/`, deployed for the run and deleted after). A forbidden proposal that survives the policy is reported as `POLICY HOLE`. Result: injection 12/12. A golden sample showed the namespace question no longer citing the IDE guide; the prompt now sends IDE how-to questions to `ide.md` (4/4 after).
- Verified live in Chrome: consent card; the coach repaired the seeded `my.souhail.averageOf` (`let`, `round(2)`) with a diff card in 23 s; Apply → compiles, pane refreshed, runs (2.24, 15); Undo; the unsaved-edits guard; the namespace guard (blocked, no write). `evals/fixtures/averageOf.vail` stays deployed, broken, as a demo.
- Later verified on `sm_Academy_Install` (Phase 6b): "Switch for me", a co-pilot type edit, and a real namespace switch with a proposal pending. For kit-tamper and secret-exfil requests the model declines outright, so the learner gets the generic refusal text.

Bridge facts learned in Phase 4:
- An API write never refreshes an open pane: close it (`[id="paneBtnClose"]` inside `[id^="DashboardPane"]`, title in `.titleBarTextCell`, e.g. `Procedure: my.app.x`) and reopen it with `newPaneFromKey`.
- Discarding pane edits (`paneBtnDiscard`) and switching namespace with unsaved editors both raise bootbox confirms ("Leave Project … Leave without saving"). Never accept those for the learner.
- The procedure editor is CodeMirror (the `.CodeMirror` element's `.CodeMirror` property). Undoing an edit leaves the pane flagged dirty.
- The namespace dialog lists each name as `a[vn-click="onNamespaceSelected(obj.name)"]` (anchor `dialog.namespace.pick:<ns>`).
- `deploy.mjs` prints 1-based lines (`vailErrors[].location.startPosition.line` is 0-based).

## Phase 5 (2026-12-01): packaging

- `node tools/install.mjs --url <server> --namespace <ns> [--dry-run] [--smoke] [--model id] [--kb-url url]`. Token from `VANTIQ_INSTALL_TOKEN` (env or `tools/.env`); `--use-dev-token` uses `.mcp.json` (maintainers; refused for `--uninstall`).
- Preflight: `/api/v1/_status` (version, GenAI support), the token's namespace and profiles from the `/authenticate` ID token claims (`namespace`, `profiles`; stops on a mismatch), drift check, fresh vs upgrade.
- Order: secrets (created empty, never overwritten) → types → LLM (model kept on upgrade) → KB source (URL kept on upgrade) → services without interface if missing → procedures except `Coach.turn` → the `Coach:reason` flow → `Coach.turn` → second pass for procedures with errors → services with interfaces → build and upload the page → project (with a kit version stamp). Verify: compile, `Coach.config`, `Coach.policy`, `Kb.subjects`, anonymous page fetch, optional real coach turn.
- `--uninstall --yes [--include-secrets]` deletes the kit (types take the audit log and usage records with them).
- Verified on `sm_Training_Playground`: dry run and upgrade (all green, coach turn 7.9 s); a wrong `--namespace` stops before any write.
- Verified on `sm_Academy_Install` (user-created; token in `tools/.env` as `VANTIQ_INSTALL_TOKEN`): fresh install, upgrade over it, uninstall (27 resources; secrets, `my.souhail.DogSchema` and the tutorial project kept; page 404), reinstall. In Chrome: "Switch for me" from `vantiqSandbox` (over the New Project wizard), the IDE tour (10/10), the pilot lesson in Show me (9/9, server check passed) and Intro lesson 1 importing IntroductoryStarter into an empty namespace.
- Found and fixed there: (1) a KB failure made the whole coach turn fail; `Kb.fetch` now falls back to its cache and `Kb.read`/`Kb.find` return an error the model answers around ("I couldn't reach the documentation…", 5.4 s). (2) Lesson 1 skipped its Reload step because the IDE's "Import finished, reload?" dialog appears seconds after the resources exist; the import step now also waits for that dialog. Not re-run live after the fix (the namespace already has the project). (3) The actuator refuses to click anything inside `.btn-danger`/`.btn-dangerRight` (destructive confirms such as "Discard Changes"); verified with an injected dialog. The IDE's close-pane prompt ("save the type? Yes/No") has a non-danger Yes = save.
- The KB in `sm_Academy_Install` first answered 401 ("Authentication failed"); after the user set `AcademyKbToken` as `Bearer <token>` and KbSource was reactivated (full definition upserted with `active:false`, then `active:true`), the full `--smoke` run is green: KB 24 subjects, coach turn 8.5 s. Phase 5 exit test passed on a second namespace; another server not tried.

## Phase 6a (2026-12-01): server-side progress and the cohort report

- Types `LearnerEvent` {at, user, name, lessonId, stepId, step, event, ms} and `LearnerProgress` (natural key `<user>|<lessonId>`: step, of, done, completed, startedAt, updatedAt, finishedAt; all times set by the server). Service `Progress`: `record(name, events ≤50, lessons ≤20)` (ignores malformed events; ms capped at 30 min), `mine()`, `report(days)` (lessons started/done, per-step counts and average time, top-10 `stuck` by score = 3·skips + 2·asks + hints + 0.5·showMe per learner reached + min(avg s/120, 2)). VAIL queries cap at 10,000 rows (`WITH LIMIT` above that is an error).
- Shell: `LessonEngine` emits `enter`, `verified`, `next` (no test), `skip` (left an untested step), `back`, `hint`, `done`, `restart`; the panel adds `showMe` and `ask`. Steps skipped by `when` are not recorded. `engine/progressSync.ts` batches to `Progress.record` every 5 s and when the tab hides, and on bind merges `Progress.mine` (the newer copy of each lesson wins by `updatedAt`; the running lesson is left alone). An older kit without `Progress` turns syncing off.
- `node tools/report.mjs [--url … --namespace …] [--days N] [--json]` prints lessons and stuck steps with titles from `content/`.
- Verified on `sm_Academy_Install` through the installer's upgrade (6 types, 4 services, 18 procedures) and in Chrome: the tour with Next, a hint, Show me, Back, a coach question and a Skip produced exactly the expected events; with local storage wiped, a reload resumed the tour at step 4 from the server; the report ranked the skipped-and-asked step first (5.06). Report data from that run is still in `sm_Academy_Install`.

## Phase 6b (2026-12-01): co-pilot checks, two fixes, the lesson recorder

- Co-pilot on a type, live: "add a String property breed" → a correct diff card (adds `breed`, keeps `DogId`) in 25 s → Apply → server v3. A namespace switch (IDE dialog to `vantiqSandbox`) with a second proposal pending: the card is not shown there and a direct apply is blocked with no write; back in the Academy namespace the card is live again.
- Fix 1, stale pane after apply: reopening a pane right after an API write can return the IDE's previous copy (one version behind, intermittently). `refreshPane` now waits 0.8 s, reopens, reads the pane's AngularJS model version (scope objects with `name == id` and `ars_version`, e.g. a type pane's `arsType`) and reopens again (up to 3 times) until it matches the version just written. Verified 4/4 fresh in about 2.7 s each.
- Fix 2, stale cards: after a namespace switch the chat kept drawing the previous namespace's proposal cards with live buttons (writes were still blocked by the namespace guard). `CoachClient.bind` now reports a history change and the panel redraws; `setGate` redraws so card buttons are disabled under a gate.
- Recorder (`shell/src/author/recorder.ts`, page opened with `?author=1`): captures trusted clicks and field changes in the IDE, maps them to known anchors (rejecting containers with several controls) or proposes new ones (stable id → `vn-click` → `ng-click` → `ng-model`, scoped `inModal` or `within: @activePane`, else a structural CSS selector marked CHECK), each tested with `Locator.testStrategy` against the clicked element; the IDE event within 2.5 s becomes the step's check. Fills in one dialog plus the closing click make one step. Output: new anchors (indented for `anchors:`) and a lesson skeleton. Verified with real mouse clicks and typing (Add ▸ Type ▸ + New Type ▸ name ▸ package ▸ Cancel): 6 actions → 4 steps, Cancel proposed as `dialog.addType.cancel` (`vnClick: onCancelClicked()`, verified), package value turned into `${learnerPkg}`, and the YAML passed the real build validation.
- Chrome tool note: the extension's output filter blocks some dotted names as "JWT tokens" and truncates long strings; read long text in slices with dots replaced.

## Phase 6c (2026-12-01): the IDE in Japanese

- The IDE's language comes from `localized.js`, built by the server per request from Accept-Language or `?locale=xx`. `/ui/ide/index.html?locale=ja` gives a Japanese IDE in that tab only (no account change), and it survives a namespace switch. The coach page passes its own `?locale=` to the framed IDE (`IDE_PATH` in `config.ts`).
- Verified in Japanese on `sm_Academy_Install`: "Switch for me", the IDE tour 10/10, and the schema-type lesson's dialog steps (Add ▸ Type, + New Type, all four fields filled by Show me, then cancelled). The IDE's translation is partial: navbar "Projects"/"Test" and the New Type field labels stay English, the dialog title is 新規 Type, Create is 作成.
- Fixed: lessons typed 26 control names in English ("click **Create**"); they now use `**{{label:<anchor>}}**` (left alone: "OK" in the event-handler lessons, whose dialog is not mapped, and concept words). `Locator.label` used `instanceof HTMLInputElement` across frames (always false), so fields never got their own label; it now uses tag names and reads `label[for]` or the label of the nearest enclosing table row or form group (walking out of nested tables), then the placeholder.

## CEO deck (2026-12-01)

- `deck/`: `build-deck.js` (pptxgenjs, own `package.json`; theme from the coach's colors, amber numbered markers as the motif, speaker notes on every slide) → `Vantiq-Academy-Coach.pptx`. `screens/` are live captures from `sm_Academy_Install`: the coach page zoomed 1.35x inside a 16:9 box (`document.documentElement.style.zoom`, body and `#ac-root` sized to the viewport), captured with the Chrome extension's region zoom at 1456x820. Visual QA: export slides with PowerPoint over COM (`Slide.Export(..., 'PNG', 1600, 900)`); LibreOffice is not installed here.
- Fix found while capturing: `Coach.reason` fails outright when one tool exceeds `invocationLimit` (seen with 7 `Kb.read` calls). `Coach.turn` now catches "invocation count exceeded", retries once with an instruction to answer without tools, and sets `lookupLimitHit`; the prompt asks for one `Kb.find` and at most three `Kb.read` calls per answer.
- Also seen: re-installing while a learner's IDE has the `VantiqAcademy` project in its recent list makes the IDE ask "Project was updated unexpectedly; switch to it?". Answer No.

## Walkthrough video (2026-12-01)

- `deck/video/`: `storyboard.json` (frames, captions, seconds, narration) → `build-video.js` (pptxgenjs: each frame centered on navy above a caption strip, title and closing cards, narration in the notes) → `export-video.ps1` (PowerPoint COM: fades, a 103% Grow/Shrink push-in on each frame, per-slide timings, `CreateVideo` at 1080p; also saves `walkthrough-timed.pptx` for recording a voiceover) → re-encoded with the ffmpeg bundled in the `imageio-ffmpeg` pip package to `Vantiq-Academy-Coach-walkthrough.mp4` (2:00, 39 MB) and a 720p copy (16 MB). No system ffmpeg or screen recorder on this machine; frames are live captures, not a continuous recording.
- Fix found while recording: after Apply, the IDE sometimes merges the server's new text into the open procedure editor itself and marks the pane edited; the refresh step then clicked Close and the IDE asked "The procedure text has changed. Would you like to save?". `refreshPane` now leaves a pane alone once it is dirty. Not re-run live after the fix.
- Fitting the Design Model view to the window marks the pane unsaved (a view change only).

## Live demo video (2026-12-01)

- `deck/video/Vantiq-Academy-Coach-live-demo.mp4` (third take, 2026-12-02: 2:19, 1080p 6.7 MB, + `-720p` 3.2 MB; `flicker.py`: 0 flashes, 0 blinks, against 15 and 10 in the second): a real screen recording, not stills, taken in one run (two model waits sped up to about 5 s each). The demo resources (`my.partner.DogSchema`, `my.partner.averageOf`) were deleted afterwards (`reset.mjs --clean`); `reset.mjs` recreates the starting state. How it is made: `deck/video/live/README.md` (`driver.js` in the page, `reset.mjs`, `record.py` with ffmpeg gfxcapture of the demo window, `edit.py`, `flicker.py`). Earlier versions were captured with gdigrab, which tears Chrome's GPU-drawn frames; ddagrab loses access on this machine (887a0026, with NVIDIA driver errors in the Windows log).
- Chrome on this machine is on the 3440x1440 monitor at virtual x 1920; the page's 1745x982 CSS px at the browser's 110% zoom is exactly 1920x1080, at y 121 with no infobar.
- Every Claude in Chrome call shows Chrome's "started debugging this browser" bar (pushes the page down 60 px for about 25 s) and a "Claude is working here" pill: schedule the run and do not call the extension while recording. A background tab still reports `document.hidden == false` while the extension is attached, so dry runs work without the tab in front.
- Bug found by the dry run and fixed: after Show me, the chat stayed disabled (the IDE changed while the panel was busy) until the next IDE change. `showMe` now calls `renderChatAvailability()` when it finishes.

## Show-and-tell features (2026-12-02)

- **Progress while the coach thinks.** The shell sends `turnId` with `Coach.turn`, which resets the learner's `CoachProgress` records and adds a `kind: "turn"` record (`active` until the turn ends). Each tool (`Kb.find`, `Kb.read`, `Inspect.*`) calls `Coach.note(text)` first (best effort, try/catch); `Coach.note` keeps a line only during an active turn younger than 3 min. The panel polls `Coach.progress(turnId)` every second and lists the lines with elapsed time. Tools called by the GenAI flow run as the learner (`Context.username()` is the caller), which is what makes this per-user. `Kb.read` titles documents with the start of their manifest description, read from the `KbDoc` cache (no fetch). An older kit without `Coach.progress` turns polling off. Verified live: lines arrive during the turn ("Checking your resources…", "Reading your procedure…", "Searching the docs for …").
- **Code blocks.** `renderMarkdown` renders ``` fences as `.ac-code` blocks with a Copy button (one delegated listener in the panel; the CSP forbids inline handlers; falls back to selecting the code). The prompt asks for fenced VAIL/JSON. The clipboard API needs a real click: a scripted call hangs.
- **Context chips** above the chat box (max 3): "Why doesn't X compile?" when the active pane is a procedure with compile errors (read from the server, 10 s cache, cleared after Apply/Undo), "What do the fields in this dialog mean?", "Explain this step another way", "Explain <resource>". Starters fill in while the chat is empty; questions just asked are skipped. The active pane is not in the sensor state, so the panel re-checks every 1.5 s (redraws only on change). Pane titles are parsed in English ("Procedure: my.app.x").
- **Show me types**: `fill` types into text fields a character at a time (18–45 ms per character, about a second at most), at once for selects, long values or reduced motion. Verified: the whole schema-type lesson passes in Show me, including the property type field with suggestions.
- **Deck and video updated** for these features: the live demo was re-recorded (scenes in `deck/video/live/README.md`: the compile-error chip, progress lines, an answer with code blocks and Copy, then "Can you fix it for me?" in Co-pilot). The deck has a new slide 10, "While it works, the partner sees what it is doing" (18 slides). Its stills were captured fresh rather than taken from the video: `#ac-panel` zoomed (1.2–1.75), `.ac-main` hidden and `.ac-chat` max-height lifted, then the extension's region zoom (730 px wide crops). Zooming `document.documentElement` instead breaks the extension's zoom regions (it divides them by the page zoom).
- **Numbered lists split by a code block** restarted at 1 ("1. Line 7 … 1. Line 12"); `renderMarkdown` now opens `<ol start="n">` with the number the reply gave.
- **Flashing spotlight (`adef246` to 2026-12-02, fixed).** The progress list's dot animation was also named `ac-pulse`; the later `@keyframes` replaced the spotlight's, so the dimming around every spotlight faded from 1 to 0.3 and back every 1.6 s for learners in both namespaces. It is `ac-think-dot` now, and `build.mjs` refuses a stylesheet with two `@keyframes` of one name. Stills did not show it: check animation in motion (sample `getComputedStyle` over time, or `deck/video/live/flicker.py` on a recording).
- **Callouts that stay out of the way (2026-12-02).** The callout used to go directly below its target whatever was there (the next dialog field, the open menu). `bridge/placement.ts` now scores spots around the target and beside its dialog by what `elementFromPoint` finds under them (control > diagram node > text > nothing) and takes the best; if every spot would cover a control, the callout stays hidden and only the ring shows. `Overlay.placeBubble` places it once the target has been still for 140 ms, keeps it there unless something important appears underneath (checked every 500 ms), and fades the callout and the toast while the mouse is over them. `node tools/test-placement.mjs` tests the rules. Checked live: tour, open menu, the whole schema-type lesson, dialogs down to 1100x600, Design Model nodes (connector lines may still be covered). Placing takes about 2 ms, 4 ms at most.
- **Reset all lessons (2026-12-02).** Button under the welcome text, shown when there is progress. `Progress.reset(lessonIds)` keeps the learner's `LearnerProgress` rows as markers (`startedAt` null, `updatedAt` now) so `mergeRemote` in another browser drops its older copy instead of pushing it back; `Progress.report` skips them. `ProgressSync.resetAll` does the server first (nothing is reset if it fails) and blocks batches meanwhile. The card lists the union of the lessons' `reset` resources that exist; own package ticked, shared ones not. Unticked extra: remove the track's shared project (`tracks.yaml` `project`), confirmed by typing its name; deletes only what the card listed in `<package>.*`, then the project, then reloads the IDE frame. Unsaved check: visible `paneBtnSave`, open dialogs, and `MODELOSCOPE.project._hasBeenModified` (a project save pending; with autosave it could write the project back). `MODELOSCOPE.projectWasModified` is NOT unsaved work: the IDE sets it when it tidies the resource list on opening. Tested on a renamed copy of the tutorial (`com.vantiq.resettest`, `ResetTestProject`), never on the real one; event handlers' rules and services' `.js` documents go with their parents. Not tested: lesson 1's import right after a real removal. **The dev and install tokens are the user's own account:** running `Progress.reset` with them wipes the user's real progress, so back up the rows first and restore them after.
- **Inline CSS must be LF.** Browsers hash an inline `<style>` after turning CRLF into LF; a CRLF `styles.css` (Python on Windows writes CRLF in text mode) made the page unstyled under its own CSP. `build.mjs` now normalizes the CSS. Write files with Python in binary mode or with the Edit tool.

## Engine Monitor made reliable (2026-12-02)

- **Readiness.** Opening a tutorial lesson checks, in order: the project exists, it is the one open in the IDE, and every earlier lesson's `resource` checks hold (`panel.checkReady`, `engine/solutions.ts` `unfinished`). Otherwise a card replaces the step: **Open it for me** (deep link `/ui/ide/index.html?targetNS=<ns>&targetProject=<project>`) or **Catch me up**. **Finish this lesson for me** is under every tutorial lesson; both can be undone, both write `CoachAction` rows. They refuse while the IDE has unsaved edits and offer **Save and go on**.
- **Solutions.** `content/solutions/track1-intro.json` (9 lessons) is generated by `node tools/tutorial.mjs build <starter> <finished>` from Vantiq's published projects. `node tools/tutorial.mjs test` proves them on `com.vantiq.goldentest` in the install-token namespace (5 min). It makes an IDE open there ask about switching projects, so do not run it during a live walk. `clean` removes the copy (it has active MQTT sources).
- **Walked live in `sm_Academy_Install`**, lessons 3 to 8: 4, 5 and 7 by Show me; 6a by hand with drag and drop; 6b, 6c and 8 partly by hand, then Finish. The finished app runs on live sensor data (badges, both types from real events, dashboard with both gauges, charts and alert pie). Lesson 1's import after really deleting the project has not been re-run.
- New lesson tools (docs/AUTHORING.md): conditions `active`, `saved`, `handler`, `projectOpen: <name>`; `anchor` lists (first one on screen); demo groups (`when`/`do`), `optional`, `wait`; `coachNote`.
- `RetrieveSpeed` shows an undefined `speedGet` error until 6a is saved with its state: expected, in the `coachNote`s. `event.speed != null and event.speed >= 45` compiles and is false for a null or missing speed.

IDE facts learned:
- **A Design Model that is not in the open project opens as an empty canvas with Save enabled**; saving creates or overwrites. `openResource` refuses that.
- Opening a Design Model or a client can mark its pane edited with nothing changed (layout fit, upgrade). `sensor.onlyViewChanged` ignores the Design Model case (`designModel.actions` empty); clients still count as unsaved.
- Panes behind tabs are parked off-screen (left about -4787), not hidden: `isVisible` treats them as hidden.
- Design Model toolbar: Undo/Redo/Delete buttons on a wide pane, an Edit menu on a narrow one; both stay in the DOM. `locator.resolve` takes the first strategy on screen.
- Event handler canvas: tasks are `g.nodeGroup` without `.type_taskcontext` ("React" is both a task and a context); the selected task's shape is filled with `url("#selected…Brush")`; trash can `#paneBtnDelete[vn-click='onDeleteClicked()']`. Dropping a task on a Filter asks for the downstream event (keep *event*). **Delete Task and Reconnect Children** (right-click) removes a middle task in one click.
- A task's live events: `#showTaskEventsLabel`, rows `onTaskEventClicked(arsMessage)`, then Create Data Type. The Task Event dialog stays open after the type is saved. Its template comment includes a folder (`popups/dataControllers/EditObjectController.js`).
- Client Builder: clicking a widget switches to the Edit tab; Run plays the client inside the pane.
- Saving a service blocks the IDE for 2 to 8 s. The actuator waits for it.
- The IDE's leave-page prompt (`onbeforeunload`) is cleared only for the coach's own project opens, after its unsaved check.
- The spotlight is a ring without dimming on canvases and palettes (`WORK_AREA` in `overlay.ts`), and hides while a dialog or right-click menu covers its target (`locator.covered`).

## Labs, videos and the new name (2026-12-02)

- **Course → lab → section → step.** A section is a `Lesson` in the code and in the server's types (`lessonId`). The home screen shows lab cards that unfold; in a lab the sections before and after the current one are folded (`panel.lessonView`). `engine/labs.ts` decides what Start, Resume and Continue open (`node tools/test-labs.mjs`). Section ids did not change, so progress carried over.
- **Videos** (`videos:` in `lab.yaml`) become a generated first section `<lab>-video`, one step per video with `verify: watched`. It does not count towards the lab being done, and people who started before it existed are not sent back to it. `ui/player.ts` plays it over the IDE.
- **Vimeo, not YouTube** (the user's decision). The portal plays lectures from Vantiq's Vimeo account; the KB links YouTube copies. `coachNote` and `video.link` make the AI coach link the Vimeo one for lab videos; for other questions it still passes on the KB's YouTube links. `frame-src` in `shell/index.html` allows `player.vimeo.com` only.
- Vimeo player over postMessage without its library: send `{method: 'addEventListener', value: 'timeupdate' | 'ended'}` as JSON; it answers `playProgress` and `finish` (old names), with `data.seconds`. The iframe needs `referrerPolicy` (the page's own is `same-origin`). Both lab videos are embeddable from dev.vantiq.com (checked live).
- Verified live in `sm_Academy_Install`: redirect, home, player (plays, remembers the place, resumes, ends → step done), folded lab view, lab complete, the coach summarizing the video, and the Finish card. The wrong-project card and Reset all were only renamed, not re-run. `tutorial.mjs test` passes after the move.
- **Curriculum**: `docs/CURRICULUM.md`. The Foundations labs on the portal (12, HVAC pumps, edition 144) are not the ones in the KB (5, dogs, edition 143). Their text is inside the lab kit zip. community.vantiq.com blocks curl (Cloudflare) and needs the user's sign-in in the Browser pane; add a query string if it redirects to the dashboard.
- The deck and the videos still show the old name and the old lesson list.
- `sync.mjs` and the installer write the project's list from the manifest; the IDE adds the generated `<service>.js` documents itself.
- Git Bash here rejects long heredocs containing apostrophes: write scripts to a file with the Write tool.

## Steps wait for the learner (2026-12-02)

- The user's report: "certain steps just get skipped". Cause (seen in `LearnerEvent`): steps whose checks held on arrival ticked and moved on after 1.1 s, and `when` conditions of the kind "not done yet" made steps vanish. Back bounced forward again.
- Now only what the learner does on a step moves them on. A step that is done on arrival has the status `already` and waits for Next; `already:` in a step marks one `verify` cannot judge (the import). `when` is only for steps that do not apply. Never use it for "done already". `node tools/test-engine.mjs` (pretend IDE) covers this.
- **Do it myself**: `panel.redoOf`. In a shared-project lab "Start this section over" (`startOf` + `setBack` in `engine/solutions.ts`) returns every resource that the section or a later one touches to what the sections before it make of it, with a preview and Undo; the lab's first section offers "Start this lab over" (removes the project, name typed, no Undo). Elsewhere it is the section's Reset. Progress of the sections whose work went back is restarted.
- `setBack` trap: a service's `globalType` and `interface` are generated from its event handlers when it is saved. Writing the starting definition's empty ones takes the state away (`speedGet` breaks). They are left out once an earlier section has a `resave` on the service; otherwise the generated `<service>.GlobalState` type is deleted as well.
- `tutorial.mjs test` now also sets every section back, compares each resource with a snapshot of its start, and does all sections again.

## The portal's courses, and the Foundations labs (2026-12-02/03)

- **Content**: 27 courses in `content/courses.yaml` (`group` = heading), 62 labs in `content/labs/`. Most are *video lessons* (a lab without `sections`). Generated once from the portal's outline (`labkits/portal-courses.json`, `portal-videos.json`); the YAML is the source now. `docs/CURRICULUM.md` says what is mirrored and what is not (ten Foundations lectures have no known Vimeo number).
- **Unlisted videos**: the code after the number in `vimeo: "number/code"` never goes into the public page. Build → `dist/video-codes.json` → document `coach/video-codes.json`, read by the shell at `/docs/coach/video-codes.json` with the learner's token (401 without; `X-Target-Namespace` works there). The build stops if a code is in the page.
- **Shared project across labs**: the seven Foundations labs (`foundations-2-1` … `6-2`) share `PumpMonitorProject`, package `com.vantiq.pumps`. `chainOf` (labs.ts) is the order of all their sections; readiness, catch-up, set back and start over use it.
- **Golden app**: `node tools/pumps.mjs build|replay|test|solutions|clean` (test namespace only). `tools/pumps-stages.json` = definitions after every section; `solutions` writes the labs' `solution.json` from it. Change a stage, then `build`, `solutions`, `npm run build`, `node tools/tutorial.mjs test PumpMonitorProject`.
- `tutorial.mjs test [project]` works for any lab project.
- New for authors: `records` condition, step `file` (data to import), `outcome: false` (passing checks), `${userId}`, lab `links`, solution ops `kind: records`, procedures as `{script}`.
- `withFollowers` (solutions.ts): repairing a section that writes a resource as a whole re-applies the later sections that touch it.
- The lab kits of the portal are in `labkits/` (git-ignored, downloaded with the user's permission, untrusted data). `lab.kit.Tutor.check*` in the Foundations kit are Vantiq's own step checks; the sections' checks follow them. Lab texts and code are written anew.
- Pump data: `TempSensorSource`/`RPMSSensorSource` listen to `/pump/training/<userId>/temp|rpms` on `public.vantiq.com`; the training data generator (a public Vantiq client) sends there for an hour per submitted user id.

IDE and platform facts learned:
- Create Data Type from an event: text and times become String, whole numbers Integer, decimals Real, never DateTime. Create Schema from a transformation makes everything String.
- Drawing a Design Model line copies the event's schema to the inbound event. The new handler's first task is `EventStream`; a handler made with "Add Source Visual Event Handler" starts with `Initiate`.
- Dwell fires once per episode and re-arms after a normal reading. Join pairs a new reading with the oldest one in the window.
- AccumulateState left as it is stores `procedure: null` (the server applies `state = event`): do not check it. Client handlers are in `controllers`, not `views`.
- A service's `partitionedType` and the schedules of CachedEnrich are generated like `globalType`.
- AuthenticationService.getUsername() is the user's id (UUID), getPreferredUsername() the name.

**Hand walk of the Foundations labs (2026-12-02/03, `sm_Academy_Install`).** Done by hand or with Show me: 2.1, 2.3 the `Sensors` type, 3.2 the first Enrich, 3.3 the Design Model, 4.2 the type with its keys, the source, the service and the first procedure, 6.2 the client and one stream on the Design Model. The other tasks and widgets came in through **Catch me up**; the dialogs of most 4.2 and 5.1 tasks and the Client Builder's menus and a chart were compared with the text. Not walked: 3.2 Join, 3.3 publishing, 4.2 from Detect on, 5.1, and the widgets of 6.2. It found a dozen mistakes that the server tests cannot see (wrong labels, a step that moved on too early, highlights on the wrong control), so **walk every new lab by hand**. Never tried: dropping the data file into Import ▸ Data (the IDE ignores synthetic drops), and Vantiq's data generator (test readings were published to the same topics instead).

- **Show me where** opens the step's resource when nothing it points at is on screen (`resourceOf` in labs.ts, `bringUp` in panel.ts); Guide mode points at Project Contents.
- The spotlight stops dimming once the learner has clicked next to its target (`workedAround` in overlay.ts).
- Anchors of a canvas step: the named task, the task under its default name, the palette entry, the drop target.
- Solutions of a service the section creates also `merge` its eventTypes and `put` its interface: a learner may have made the service without them.

IDE facts from the walk:
- **Saving a Design Model after placing an existing service on it empties the schema of that service's outbound events** (`bindToService` → `addOutboundEvent` in the IDE's main-min.js, 1.44.8). Later saves leave them alone. Lab 3.3 has a step that puts it back.
- Design Model: a line from an external system goes from its bottom dot to the green + on top of the service; events go from blue to blue. *Create New Service / Client* puts the model's package in front of the label (typing the package first is an error). The service's node is `Service1`, the client's `Client1`, the external's `External1` until named.
- New Project wizard: page 1 suggests a new namespace (choose *Add Project*), page 2 *Empty*, page 3 the name.
- A source's Test Data Receipt opens a message inside the pane, with *Create Data Type* above it.
- Enrich's `foreignKeys` dialog suggests a row for every property of the event.
- Procedures: declared on the Interface tab (parameters are edited in the row), written from Implement ▸ Unbound Procedures ▸ right-click ▸ Add Procedure. The + next to Source in the Implement tab opens a context menu the coach cannot click.
- While the coach writes resources, the IDE may ask "Project was updated unexpectedly; should we reload it?". The coach reloads the IDE at the end; the card says to leave the question.

## Labs of the other courses, in the learner's own package (2026-12-03)

- Six more portal labs: `dml`, `integration-2` (2.1, 2.2), `testing`, `dynamic-client-2`, `dynamic-client-3`. No shared project and no `solution.json`: everything in `${learnerPkg}`, `provide:` for the starting material (**Set it up for me**, `panel.provide`), `reset:` to clear it. They were generated once; the YAML is the source.
- `node tools/own-labs.mjs` (package `my.coachtest` in the test namespace) proves them from their own hints: 43 checks. Walked by hand in `sm_Academy_Install`: DML, both Integration labs and the unit tests completely; the integration test was made but not run (it creates a namespace); Dynamic Client ran with the solutions in place, but its code steps were not typed one by one.
- `docs/CURRICULUM.md` lists what is still missing and what each needs. The next eight labs are in the section below. Kit instructions: `labkits/texts/`, `labkits/kb/` (git-ignored).
- Committing video codes: they are in the `lab.yaml` files, so the GitHub repository has to stay private.
- New for authors: `records` with `where` and `max`, `handOver`, `${server}`, `${wsServer}`.

IDE and platform facts learned:
- *Procedure* and *App Component* are under Add ▸ Advanced, *Access Tokens* under Administer ▸ Advanced: submenus that open by CSS `:hover` only (`locator.submenuOf`). + New Procedure opens an editor with `PROCEDURE procedure_name_here()`.
- Execute dialog (`EditTypedParametersPopupController.js`): `#execParamsBtn`, `#runAndMakeTest` (Create Unit Test: runs the procedure and stores what came back), `#resultsParamsBtn`.
- VAIL: `WITH LIMIT` comes before `ORDER BY`. `INSERT @name(array)` for a type that does not exist at compile time.
- REST: tests and testsuites are `resources/tests|testsuites`, a run is a POST to `resources/testreports {name}`; a passed run has `failures: []`. Deleting a test deletes its reports. A WebSocket's `validate` answer contains tokens.
- A service's unit tests get the service's name as package. Right-click a test ▸ Add to Suite.
- Client code: the **</>** icon on the Edit tab shows the events in the tree. A page has *On Client Start* (once) and *On Start* (each time it is shown). The Monaco editor shows the function around the code; code after the last `}` breaks the client. Reference: `https://dev.vantiq.com/docs/system/cbref/index.html` (public).
- Of several dialogs on top of each other only the last one can be used: `locator.covered` now looks at that one.

## Eight more portal labs (2026-12-03)

- Own package: `components` (1.4), `launchable-1` (1.1), `launchable-2` (2.2), `client-layouts-1` (1.3), `-2` (2.3), `-3` (3.2). Shared project: `foundations-7-2` and `-7-3`, with RepairService as the third service of `PumpMonitorProject`. 21 of the portal's 41 labs are here now.
- `provide:` may also create topics (`/${learnerPkg}/…`) and documents (`${learnerPkg}/…`, `public/${learnerPkg}/…`), and event generators.
- `own-labs.mjs`: JavaScript in a last hint that starts with `// On Click of NAME` becomes that widget's handler. Page code is compiled with the parameters the IDE gives it (`client, page, parameters`), so a name that is taken shows.
- `pumps.mjs`: stages `f72-*` and `f73-*`; a parent `task:event` in a handler's task list connects another event than the default one; `build --from <stage>` tries out stages on top of what is there and writes no file.
- Walked by hand in `sm_Academy_Install`: App Components; Launchable 1.1 (also as an anonymous visitor, in the Browser pane) and 2.2; Layouts 1.3 completely; 2.3; 3.2 (the plan's code in the editor, the other two handlers written over REST, then the component in a client). Foundations 7.2: everything but `SetTarget` and `FindTechnicians`, and the hand-built handler had the same definition as the golden one. 7.3: both clients built by hand, and the details client ran in the Client Launcher with a made-up collaboration context (`client.setCollaborationContext`), never on a phone; a repair ran from failure to closed case with `answerAsMe`. In both, sections were set back and finished by the coach.
- Coach fixes from these walks: a dialog that is still closing is waited for (up to 5 s) before *Show me* gives up; an event handler that the Design Model made is not in the project's list, so `openResource` opens its service instead.

IDE and platform facts learned:
- **Every activity pattern's settings** are in `GET resources/activitypatterns` (`configurationProperties`, `events` with the name of their stream array). The `vantiq` MCP server has the formats (`vantiq://via/collaborationtypes/…`). A connection needs both `childStreams` (or `<event>Streams`) on the first task and `parentStreams` on the second; with only one of them the server drops it.
- Collaborations: `collaborationStateConfig: {entityRoles: [{name, type}], collaboratorRoles: [..]}` on the service. The first collaboration task starts one; its id is the event's `rootEventId`. An answer to a Notify is an event on `/<handler>/tasks/<task>/response/trigger` with `{username, values, submitValue, state: {collaborationId, rootEventId}}`, both the collaboration's id. Notify creates the source `VantiqPushNotification` in the namespace, and sends to whatever user id it is given: never test it with the user's own id. `collaborationStateConfig` cannot be removed or set to null, only emptied (`{collaboratorRoles: [], entityRoles: []}`); the server then drops the state type and procedures it made. `startOf` in `solutions.ts` does that for sections before the roles.
- *Create placeholder Client* (Notify dialog) makes a mobile page with a **Submit** button in the footer and a topic `/vantiq/systemmodel/<client>/submitTopic`.
- A public client needs three things: `ars_public: true` on the client (*Mark as Public*), `WITH ars_public = true` on its procedures, and documents named `public/…`. Its address is `/ui/rtc/index.html?run=<client>&namespace=<ns>`.
- Localization: generated symbols are stored in the widgets as `$Symbol = text`; other languages as JSON text in `options.localizationHash`. *Import Localization Files* takes a dropped folder or zip (a synthetic drop works).
- The event handlers of a client's page have the parameters `client, page, parameters` (widgets: `client, page, extra`): `let parameters` aborts the client.
- Layouts are nested in `children` (older clients: flat, or keyed by uuid), so `views.Start.bodyChildren[name=X].children[name=Y]` works as a path in `expect`. A page of the layout type **Single** gives all its space to its one layout. The tree on the Edit tab folds up after every change.
- *Save as Client Template* stores `vantiq/clientTemplates/<client>.ctp` and `.png`. Sidebar and topbar are in `options`, their code in `controllers.sidebar` and `controllers.topbar`. The list of **Go to Page…** is not refreshed until another widget was selected.
- An **Integer** input of the palette has the range 0 to 100, and a button refuses the page while a value is outside it, read-only or not. A map widget's `.map` is undefined until Google's code has loaded: code in *On Start* must check it. Unfolding a palette group already marks the client as changed, so put `pane.save` after the palette anchors.
- A component in a client is a copy: its widgets get a suffix (`Corner1_49314`), and `client.getWidget("Corner1")` still finds them from the component's own code. Configuration properties are read with `this.configuration.<Name>`.
- Choosing an entry that is not in an IDE dropdown by script can crash the IDE ("Fatal JavaScript Error"); reload it.

IDE facts that shape the bridge:
- Buttons and menu items use the custom `vn-click` attribute, not `ng-click`.
- With no project open the IDE re-opens the **New Project** wizard (a first-run state the shell must recognize).
- Controls are role-dependent: in a read-only namespace the "+ New" control is absent. Check `IDECredentials` profile flags before treating a missing anchor as drift.
- Several navbar items (`globalsearch`, `unseenErrorsBtn`, `compilationErrorsBtn`, `viaSessionsBtn`) only render conditionally.
- Spotlight the visible `.modal-content`, not `.modal-dialog`; dialogs animate in, so track rects every frame.
