# Vantiq Academy Coach: authoring guide

How to write lessons, point them at IDE controls, check the learner's work, and test the result. Lessons are data (YAML) compiled into the coach page; no lesson code runs on the server.

## Where things live

| Path | What |
|---|---|
| `content/tracks.yaml` | Tracks: an ordered list of lesson ids under a title |
| `content/lessons/<track>/*.yaml` | One lesson per file |
| `content/ui-map/ide.yaml` | The UI map: named anchors for IDE controls |
| `shell/` | The coach page (TypeScript). `npm run build` compiles content and code into `dist/coach.html` |

Workflow: edit YAML, run `npm run build` (it validates every lesson against the UI map and stops on errors), run `npx tsc -p tsconfig.json` if you touched code, deploy with `node tools/deploy.mjs doc public/academy/coach/index.html dist/coach.html text/html` (or re-run `tools/install.mjs`), reload the coach page.

## Record a lesson first

The fastest start is the recorder. Open the coach page with `?author=1` added to its URL (for example `…/academy/coach/index.html?author=1`), click **Record** in the *Lesson recorder* card, do the task in the IDE the way a learner should, and click **Stop**.

- Every click becomes a step. Its check comes from what the IDE did next: a menu opened (`menuOpen`), a dialog opened or closed (`modalOpen`/`modalClosed`), a pane opened (`paneOpen`). With none of those, the check is `clicked`.
- Field changes in one dialog, plus the click that closes it, become one "Fill in the dialog" step with `fill` demo actions. Your learner package in a value becomes `${learnerPkg}`. Password and secret fields are never captured.
- Controls the UI map already knows use their anchor. For others, the recorder proposes a new anchor from the same text-free handles the locator uses (a stable id, `vn-click`, `ng-click` or `ng-model`, scoped to the dialog or the active pane), and checks it finds exactly the control you clicked. Anything it could not verify, or that needs a structural selector or a canvas node, is marked `# CHECK`.
- **Copy YAML** gives you the new anchors (already indented to paste under `anchors:` in `content/ui-map/ide.yaml`) and a lesson skeleton.

Then write the real text, hints and title, add a server `resource` check as the last step, and build. The recorder gets the mechanics right; the teaching is still yours.

## A lesson

```yaml
id: t1-p-schema-type                 # unique, also the progress key
title: Create your first schema type
track: track1
minutes: 8
summary: One or two sentences shown on the lesson card.
sources:                             # KB documents the lesson is based on (for authors and the coach)
  - vantiq://kr/lab/context/_143_FounLabStartCheck.md
requires:
  project: true                      # a project must be open
  developer: true                    # the learner needs Developer rights
reset:                               # what "Reset lesson" deletes (only these, only if they exist)
  - kind: types
    id: ${learnerPkg}.DogSchema
writes: ["com.vantiq.engines.*"]     # extra names co-pilot may change in this lesson (always: ${learnerPkg}.*)
steps:
  - id: fill-type
    title: Name it and create it
    anchor: dialog.newType.name      # the control spotlighted when the step starts
    text: |
      Fill in the dialog, then click **{{label:dialog.newType.create}}**.
    verify:                          # all must hold; the step then ticks itself
      - modalClosed: AddTypePopupController.js
      - paneOpen: DogSchema
    demo:                            # what "Show me" does (or points at, in Guide mode)
      - { type: fill, target: dialog.newType.name, value: DogSchema }
      - { type: click, target: dialog.newType.create }
    hints:
      - Shown one at a time when the learner asks for a hint.
    kb:
      - uri: vantiq://kr/type/manifest.txt
        note: Types
    assist: full                     # full (default) | guide | none (assessment: highlights and tips only)
```

Rules of thumb:

- One action per step, phrased the way the IDE labels it. Never type a button or menu name: write `**{{label:<anchor>}}**`, so the text shows what the learner's IDE shows (the IDE is translated into Japanese and Chinese, and only partly: some labels stay English). A typed "**Create**" tells a Japanese learner to click a button that reads 作成.
- Give every step that changes something a `verify`. A step without one waits for **Next**.
- Prefer a server check (`resource`) as the last step of a lesson: it proves the work was saved, whatever route the learner took.
- Name learner resources with `${learnerPkg}` (`my.<username>`), so a whole cohort can share a namespace.
- Make `demo` match what a person would do: real clicks and typing on visible controls. If a step can't be demonstrated reliably (drag and drop, canvas drawing), leave `demo` out; Show me then highlights the anchor.

### Text placeholders

| Placeholder | Becomes |
|---|---|
| `{{label:<anchor>}}` | The control's visible label in the learner's IDE (falls back to the UI map's English `label`) |
| `${learnerPkg}` | The learner's package, `my.<username>` |
| `{{ns}}`, `{{user}}` | The current namespace and user name |

Text is Markdown-lite: `**bold**`, `*italic*`, `` `code` ``, numbered and bulleted lists, links.

### Conditions (`verify` and `when`)

Conditions describe a state, not an event. They are re-checked every 400 ms. `when` skips the step unless it holds when the step is reached (for example, skip "Open a project" when one is open).

| Condition | Holds when |
|---|---|
| `menuOpen: <anchor>` | That navbar menu is open |
| `modalOpen: <template>` / `modalClosed: <template>` | A dialog whose template comment is this (e.g. `AddTypePopupController.js`) is open / not open |
| `anchorVisible: <anchor>` | The control is on screen |
| `projectOpen: true\|false` | A project is open |
| `paneOpen: <text>` | A pane's title contains this text (use a resource name, never a label) |
| `treeHas: <text>` | Project Contents lists an entry containing this text |
| `namespace: <ns>` | The IDE is in this namespace |
| `clicked: <anchor>` | The learner clicked this control since the step started |
| `resource: {kind, id, expect}` | A REST check of a saved resource, run with the learner's session (see below) |
| `not: <condition>` | The condition does not hold |
| `any: [<conditions>]` | At least one holds |

`resource` checks read `GET /resources/<kind>/<id>` and compare fields. `expect` maps a dotted path to an expectation:

```yaml
- resource:
    kind: types
    id: ${learnerPkg}.DogSchema
    expect:
      role: schema                         # plain value (strings compare case-insensitively)
      properties.name.type: String
      properties.age: "*"                  # present
      properties.legacy: "!"               # absent
      description: { contains: dog }
      indexes: { minItems: 1 }
      properties: { matches: "breed" }     # regex over the JSON of the value
- resource:
    kind: designmodels
    id: com.vantiq.engines.EngineMonitor
    expect:
      "contents.objects[label=Sensors]": "*"        # list[key=value] picks the first matching element
      "contents.objects[label=DataWarehouse]": "!"
```

`node tools/check-lessons.mjs [lessonIds]` runs every `resource` check against the namespace and shows which ones the current state satisfies. Use it to confirm a check passes on a finished example and fails on the starting state.

### Demo actions

| Action | Fields | In Guide mode |
|---|---|---|
| `highlight` | `target`, `note` | same |
| `callout` | `text` | same |
| `click` | `target` | highlighted only |
| `fill` | `target`, `value` | highlighted, with "Type: value" |
| `openResource` | `resource` (types, services, procedures, clients, sources, designmodels, collaborationtypes), `id` | not run |

Clicking `pane.save` waits until the save finishes. Acting on a pane while its save is in flight edits a stale copy.

## The UI map

An anchor is a stable name for one IDE control. Lessons, demos and the AI coach refer to controls only through anchors.

```yaml
nav.add:
  find: [{ id: addBtnBtn }]          # strategies, tried in order
  menu: addBtnBtnList                # the dropdown this button opens
  label: Add                         # English fallback label
  about: Create any resource         # one line for the AI coach
nav.add.type:
  find: [{ vnClick: "MODELOSCOPE.onAddArtifact(MODELOSCOPE.ResourceType.TYPE)" }]
  parent: nav.add                    # must be opened first (the actuator opens it)
dialog.newType.name:
  find: [{ ngModel: arsType.name, inModal: AddTypePopupController.js }]
dm.service:
  find: [{ css: "g.nodeGroup.dm_service", named: "$1", within: "@workspace" }]
```

Strategies (never visible text: the IDE is translated):

| Key | Matches |
|---|---|
| `id` | Element id |
| `vnClick`, `ngClick`, `ngModel` | Exact attribute value (`vn-click` is the IDE's own click attribute) |
| `css` | A structural CSS selector |
| `modal` | A visible dialog by its leading template comment |
| `ctxKey` | An item of the open right-click menu, by its key |
| `named` | With `css`: keep the element whose node label or text equals this; `"$1"` makes it an argument anchor |
| `within` | Search scope: a CSS selector, `@workspace` (the pane area in any layout) or `@activePane` |
| `inModal` | Search only inside the dialog with this template |

Argument anchors are used as `base:arg`, for example `dm.service:EngineMonitor`, `veh.task:SaveSpeed` or `dialog.namespace.pick:<ns>`. The build rejects an argument on an anchor that takes none, and a missing one on an anchor that needs it.

Other fields: `optional: true` for controls the IDE renders only sometimes (a miss is not drift).

Finding a handle for a new control: open the IDE's public templates (`/ui/ide/templates/...`, readable without signing in) or inspect the live IDE. Prefer, in order: an id, a `vn-click` or `ng-model` expression, a dialog template plus a field, then a structural selector. Scope pane controls with `@workspace` (layouts differ per project) or `@activePane` (several panes of one kind can be open).

`node tools/drift.mjs [https://server]` checks every anchor against a server's IDE build and exits 1 when a required one is missing. Run it for each new Vantiq release and before installing on another server.

## Testing

- `npm run build`: content validation (unknown anchors, conditions, actions, duplicate ids, track references).
- `node tools/check-lessons.mjs`: server checks against the namespace.
- `node tools/drift.mjs`: anchors against the IDE build.
- Walk the lesson in the coach page in both modes: Guide (every highlight lands) and Show me (every demo runs). Then do it wrong on purpose, and check that the final verification stays pending.
- Walk it once more with `?locale=ja` on the coach page URL: the framed IDE opens in Japanese for that tab only (nobody's settings change). Anchors never use text, so they should all still resolve; check that the step text shows the IDE's own labels.
- `node tools/test-policy.mjs`: co-pilot rules, in the browser and on the server (run it after changing either).
- `node tools/verify.mjs evals [ids]`: the AI coach's golden questions and red-team cases (`evals/questions.yaml`, `evals/injection.yaml`). These call the model and cost money; run single cases while iterating.

## Finding the hard steps

Once learners use a lesson, `node tools/report.mjs` (or `--url … --namespace …` for another installation) lists the steps where they get stuck: skipped, asked the coach about, needed hints or Show me, or took long. Typical fixes: split a step that asks for two things, add a hint that names the exact control, point `anchor` at the control the learner actually needs first, or add a `when` so a step that does not apply is skipped automatically. Step ids are the join key between lessons and the report, so keep a step's `id` when you reword it, and give a step a new id when its meaning changes.

## Adding a lesson to a track

1. Write `content/lessons/<track>/<id>.yaml`.
2. Add its id to the track in `content/tracks.yaml`.
3. If it creates resources, list them under `reset`. If co-pilot should be able to fix resources outside `${learnerPkg}`, list their names under `writes`.
4. Build, check, deploy, walk it.
