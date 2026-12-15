# Vantiq Coach: authoring guide

How to write labs, point them at IDE controls, check the learner's work, and test the result. Labs are data (YAML) compiled into the coach page; nothing of them runs on the server.

A **course** holds **lessons** (`units` in the content and the code), and a lesson holds **topics** in order: lectures (videos) and **labs**. A lab is hands-on work: **sections** made of **steps**, and optionally *walkthrough* videos of the lab being done. The courses of the Vantiq Academy have exactly the structure they have in LearnDash on community.vantiq.com (see *Mirroring LearnDash* below). The panel shows a lesson as one thing, with the finished and the coming topics folded up around the current one. In the code a section is a `Lesson`, and every video is a generated one-step section. [CURRICULUM.md](CURRICULUM.md) maps Vantiq's courses to labs.

## Where things live

| Path | What |
|---|---|
| `content/courses.yaml` | The home screen: the start courses, the training paths, and the order of all courses |
| `content/courses/<course>.yaml` | A course: its title, its LearnDash slug, and its lessons with their lectures and labs in order |
| `content/portal/learndash.txt` | LearnDash's published courses, exported (the ground truth of `tools/check-portal.mjs`) |
| `content/portal/learndash-ja.txt`, `-ko.txt` | LearnDash's Japanese and Korean Foundations courses: their titles are the coach's in those languages |
| `content/i18n/ja.yaml`, `ko.yaml` | The translations: pairs of English and Japanese or Korean (see *Translations*) |
| `content/labs/<lab>/lab.yaml` | A lab: title, summary, walkthrough videos, order of its sections, shared project |
| `content/labs/<lab>/<section id>.yaml` | One section per file |
| `content/labs/<lab>/solution.json` | The finished state of each section, generated (see *Solutions*) |
| `content/ui-map/*.yaml` | The UI map: named anchors for IDE controls (`ide.yaml`, plus one file per group of labs) |
| `shell/` | The coach page (TypeScript). `npm run build` compiles content and code into `dist/coach.html` |

Workflow: edit YAML, run `npm run build` (it validates every section against the UI map and stops on errors), run `npx tsc -p tsconfig.json` if you touched code, translate what changed (*Translations*), deploy with `node tools/deploy.mjs doc public/coach/index.html dist/coach.html text/html` and the language packs (`… doc public/coach/lang-ja.json dist/lang-ja.json application/json`, the same for `ko`), or re-run `tools/install.mjs`, then reload the coach page.

## Adding a lab

1. Make a folder `content/labs/<lab>/` with a `lab.yaml`:

   ```yaml
   title: Build a real-time engine monitor
   summary: One or two sentences for the lab's card.
   walkthrough:                         # optional: recordings of the lab being done (LearnDash shows them on the lab's page)
     - youtube: n808rkynQTw             # same fields as a lecture (see "Adding a course")
       title: "Watch it done: Lab 2.1: Services & Sources"
       seconds: 179
   project: { name: EngineMonitorProject, package: com.vantiq.engines }   # only for a lab in a shared project
   needs: [openai-key]                  # optional: labs whose results this one uses
   namespaces: ["${learnerTag}_Catalog"]   # optional: namespaces the learner makes during the lab (see below)
   links:                               # labs of this lesson that only the course portal has
     - { title: "Lab 5.5: Agents and Skills", url: https://community.vantiq.com/courses/… }
   sections:                            # in order; each is <id>.yaml in this folder
     - t1-1-import-project
   ```

2. Write each section (next chapter), and list its id under `sections`. A section takes 5 to 20 minutes.
3. Put the lab in a lesson of a course: a topic `- lab: <folder>` in `content/courses/<course>.yaml`, where it belongs among the lectures. Every lab is in exactly one lesson; the build refuses a lab in none or in two.
4. If sections create resources, list them under `reset`. If co-pilot should be able to fix resources outside `${learnerPkg}`, list their names under `writes`.
5. Build, check, deploy, walk it.

**Referring to another section**: write `{{section:t1-5-clean-model}}`. The build turns it into "section 5", so texts stay right when sections move. Never type a section number.

## Adding a course

A course is a file `content/courses/<course>.yaml`, and its id goes into `courses` of `content/courses.yaml` (the order of the search and of the courses in no path) and into the `courses` of every path it belongs to.

```yaml
title: Applications Developer Foundations Course   # LearnDash's title, verbatim
portal: applications-developer-level-1              # LearnDash's slug; only for a course that mirrors one
group: Start here                                   # heading of a course in no path (Tutorials)
units:                                              # the lessons, in order
  - title: "Lesson 2: Vantiq Project Resources"
    topics:                                         # in order: lectures and labs, as LearnDash has them
      - video:
          youtube: DH3UGtZfk7E                      # or vimeo: 1234475151 (the number in the player's address)
          title: 2.1 Service Sources
          seconds: 262
          uri: vantiq://kr/source/context/…         # its transcript, so the AI coach can answer questions about it
          text: |                                   # optional: what to look out for
            …
      - lab: foundations-2-1
      - video: { youtube: UEXD_4qYhEQ, title: "Schema & Standard Types", seconds: 297 }
```

- **A lecture is a section of its own**, `v-<video id>`, with one step `watch-<video id>`. The same video in two places is one section: watched once, it counts in both. Walkthroughs are optional and never count towards a lesson being done.
- **A lesson is done** when every section of its labs is done; a lesson without a lab when every lecture is watched.
- **What comes next** in a lesson (`nextIn` in `engine/labs.ts`): the topic in progress; else the first one not done after the last one done, so a lecture placed after a lab comes after it; else the first unfinished lab section. After a lesson, the next one of the course, then of the learner's path (`unitAfter`).
- **A course the portal does not have** (Getting started, the tutorials, the short videos): one lesson per lab, its lectures first. Leave out `portal`.

**The home screen** is folded categories: the lessons of the `start` courses (the IDE tour, agentic coding, the OpenAI key) under one heading, *Getting started* (open while Continue points into it), then a category per training path (`paths`: `id`, `title`, a one-line `summary`, and all its `courses` in the order a learner takes them, the start ones included), then the courses of no path by `group` (Tutorials). A course may be in several paths; the short how-to videos are four courses (`videos-*`) placed in the paths they serve. A course unfolds into its lessons, a lesson into its topics. A learner takes one path: once they have one, the other paths fold into one row, *Other training paths*, where each can be shown again (`vantiqAcademy.v1.pathsShown` in the browser) or made their path. The learner's path opens by itself: set with *Make this my path*, by `?path=<id>` on the page, or on its own when the learner starts a lesson that only one path has. *Continue* and the lesson after a finished one follow that path (`pathUnits`, `pathNext`, `unitAfter` in `engine/labs.ts`, tested by `node tools/test-labs.mjs`). The build refuses an unknown course in `start` or a path, a course listed twice in a path, and a path without a summary.

**Progress from before lessons** (2026-12-14): a lab's videos used to be a section `<lab>-video`. The engine turns every watched `watch-<id>` there into a done `v-<id>`, in the browser and in rows merged from the server (`carryVideos` in `engine/lesson.ts`, tested by `node tools/test-engine.mjs`).

**Unlisted videos** play only with a code. Write `vimeo: "1226084149/207b25e728"` (number/code, as in the player's address after `h=`). The page can be read by anyone, so the build keeps codes out of it: they go to `dist/video-codes.json`, which the installer uploads as the document `coach/video-codes.json`. Only signed-in users of the namespace can read that. The build stops if a code would end up in the page. After adding one: `node tools/deploy.mjs doc coach/video-codes.json dist/video-codes.json application/json`.

**Videos** play from Vimeo or YouTube, large, over the IDE. The step ticks itself when the video ends or the learner clicks **I've watched it**; **Skip the video** is always there, and a lesson with a lab counts as done without its videos. Closing the player keeps the place. Use Vantiq's own recordings: open the lecture on the course portal and take the number from the player's address (`player.vimeo.com/video/<number>`); `https://vimeo.com/api/oembed.json?url=https://vimeo.com/<number>` gives its `duration`, and an error when embedding is not allowed. Watch it once inside the coach page: a video restricted to the course site does not play here.

**YouTube** is for lectures whose newest recording, or only copy, is on Vantiq's training channel (`vantiq_training`, mostly unlisted): `youtube: <id>`, the 11 characters after `youtu.be/`. The knowledge base lists every one it knows in its video indexes (`vantiq://kr/<subject>/context/videos.md`), with the transcript that goes in `uri`. Take the newest edition (the number in front of the file name, `145_…` for 1.45), wherever it is; between two copies of the same edition, the one the portal plays. In a course that mirrors LearnDash, always the video LearnDash plays (`check-portal.mjs` holds you to it). Vantiq replaces YouTube copies when it re-records a lecture (the old id then gives 404): check with `https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=<id>` (401: embedding not allowed). The player uses `youtube-nocookie.com`; unlisted YouTube videos need no code.

**`needs`** names labs that have to be done first (also a lab of a shared project, as long as this lab is not in one itself: there course order covers it). Before each section the coach looks at the `resource` checks of those labs. If one does not hold, a card offers the missing section, with a way back afterwards, *Check again* and *Continue anyway*. All AI labs need `openai-key`.

**Ids are for good.** Section and step ids are the keys of learners' progress and of the cohort report. Folder names of labs are too, for their videos. Change titles freely.

**A shared `project`** is one the whole namespace works in. Several labs may name the same one (the Foundations labs do): their sections then build on each other in course order, across labs. The coach then checks, before each section, that it exists, is open in the IDE, and has the earlier sections' work. "Start this lab over" in its first section removes it. "Reset all labs" offers to remove each of them. The package needs at least three parts and cannot be the coach's own.

## Mirroring LearnDash

The Vantiq Academy courses (`portal:` set) have the structure of the published courses in LearnDash: the same course and lesson titles, and the same topics in the same order, quizzes left out. A lab topic of LearnDash ("Lab 2.1: …", "GenAI Builder Class Labs") is a lab of ours with that title, and the videos on its page are the lab's `walkthrough`. A lesson's own video (LearnDash's *Introduction to …* lessons) is a lecture with the lesson's title.

- `node tools/check-portal.mjs` compares every mirrored course with `content/portal/learndash.txt`: titles, lessons, topics and video ids. It exits 1 on any difference and lists LearnDash courses that no course mirrors. Run it after changing a course file.
- To refresh the export: sign in to community.vantiq.com with a role that may read LearnDash's REST API (an administrator or course editor), open the browser's console there, paste `tools/learndash-export.js` and save what it prints as `content/portal/learndash.txt`. It only reads. Then run the check and change the course files until it passes; new lectures need their `seconds` (and `uri` where the knowledge base has the transcript). The weekly checks (DEVELOPMENT.md) read LearnDash every Monday and report when it no longer matches this export.
- Unpublished courses, lessons and topics are left out, and so are the Japanese and Korean copies of English courses (they play the same videos).

## Translations

The coach is written in English and shown in Japanese or Korean from `content/i18n/ja.yaml` and `ko.yaml`: pairs of English and translation, in the order learners meet them. A reviewer may edit any translation there.

- **The page's own text** is every `tr('…')` and `trParts('…')` in `shell/src`: the English is written at the call, as a literal (the build stops otherwise), with `{name}` for values: `tr('Step {n} of {count}', { n, count })`. Write whole sentences: never build one from English pieces, and give singular and plural their own sentences.
- **The training's text** is what `textFields()` in `shell/src/i18n.ts` lists: titles and summaries of paths, courses, lessons, topics, labs and sections, step titles and text, source chip notes, the `text` and `note` of demo actions, and solution summaries. Hints and coach notes go to the AI coach only and stay English.
- **A translation belongs to its English.** When you change an English text, its translation no longer applies and learners see your new English until it is translated again. Run, after a build:
  - `node tools/translate.mjs status`: what is missing in each language, and what translating it would cost;
  - `node tools/translate.mjs run`: translate what is missing, by machine (the coach's own model, in the namespace of the `.mcp.json` token; it costs money);
  - `node tools/translate.mjs check`: every translation keeps its English's `{placeholders}`, `{{tokens}}`, `${variables}`, code and links (`run` refuses translations that do not);
  - `node tools/translate.mjs prune`: drop translations whose English is gone.
  Then build and deploy the page with its language packs.
- **The machine's rules** (in `tools/translate.mjs`): IDE resource names stay in English inside the translation, as Vantiq's Japanese IDE shows them (Service, Project, Design Model), and names of IDE controls in bold stay as they are, except the coach's own buttons (**Next**, **Set it up for me**...), which get the names the page shows (`translate.mjs buttons`, also done by `run`); the titles of the Foundations course come from LearnDash's Japanese and Korean courses (`content/portal/learndash-ja.txt`, `-ko.txt`, put in with `translate.mjs seed`, marked `from: learndash`, never changed by the machine).
- **Write English that translates:** keep code, names and values in backticks or `{{…}}`, and use `{{label:<anchor>}}` for IDE control names in step text: the learner sees them in the IDE's own language. Step titles and callouts do not expand labels, so "The Add menu" stays "Add メニュー" beside a Japanese IDE's 追加: name controls there only when it matters.

## Record a section first

The fastest start is the recorder. Open the coach page with `?author=1` added to its URL (for example `…/coach/index.html?author=1`), click **Record** in the *Lab recorder* card, do the task in the IDE the way a learner should, and click **Stop**.

- Every click becomes a step. Its check comes from what the IDE did next: a menu opened (`menuOpen`), a dialog opened or closed (`modalOpen`/`modalClosed`), a pane opened (`paneOpen`). With none of those, the check is `clicked`.
- Field changes in one dialog, plus the click that closes it, become one "Fill in the dialog" step with `fill` demo actions. Your learner package in a value becomes `${learnerPkg}`. Password and secret fields are never captured.
- Controls the UI map already knows use their anchor. For others, the recorder proposes a new anchor from the same text-free handles the locator uses (a stable id, `vn-click`, `ng-click` or `ng-model`, scoped to the dialog or the active pane), and checks it finds exactly the control you clicked. Anything it could not verify, or that needs a structural selector or a canvas node, is marked `# CHECK`.
- **Copy YAML** gives you the new anchors (already indented to paste under `anchors:` in `content/ui-map/ide.yaml`) and a section skeleton.

Then write the real text, hints and title, add a server `resource` check as the last step, and build. The recorder gets the mechanics right; the teaching is still yours.

## A section

```yaml
id: t1-p-schema-type                 # unique, also the progress key
title: Create your first schema type   # no number: its place in the lab gives it one
minutes: 8
summary: One or two sentences, shown as a tooltip in the list of sections.
sources:                             # KB documents the section is based on (for authors and the coach)
  - vantiq://kr/lab/context/_143_FounLabStartCheck.md
requires:
  project: true                      # a project must be open
  developer: true                    # the learner needs Developer rights
reset:                               # what "Reset section" and "Reset all labs" delete (only these, only if they exist)
  - kind: types
    id: ${learnerPkg}.DogSchema
writes: ["com.vantiq.engines.*"]     # extra names co-pilot may change in this section (always: ${learnerPkg}.*)
coachNote: |                         # facts the AI coach should know during this section (e.g. an error that is expected)
  The error on RetrieveSpeed goes away once {{section:t1-6a-speed-handler}} is saved.
steps:
  - id: fill-type
    title: Name it and create it
    anchor: dialog.newType.name      # the control spotlighted during the step; a list = the first one on screen
    text: |
      Fill in the dialog, then click **{{label:dialog.newType.create}}**.
    verify:                          # all must hold; the step then ticks itself
      - modalClosed: AddTypePopupController.js
      - paneOpen: DogSchema
    demo:                            # what "Do it" does, and what "Show me" points at
      - { type: fill, target: dialog.newType.name, value: DogSchema }
      - { type: click, target: dialog.newType.create }
    hints:
      - Tips for when the learner is stuck. Not shown on the card: they go to the AI coach with the step, which uses them in its answers.
    kb:
      - uri: vantiq://kr/type/manifest.txt
        note: Types
    assist: full                     # full (default) | guide | none (assessment: highlights and tips only)
```

Rules of thumb:

- One action per step, phrased the way the IDE labels it. Never type a button or menu name: write `**{{label:<anchor>}}**`, so the text shows what the learner's IDE shows (the IDE is translated into Japanese and Chinese, and only partly: some labels stay English). A typed "**Create**" tells a Japanese learner to click a button that reads 作成.
- Give every step that changes something a `verify`. A step without one waits for **Next**. Give none to a step that asks people to try something and look (talk to a client, execute twice): it would tick on the first click and take the text away.
- Prefer a server check (`resource`) as the last step of a section: it proves the work was saved, whatever route the learner took.
- Name learner resources with `${learnerPkg}` (`my.<username>`), so a whole cohort can share a namespace.
- Make `demo` match what a person would do: real clicks and typing on visible controls. If a step can't be demonstrated reliably (drag and drop, canvas drawing), leave `demo` out: the card then has **Show me** (highlights the anchor) but no **Do it**.
- When nothing the step points at is on screen (after a reload, say), **Do it** opens the resource the step works on, and **Show me** points at Project Contents and names it: the one in its own `demo` or checks (`handler`, `active`, `saved`), else the nearest one before it in the section. Make sure an early step of every section names one.
- For a step that drops a task on an event handler, list as `anchor` the task under its final name, the task under its default name, the palette entry, and the task to drop it on. The highlight then follows the work.
- Walk the section by hand in a test namespace before learners do. The regression test proves the checks and the solution, not that the text names the right control or that a step waits for all it asks for.

### Labs in the learner's own package

Not every lab needs a shared project. For exercises on data, tests or a small client, work in `${learnerPkg}`: learners do not get in each other's way, no `project` and no `solution.json` are needed, and **Reset section** (`reset:`) deletes what a section made. `content/labs/dml`, `integration-2-1`, `testing`, `components`, `launchable-1` and `-2`, `client-layouts-1` to `-3`, `dynamic-client-2` and `-3` are examples.

- `provide:` in a step is a list of operations (`{ kind, id, create }`, or `{ kind: records, id, rows }`), all in `${learnerPkg}`. Topics are named `/${learnerPkg}/…`, documents `${learnerPkg}/…` or `public/${learnerPkg}/…` (a text document such as an SVG is `create: { fileType, content }`). The card shows **Set it up for me**: the coach creates what is missing, lists it in the open project and reloads the IDE. The step needs a `verify` that says when it is all there, and a step before it that asks for an open project of the learner's own.
- It may also create embedding LLMs, semantic indexes (their entries are the learner's step), and GenAI procedures (`kind: genaiflows`, id `<service>:<name>`). Never secrets.
- For an exercise in VAIL use two steps: *write* (checks the procedure's `script` and `vailErrors: "!"`) and `<id>-run` (checks the records, or `clicked: dialog.execute.ok` when nothing changes). Put the complete solution into the last hint.
- `node tools/own-labs.mjs [lab …]` proves such labs in the test namespace: it writes the provided material, uses the code of every last hint (VAIL, JavaScript, bash, WebSocket JSON; JavaScript that starts with `// On Click of NAME` becomes that widget's handler), and then the step's checks must hold, and must not have held before. Steps that only exist in the IDE are listed as not covered: walk those by hand.
- More proofs: `{ kind: rules, id, set: { script } }` (or a last hint whose ```vail block is a `RULE`) saves a rule; `{ test: <full name> }` runs a test and waits for its report; `{ pause: <seconds> }` waits (a timeout that has to pass). A `{ kind: clients }` proof makes that client the one later JavaScript hints go into.
- `--pkg my.<name>` proves in a package of its own, so that several labs can be proven at the same time (no package may begin with another's: `my.ctclient` and `my.ctfloor`, never `my.coachtest.x`). `--one-ns` reads every check in the test namespace whatever namespace it names (labs across namespaces; the other namespaces are the learner's to make).
- `proof:` in a step tells that tool what the learner does in dialogs and what must come out. It is not part of the page. `{ kind, id, set }` writes a resource, `{ widget, of, set }` changes a widget of a client (and adds it when `set` has a `type` and there is none of that name), `{ skill, of, examples }` makes a procedure of an agent a skill, `{ entries, data }` fills a semantic index, `{ run, with, answers, gives }` runs a procedure (`gives` is a regular expression over the JSON; `keep: x` keeps the result for `{{x}}` in later ones), `{ publish, with, on, answers, hears }` publishes a service event and waits for another.
- **No key is needed for that:** while something runs, the OpenAI models of the package are replaced by a stand-in (LangChain's `FakeListChatModel`) that says the first of `answers`. It cannot call tools. For that there is `--real`: it also runs the proofs that have `real` (a regular expression for what a real model should say) instead of `gives` or `hears`, with the OpenAI key in the secret `CoachTestOpenAIKey`. A person sets that secret in the IDE, and the answers cost a little. It is in `sm_Training_Playground`, so run `--real --main`: `--main` works there with the token of `.mcp.json`, in the same package `my.coachtest`. The tool also removes the collaborations of the package, which outlive their services.
- **Agents in a lab.** Give every agent the learner's model in its *Advanced Agent Extension Options* (`https://vantiq.com/agents/requestDispatch`: `llm`), and an agent that a Discussion widget talks to *Discussion Creation* off (`https://vantiq.com/agents/discussion`: `creationDisabled: true`). With it on, the widget of 1.44.8 waits for the agent's discussion record, which only a client call to `onDiscussionInserted` delivers, and shows every answer inside "The General thread is in auto-create mode but the expected Discussion … never appeared". Name the agent and skill switches in plain text: `{{label:…}}` reads the label of another row for these checkboxes. Right after a procedure is added to a service, the first save of the service can drop a skill switch and its examples: say so in a hint. `{ skill, of, examples }` proves a skill; the stand-in model cannot drive an agent, so agent steps need `real` proofs.

### Labs in more than one namespace

Catalogs, assemblies, deployments and VCS need namespaces besides the coach's. They are made in the IDE (**Administer ▸ Namespaces**, **⊕ Namespace**), by the learner or by Do it; whether one exists already: `records: { type: system.namespaces, where: { namespace: "${learnerTag}_Field" } }` (no `ns`: every namespace lists them). List them in `lab.yaml` under `namespaces`, each with `${learnerTag}` in its name so that a cohort's learners do not collide (the build insists). While such a lab is open and the IDE is in one of them, the namespace card does not block the lab: the coach goes on there, and after a reload it offers **Go on here** besides **Switch for me**. Progress and the chat stay with the coach's namespace.

- Checks in another namespace: `ns: "${learnerTag}_Field"` on `resource` and `records`. They run with the learner's session and `X-Target-Namespace`. A result that comes back from another namespace is ignored (the token's home namespace answers while the named one does not exist yet).
- Vantiq's own resources: `records: { type: system.catalogs }`, `system.nodes`, `system.logs` (for example `where: { message: { "$regex": "…" } }` for a log line written in another namespace), `system.namespaces`. A `records` check only counts rows and asks the server for `ars_namespace` alone (namespace records carry the namespace's encryption key).
- `needs` may name a lab of a shared project (`foundations-7` needs `foundations-4-2`).
- Partitions: check the members of a partition, not its constraint alone, which holds as soon as the partition exists: `'partitions[constraint={"ars_properties.Type":"edge"}].members': { matches: ["SenseService", "TempMQTT"] }`. The IDE saves the project with every move.
- Tokens (catalog tokens, access tokens for an Edge node) are the learner's: steps say they land on the clipboard and where to paste them. Never put one in a check, a demo or a hint. Do it refuses fields whose model ends in `.secret`, `.password`, `.token`, `accessToken` or `apiKey`. A step that needs a token gets `handOver: true` and a demo that fills everything else and ends with a `callout` on the token field (the Edge node template, `nodePane.accessToken`).
- **Opening a project by name**: the Projects menu lists only recent projects (`nav.projects.item:<name>`). When it is not there, open `nav.projects.manage`, fill `dialog.projects.filter` and click `dialog.projects.open:<name>` (the scratchpad helper `open_project` does both).
- A new namespace made with **Connect to Catalog** chosen was not connected in two of three tries, without an error. Such a step says so in its text and ends its demo with a group for that case: open `nav.show.catalogs` and a `callout` on `catalogsList.add` that says where the token comes from (`c71-subscribe`, step `ns`).
- `proof:` for `own-labs` may run and stop event generators: `{ generator, op: run }`, `{ generator, op: stop }`, with `wait` (seconds) to let it work.

`handOver: true` in a step says that Do it only does the beginning, so the coach does not complain that the check does not pass yet.

### Text placeholders

| Placeholder | Becomes |
|---|---|
| `${server}`, `${wsServer}` | The address of the Vantiq server, and the same for WebSockets |
| `{{label:<anchor>}}` | The control's visible label in the learner's IDE (falls back to the UI map's English `label`) |
| `${learnerPkg}` | The learner's package, `my.<username>` |
| `${learnerTag}` | The same without `my.`, for names that are not in a package: namespaces, projects, environments, nodes |
| `${coachNs}` | The namespace the coach is installed in |
| `${userId}` | The learner's own user id (a UUID), for example in an MQTT topic |
| `{{section:<id>}}` | "section 5": the number of another section of the same lab |
| `{{ns}}`, `{{user}}` | The current namespace and user name |

Text is Markdown-lite (no tables): `**bold**`, `*italic*`, `` `code` ``, numbered and bulleted lists, links.

### Conditions (`verify` and `when`)

Conditions describe a state, not an event. They are re-checked every 400 ms.

**Only what the learner does moves them on.** When the conditions come to hold while the learner is on the step, it ticks and the next one opens. When they hold already as the step is reached (an earlier run, a colleague, a pane that happens to be open), the step stays on screen as *Already done*, with its text, until the learner presses **Next**.

- `already: <condition>` marks a step as done on arrival when `verify` cannot tell. Example: "Open Projects ▸ Import…" when the project exists and importing again would overwrite it.
- `when: <condition>` is for steps that do not apply: unless it holds as the step is reached, the step is passed over without a word (the IDE's reload question, when the IDE did not ask). **Never use it for "this is done already"**: the learner would lose the step and never learn it.

| Condition | Holds when |
|---|---|
| `menuOpen: <anchor>` | That navbar menu is open |
| `modalOpen: <template>` / `modalClosed: <template>` | A dialog whose template comment is this (e.g. `AddTypePopupController.js`) is open / not open |
| `anchorVisible: <anchor>` | The control is on screen |
| `filled: <anchor>` | The field is on screen and not empty (a folder the IDE remembered: the VCS dialogs' `demo` syncs when it is filled and hands over with a `callout` on the field when it is not) |
| `projectOpen: true\|false\|<name>` | A project is open / none is / this one is |
| `active: <kind>/<id>` | The pane in front shows this resource (`services/com.acme.Orders`, `clients/…`, `designmodels/…`) |
| `saved: <kind>/<id>` | No open pane has unsaved changes to this resource |
| `handler: {id, expect}` | The visual event handler, or the GenAI procedure `<service>:<name>`, as it is in the editor right now, saved or not (see below) |
| `paneOpen: <text>` | A pane's title contains this text (use a resource name, never a label) |
| `treeHas: <text>` | Project Contents lists an entry containing this text |
| `namespace: <ns>` | The IDE is in this namespace |
| `watched: <video id>` | The learner watched this video (its Vimeo number or YouTube id) since the step started (the video steps use it) |
| `clicked: <anchor>` | The learner clicked this control since the step started |
| `resource: {kind, id, expect, ns}` | A REST check of a saved resource, run with the learner's session (see below); `ns` reads it in another namespace |
| `records: { type, where, min, max, ns }` | The type holds at least `min` (1 if nothing is given) and at most `max` records that match `where` (REST query syntax, for example `{ Status: cancelled }`). `max: 0` means none, and only counts when the type exists. `type: system.testreports` and the like look at Vantiq's own resources, `type: ArsSemanticIndexEntry` with `{ indexName, status: loaded }` at the entries of a semantic index |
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

`handler` checks tick a canvas step the moment the task is right, before the learner saves. `expect` paths start at `tasks.<name>` (`pattern`, `configuration.<property>`, `configuration.childStreams`) or `contexts.<name>`:

```yaml
- handler:
    id: com.vantiq.engines.EngineMonitor.SensorReading0
    expect:
      tasks.SaveSpeed.pattern: AccumulateState
      tasks.SaveSpeed.configuration.childStreams: { contains: PublishSpeed }
      tasks.Analytics: "!"
```

Still end the section with a `saved` and a `resource` check. Check what must be true, not the only way to do it: a filter may be stored as a Visual Filter or as a VAIL condition.

`node tools/check-lessons.mjs [lessonIds]` runs every `resource` check against the namespace and shows which ones the current state satisfies. Use it to confirm a check passes on a finished example and fails on the starting state.

Two more fields of a step:

- `file: { name, rows }` offers the rows as a JSON file to save, for a step that imports data.
- `outcome: false` says that the step checks something passing (switch the sources off, then on again). It then does not count when the coach looks at whether the section's work is there.

### Demo actions

Every step card has **Show me**, which points at each target in turn, and, when the `demo` has something to do, **Do it**, which performs it in the IDE. A step that is done already is only shown, never done twice. There is one mode for this (*Guide*); *Co-pilot*, where an administrator allows it, adds the AI coach's change proposals.

| Action | Fields | With Show me (pointing) |
|---|---|---|
| `highlight` | `target`, `note` | same |
| `callout` | `text`, `target` (optional): with a target the text stands next to that control, scrolled into view, and stays there after Do it when it is the demo's last action (a hand-over: "paste your token here"); without, a toast. `${…}` works in `text` and `note` | same |
| `click` | `target` (also an item of a right-click menu, `ctx.*`: click the button that opens the menu first, as `svc.impl.procedures.add` then `ctx.addProcImpl`) | highlighted only |
| `fill` | `target`, `value`, `append: true` to add the value at the end of the code an editor already has (unless it is there): a lab that builds one event's code step by step (text fields; lists, by value or by the text shown, also the name in front of a description in brackets, or the one choice that ends with `_<value>` (catalogs carry the server in front), and an error when the list has no such choice; tick boxes with `true`/`false`; CodeMirror and Monaco editors such as `dialog.markdown.editor`, `dialog.object.editor`, `proc.editor` and `cb.code`) | highlighted, with "Type: value" |
| `click` with `right: true` | opens the right-click menu of a canvas task or node (then click a `ctx.*` item) | highlighted, "Right-click …" |
| `click` with `shift: true` | adds a canvas task to the selection, as Shift+click does (GenAI Builder: select several tasks, then `gab.enclose` and `ctx.encloseInConversation`) | highlighted |
| `drag` | `target` (a palette entry), `to` (where it goes), `dx`/`dy` (pixels from its center): the Client Builder's and the Design Model's palettes; an entry of a tree moves with HTML5 drag events (an assembly's Visible Resources) | highlighted, "Drag it onto …" |
| `upload` | `target` (a file chooser such as `dialog.import.file`); the step's own `file` unless `value` and `name` are given | not run |
| `pause` | `seconds` (at most 120), `text`: waits with a message (a capture collecting events, a client running for a moment) | not run |
| any | `optional: true`: skip it when its target is not on screen (Save when nothing changed) | |
| any | `wait: <seconds>`: how long the target may take to appear (the next live event), at most 30 | |
| `openResource` | `resource` (types, services, procedures, clients, sources, designmodels, collaborationtypes, eventgenerators, llms, semanticindexes, genaiflows, documents), `id` | not run |

A group runs only while its condition holds, so Do it can carry on from half-done work:

```yaml
demo:
  - when: { anchorVisible: "veh.task:Analytics" }
    do:
      - { type: click, target: "veh.task:Analytics" }
      - { type: click, target: veh.delete }
  - { type: click, target: pane.save, optional: true }
```

`doOnly: true` on a group keeps it out of Show me: use it for what only matters while doing, such as closing a pane to get a fresh copy, or a second try when the server check shows the first one was lost (the agent skill steps of `multi-agent-1` do both: right after a procedure was added, the first save of the service's old copy can drop the skill switch).

Aim for a `demo` that does the whole step, so that a learner can let the coach do an entire lab. `handOver: true` is for what Do it really cannot do (a drag onto a canvas, a file from the learner's computer). Typing code into an editor is fine: Do it waits a moment after typing and changes the text once more, because the IDE starts listening to a new editor only a moment after showing it (code set at once into a fresh *Add Public Procedure* editor was lost, and Save stored the template).

Doing canvas steps:

- **Event handlers and GenAI procedures**: no palette drag. Right-click a task (`{ type: click, target: "veh.task:EventStream", right: true }`), then `ctx.linkNewTask`, fill `dialog.newTask.pattern` (the pattern's name, e.g. `Filter`) and `dialog.newTask.name`, click `dialog.newTask.ok`. Settings: right-click the task, `ctx.configureTask`, click `task.setting:<setting>` (the value link of that row) and fill its editor (`dialog.union.value` for a condition), or fill `task.settingField:<setting>` when the row has a field of its own; then `task.settings.ok` and `pane.save`. A new handler: `svc.impl.eh.add`, `ctx.newVisualEventHandler`, `dialog.newHandler.event`, `dialog.newHandler.name`, `dialog.newHandler.ok`.
- **Client Builder**: `{ type: drag, target: cb.palette.text, to: cb.canvas, dx: …, dy: … }` drops a widget at that point of the page. Client code: `cb.editTab`, `cb.events` (if the tree does not show the events), `cb.event:On Start`, fill `cb.code` with the function's **body** only (the IDE keeps `function …(client) {` and `}` read-only and takes the body back out on Save), `cb.code.save`, then `pane.save`.
- **Design Model**: drag `dm.palette:External` (or `New Service`, `Service`, …) onto `dm.canvas`; *Service* and *Client* open the Add dialog, where `dialog.addResource.item:<full name>` places that resource. Lines: right-click `dm.output:<node label>` (`<node>/<CONNECTOR>` when a node has several output dots), `ctx.createConnection`, fill `dialog.connection.target` (and `dialog.connection.connector`), `dialog.connection.ok`.

More patterns (the Foundations labs use all of them; scratchpad helpers of 2026-12-07 generated them):

- **Tasks with several outputs** (LoopWhile, Notify, Dwell): fill `dialog.newTask.upstream` (`whileTrue`, `firstResponse`, `response`) in the Link New Task dialog. A Visual Filter: `dialog.union.kind` *Visual Filter*, then per row `dialog.union.addItem`, `dialog.union.itemName`, `dialog.union.itemOp`, `dialog.union.itemExpr`. Intervals (a Dwell's duration, CachedEnrich's refresh): `dialog.union.interval` or `task.interval:<setting>`, then `dialog.interval.value` and `dialog.interval.units` (plural above 1: *seconds*). A list of choices next to a setting (clientName ▸ *Create placeholder Client...*): `task.settingMenu:<setting>`, `task.menuChoice:<text>`. Tick boxes of a checklist (Analytics operations): `task.option:<label>`.
- **GenAI Builder**: `link_new` works the same with `dialog.newAITask.*`; a Code Block setting opens `dialog.code.language` and `dialog.code.editor` (its OK compiles the code on the server, so Do it waits up to 12 s for the dialog to close). A new CodeBlock task opens its settings at once (the code is required). Enclosing tasks: click the first, `shift: true` on the others, `gab.enclose`, `ctx.encloseInConversation` (or Optional, Loop, Map, Repeat). A prompt's message list: `dialog.array.insertAt:<row from the end>` inserts above that row, then `dialog.array.msgType:<row>` (*placeholder*, *system*, *human*…) and `dialog.array.msgVariable:<row>`.
- **Collaborations**: Implement ▸ `svc.impl.state`, `svc.impl.collabState`, `svc.impl.entityRoles` (dialog `dialog.entityRoles.*`), save; then `svc.impl.gsep` unfolds *Generate State/Entity Procedures* and `svc.impl.gsepRole:<role>` ticks a role, which writes its procedures at once.
- **Handlers the Design Model made**: `openResource` of the handler opens its service and selects it on the Implement tab; a handler already on the canvas is left alone (unsaved tasks stay).
- **Handlers in a service pane that shows another handler** (1.45 opens handlers inside their service): `openResource` brings the pane forward and selects the handler on the Implement tab.
- **Lines from a task with several outputs**: `veh.link:<Task>/<Child>` also finds the line that leaves through one of the task's output nodes (Notify's *response*, LoopWhile's *whileTrue*): such a line starts at the output node, whose `parents` name the task.
- **Double click**: `{ type: click, target: …, double: true }` (renaming a note on the System Modeler canvas). Drags also tell the elements they cross that the pointer entered and left (`mouseover`/`mouseout`, `mouseenter`/`mouseleave`): the System Modeler's link handle needs them.
- **Lists whose words are the IDE's own**: `fill` with `#2` picks the second entry, in any language.
- **Rules**: since 1.45 *+ New Rule* opens an editor with `RULE rule_name_here` at once (no name dialog); the rule's name and package come from its text. A step that makes a rule opens that editor (`nav.add.rule`, `dialog.addResource.new`), the next one fills `proc.editor` and saves (`tut-debugging` `dbg-setup`).
- **Procedures declared first**: Interface tab `svc.iface.procedures.add`, `svc.iface.procName`, `svc.iface.newParam`, `svc.iface.paramName`/`paramType`/`paramRequired`, `svc.iface.procReturn` (and `procReturnMulti`); then Implement ▸ `svc.impl.unbound` ▸ `svc.impl.addProcDef:<name>` (a `rowAction`) and `proc.editor`.
- **Client Builder**: `cb.palette.entry:<name>` (unfold its group first: `cb.palette.group`, `cb.palette.inputs`, `cb.palette.buttons`), then select the new widget with `cb.newest:<kind>` (`StaticText`, `Gauge`, `InputInteger`, `DynamicMapViewer`…) or a named one with `cb.widget:<name>`; properties `cb.prop:<label>` after unfolding `cb.propGroup:<group>` (Specific, Common, Label, Data, Event, Layout); editors behind a property `cb.propLink:<label>` (Columns, X-Axis Properties, On Click); page events `cb.event:<Page>/<Event>`. A renamed widget keeps its old element id for a while: it stays selected, so set the rest right away.

`openResource` refuses a Design Model that is not in the open project: the IDE would show an empty canvas whose Save button can overwrite the real one.

On a canvas and in a widget palette the spotlight is a ring only; elsewhere it dims the rest of the IDE. It hides while a dialog or right-click menu covers its target.

Clicking `pane.save` waits until the save finishes. Acting on a pane while its save is in flight edits a stale copy.

Unsaved work belongs to the learner. Do it never presses a button that throws it away: red buttons, and the IDE's *Leave without saving*, *Discard Changes*, *Close all panes without saving* and the like, which are not red; it knows them by the IDE's own labels (`LOSES_WORK` in `actuator.ts`, read from `localized.js`, so in any language; `node tools/drift.mjs` checks that the keys still exist). When one of its clicks makes the IDE ask about unsaved changes (*Leave Project* when a step leaves the project or the namespace), Do it says so and waits up to 5 minutes for the learner's answer, then goes on. One exception, the user's decision of 2026-12-07: when nothing but the view changed (the IDE fits a Design Model to the window when it reopens it after a reload, and counts that as an edit), Do it answers *Leave without saving* itself and says why.

## The UI map

An anchor is a stable name for one IDE control. Sections, demos and the AI coach refer to controls only through anchors.

The map is `content/ui-map/ide.yaml` plus every other `.yaml` file in that folder (`tut-clients.yaml`, `tut-data.yaml`…, one per group of labs, so that authors working at the same time do not edit one file). An anchor may be defined in one file only: the build says where it is defined twice. `node tools/drift.mjs` checks them all.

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
| `last` | Of several matches on screen, the last one: the row a **New …** button just added (`svc.tag`, `svc.example`) |
| `fromEnd` | Of several matches on screen, the one this far from the end (2 = the one before the last): copies pasted one after another (`cb.newest2`…`cb.newest4`) |
| `rowOf` | Keep matches in the table row (or any row around it) whose first cell starts with this name; `"$1"` makes it an argument anchor (`task.setting:condition`) |
| `ofNode` | Design Model connector dots of the node with this label, `"Node/CONNECTOR"` for one dot (`dm.output:External1`) |

`"$1"` also works as an `id` (the element whose id is the argument: `cb.widget:PumpTable`) and inside `css` (`[id^='$1']`). With `named`, an argument `"Parent/Child"` picks a tree entry under another one (`cb.event:Start/On Start`). `rowOf` prefers a row named exactly the argument over one whose name only starts with it, and also matches a cell "Name (Type)". A tick box is named by the label beside it.

Items of the *Advanced* submenus open on hover only. Give them the menu button as `parent`: while the menu is open the coach points at the submenu's entry, and Show me opens it for the click.

Argument anchors are used as `base:arg`, for example `dm.service:EngineMonitor`, `veh.task:SaveSpeed` or `dialog.namespace.pick:<ns>`. The build rejects an argument on an anchor that takes none, and a missing one on an anchor that needs it.

Other fields: `optional: true` for controls the IDE renders only sometimes (a miss is not drift); `safe: true` for a danger-styled button that destroys nothing (Stop Capture), which Do it may click; `rowAction: true` for an action the IDE keeps in a hidden cell of a list row and offers in the row's right-click menu (Do it clicks it there).

A button id that several kinds of pane share (`paneBtnAdd`) needs its pane in the selector, or `{{label:…}}` shows what that button says in another open pane: `[id^='DashboardPane']:has(#defaultMinSimilarity) [id='paneBtnAdd']`. The list panes have theirs: `nsList.add`, `catalogsList.add`, `nodesList.add`, `nodeConfigList.add` (both lists are `#ShowNodesTable`: tell them apart by their select-all box), `envList.add`, `deployList.add`, `graphList.add`, `tokensList.add`. Put the list button before the menu item in a step's `anchor` list, and the pane's own control (`envPane.byConstraint`, `partPane.new`, `asm.publish`) before both: the first one on screen is the one shown.

Finding a handle for a new control: open the IDE's public templates (`/ui/ide/templates/...`, readable without signing in) or inspect the live IDE. Prefer, in order: an id, a `vn-click` or `ng-model` expression, a dialog template plus a field, then a structural selector. Scope pane controls with `@workspace` (layouts differ per project) or `@activePane` (several panes of one kind can be open).

`node tools/drift.mjs [https://server]` checks every anchor against a server's IDE build and exits 1 when a required one is missing. A field found inside a dialog must be in that dialog's own template. It also checks the IDE internals the coach uses at run time (`MODELOSCOPE`, `newPaneFromKey`, the pane key names, canvas classes, and so on). Run it for each new Vantiq release and before installing on another server, then walk the canvases (event handler, GenAI Builder, Design Model), a dialog step and an agent's Interface tab by hand: drift reads files, not the running IDE.

When a release changes a control, keep the old anchor as `optional: true` and add the new one, and let the demo try both with `optional` actions: servers on the older release keep working. Example: since 1.45 the New Type dialog's description is a Markdown box (`dialog.newType.descriptionBox`, then `dialog.markdown.editor` and `dialog.markdown.ok`), before it a text field (`dialog.newType.description`).

## Solutions

A lab with a shared `project` can give its sections a **solution**: the writes that bring the project to the section's finished state. With one, learners get **Finish this section for me**, **Start this section over** and **Catch me up** when an earlier section's work is missing or broken (the coach compares the saved resources with every earlier section's `resource` checks). The build insists on one for every section of such a lab that checks saved resources.

**Start this section over** is the same data read backwards: every resource that the section or a later one touches goes back to what the sections before it make of it (`startOf` and `setBack` in `engine/solutions.ts`). So a section's `ops` must name everything the section changes, and the first section must `create` the complete starting definitions.

`content/labs/engine-monitor/solution.json` is generated, never edited by hand: `node tools/tutorial.mjs build <starterDir> <finishedDir>` derives it from Vantiq's published starter and finished projects. Each section has a `summary`, the resource to `open` afterwards and a list of `ops` (`create`, `put`, `merge`, `unset`, `removeNodes`, `resave`, `kind: records` with `rows`, and `kind: entries` with `rows` of `{ id, resource }`, which adds a semantic index's entries when it has none; see `shell/src/types.ts`). A solution may name the learner's own LLM as `${learnerPkg}.Gpt`: the panel fills it in, `tools/pumps.mjs` builds with a stand-in `my.pumpgolden.Gpt` that `solutions` renames, and `tutorial.mjs test` makes a stand-in `my.app.Gpt` for the test. An agent keeps its `agentExtensionConfig` in solutions; other services drop the default one the server adds. Ops are idempotent and change only what the section is about.

`node tools/tutorial.mjs test [project]` proves it on a renamed copy (package `com.vantiq.goldentest`, project `GoldenTestProject`) in the namespace of `VANTIQ_INSTALL_TOKEN`, in about five minutes: every section fails before its solution and passes after it, applying twice changes nothing, every section can be set back to exactly where it started and done again, everything compiles, live data flows, and the broken states learners have really ended up in are noticed and repaired. It removes the copy afterwards. Run it after changing a tutorial section's checks, its solution or `engine/solutions.ts`, and for each new Vantiq release. Do not run it while someone has the IDE open in that namespace: the IDE asks whether to switch to the project that changed.

The tutorial labs *App Components* and *Stateful Services* share a copy of the finished engine monitor (`EngineTutorialProject`, package `com.vantiq.enginetutorial`), so that they never change the `engine-monitor` lab's project. `node tools/engine-tutorial.mjs build` writes both labs' `solution.json` (and the provide block of `tac-copy.yaml`) from the engine monitor's end state and Vantiq's finished projects; run it again when `content/labs/engine-monitor/solution.json` changes, then `node tools/tutorial.mjs test EngineTutorialProject`.

## Testing

- `npm run build`: content validation (unknown anchors, conditions, actions, duplicate ids, courses, lessons, labs, sections, videos).
- `node tools/check-portal.mjs`: the Vantiq Academy courses against LearnDash's (titles, lessons, topics, video ids in order).
- `node tools/check-lessons.mjs`: server checks against the namespace.
- `node tools/own-labs.mjs`: the labs in the learner's own package, in the test namespace.
- Walk every lab with **Do it** in the coach page (scratchpad `walk.js`, loaded into a hidden same-origin frame so that it survives IDE reloads). A step whose check passes is not proof that the right control was used: look at what was saved (a label on the footer's Submit instead of a new button passed a loose check once).
- `node tools/drift.mjs`: anchors against the IDE build.
- Walk the section in the coach page with both buttons: **Show me** (every highlight lands) and **Do it** (every demo runs). Then do it wrong on purpose, and check that the final verification stays pending.
- Walk it once more with `?locale=ja` on the coach page URL: the framed IDE opens in Japanese for that tab only (nobody's settings change). Anchors never use text, so they should all still resolve; check that the step text shows the IDE's own labels.
- `node tools/test-engine.mjs`: when a step ticks, waits or is passed over (run it after changing `shell/src/engine/lesson.ts` or `verify.ts`).
- `node tools/test-labs.mjs`: which topic Start, Resume and Continue go to in a lesson, and which lesson comes after (run it after changing `shell/src/engine/labs.ts`).
- `node tools/test-placement.mjs`: where callouts go, so they never cover a control (run it after changing `shell/src/bridge/placement.ts`).
- `node tools/test-keys.mjs`: API keys and tokens that must never reach the AI coach (run it after changing `shell/src/coach/keys.ts`; `Inspect.resource` on the server has the same patterns).
- `node tools/test-policy.mjs`: co-pilot rules, in the browser and on the server (run it after changing either).
- `node tools/verify.mjs evals [ids]`: the AI coach's golden questions and red-team cases (`evals/questions.yaml`, `evals/injection.yaml`). These call the model and cost money; run single cases while iterating.

## Finding the hard steps

Once learners use a section, `node tools/report.mjs` (or `--url … --namespace …` for another installation) lists the steps where they get stuck: skipped, asked the coach about, needed hints or Show me, or took long. Typical fixes: split a step that asks for two things, add a hint that names the exact control, point `anchor` at the control the learner actually needs first, or add a `when` so a step that does not apply is skipped automatically. Step ids are the join key between sections and the report, so keep a step's `id` when you reword it, and give a step a new id when its meaning changes.
