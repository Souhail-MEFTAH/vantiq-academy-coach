# Vantiq Coach

Hands-on Vantiq training that runs inside the real Vantiq IDE.

<img src="docs/images/coach-home.png" alt="The coach panel: a Continue card, Getting started, a folded category per training path, and Tutorials" width="300" align="right">

New partners learn Vantiq from videos, documents and labs that sit *beside* the IDE. Vantiq Coach puts the training *in* it. A learner opens one web page: their own Vantiq IDE on the left, signed in as them, and a coach panel on the right. The panel plays Vantiq's training videos and then walks through hands-on labs step by step. It points at the exact control to use, checks the learner's work on the server, can show or do any step, and answers questions with an AI coach that sees what is on the screen.

Nothing is installed on the learner's computer and the IDE is not modified. The coach is one HTML page, uploaded as a document into a Vantiq namespace, plus a small backend in the same namespace.

<br clear="right">

## What it does

- **Labs in the real IDE.** A lab is hands-on sections, between the lectures of its lesson. Each step:
  - points at the control it needs, with a spotlight and a callout;
  - checks the result on the server (a type saved with the right properties, a handler with the right tasks, a client that runs);
  - waits for the learner, who moves on with **Next**.
- **Show me and Do it.** **Show me** points at each control of a step in turn. **Do it** performs the step in the IDE, visibly, with the learner's session: clicks, typing, canvas drags, right-click menus, code editors. Do it never types keys or tokens, and never throws away unsaved work.
- **The Vantiq Academy, as it is in LearnDash.** The 27 published courses of Vantiq's course portal have the same lessons, and the same lectures and labs in the same order, as in LearnDash; `tools/check-portal.mjs` proves it against an export. A learner follows one training path: Server Developer, UI Developer, AI Developer, Architect or Administrator. Its courses unfold into lessons, and *Continue* always knows what comes next. Vantiq's 22 documentation tutorials are labs too. As of 2026-12-14:
  - 42 courses with 88 lessons;
  - 67 hands-on labs (240 sections, 1,131 steps);
  - 173 videos: 161 lectures and 12 recordings of labs being done.
- **An AI coach.** Claude, through a Vantiq LLM resource, answers from the Vantiq knowledge base and cites its sources. It knows the step the learner is on and what the IDE shows, and it can point at controls or do a step when asked.
- **Co-pilot (optional).** The coach can propose changes to the learner's own resources, such as a fix for a procedure that does not compile. Each proposal is a diff card; nothing is written until the learner clicks **Apply**, every change can be undone, and every outcome goes to an audit log.
- **Ways out when stuck.** In labs that build one application across sections:
  - **Catch me up** brings the project to where the section starts;
  - **Finish this section for me** writes the section's known-good result;
  - **Start this section over** sets its work back.
- **Progress and a cohort report.** Progress follows the learner from browser to browser. `tools/report.mjs` shows administrators where learners get stuck.
- **English, Japanese and Korean.** Learners choose their language in the coach. Everything they read is translated (lab text by machine, marked so, with the English a click away), the AI coach answers in that language, and the IDE follows it where Vantiq ships it (Japanese).
- **One-command install** into a namespace on any Vantiq server with GenAI support, with upgrade and uninstall.

## How it works

```
Learner's browser: https://<server>/ui/docs/NS/<namespace>/coach/index.html
 ├─ the real Vantiq IDE, in a same-origin frame, signed in as the learner
 ├─ bridge: sensor (reads the IDE) · locator (finds controls) · actuator (clicks and types) · platform (REST as the learner)
 ├─ lab engine: runs steps and checks them, no AI involved
 ├─ overlay: spotlight, callout and cursor, drawn over the frame
 └─ panel: paths, labs, the current step, Show me / Do it, chat ──► Coach.turn
                                                                    │
Vantiq namespace, package com.vantiq.academy                       ▼
 Coach.turn ─► Coach.reason (GenAI procedure: Claude + tools)
                ├─ Kb.find / Kb.read ─► the Vantiq knowledge base (MCP server, through a REMOTE source)
                └─ Inspect.*         ─► the learner's resources, compile errors and runtime errors (read only)
 Progress.* (learner progress, cohort report) · AcademyConfig (switches) · CoachAction (audit log)
```

Five rules shape it:

1. **The IDE is not modified.** The page is served from the same Vantiq server as the IDE, so it can read the framed IDE and act in it. Controls are found by stable handles in the IDE's own markup (ids, command expressions, model names), never by their label text, so the coach works with the IDE in any language.
2. **Labs are data and run without AI.** Sections are YAML, compiled into the page. A lab works with the AI coach switched off.
3. **The server only reads and answers.** Every change happens in the browser, with the learner's own session, and is checked again in the browser before it runs.
4. **Everything read from the IDE or the knowledge base is untrusted data.** It can never authorize an action.
5. **The IDE changes with every Vantiq release.** `tools/drift.mjs` checks every anchor the labs use against a server's IDE build before you install or upgrade. Weekly checks run it against dev every Monday, along with the build and tests, every training video, LearnDash, the server and the AI coach.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the details.

## Quick start

**Learners on their own** import the coach into their own namespace: in the IDE, **Projects ▸ Import ▸ Project from URL (zip)** with

```
https://raw.githubusercontent.com/Souhail-MEFTAH/vantiq-academy-coach/main/contribution/VantiqCoach.zip
```

then open the coach page of that namespace (below). The labs work at once; the coach's chat shows how to add an Anthropic key for the AI coach. Details: [docs/ADMIN.md](docs/ADMIN.md#install-as-a-contribution-one-namespace-per-learner).

**Learners in a namespace someone installed it in** open its coach page, and sign in to the IDE (in the page or in another tab):

```
https://<server>/ui/docs/NS/<namespace>/coach/index.html
```

Add `?path=server`, `ui`, `ai`, `architect` or `admin` to send someone straight to their training path.

**Administrators** install the kit with an access token of the target namespace, saved as the line `VANTIQ_INSTALL_TOKEN=<token>` in `tools/.env` (git-ignored). Requirements, settings, privacy and removal are in [docs/ADMIN.md](docs/ADMIN.md).

```
npm install
node tools/install.mjs --url https://<server> --namespace <namespace> --dry-run
node tools/install.mjs --url https://<server> --namespace <namespace>
```

Then set the two secrets in the IDE (`AcademyAnthropicKey`, `AcademyKbToken`), reactivate `com.vantiq.academy.KbSource`, and run the install once more with `--smoke`.

**Lab authors** write YAML in `content/` and build. Labs, steps, checks, Do it actions and the UI map are covered in [docs/AUTHORING.md](docs/AUTHORING.md).

**Developers** run this loop. Setup, credentials, the tools and the test matrix are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

```
npm install
npm run build                 # validate content/ and build dist/coach.html
npx tsc -p tsconfig.json      # type-check the shell
node tools/test-engine.mjs    # and the other tools/test-*.mjs
node tools/deploy.mjs doc public/coach/index.html dist/coach.html text/html
```

## Repository layout

| Path | What |
|---|---|
| `shell/` | The coach page: TypeScript in `shell/src/`, the page template `index.html`, and `build.mjs`, which bundles everything into one self-contained `dist/coach.html` |
| `content/` | The training, as data: `courses.yaml` (paths and the order of courses), `courses/<course>.yaml` (lessons with their lectures and labs), `labs/<lab>/` (a `lab.yaml`, one YAML file per section, `solution.json`), `portal/learndash.txt` (LearnDash's courses, for the check), `i18n/` (the Japanese and Korean translations), `ui-map/` (named anchors for IDE controls) |
| `VantiqAcademy/` | The backend's resources in the VIA project-files layout: procedures as `.vail`, everything else JSON |
| `tools/` | Node tooling: install, deploy, sync, drift check, tests, the cohort report, and generators for the labs' known-good solutions |
| `evals/` | The AI coach's golden questions and red-team cases (`node tools/verify.mjs evals`) |
| `.github/workflows/` | The weekly checks that need no sign-in, on GitHub Actions |
| `contribution/` | `VantiqCoach.zip`, the coach as a Vantiq contribution (built by `tools/contribution.mjs`) |
| `docs/` | The guides below |
| `deck/` | An executive deck, a walkthrough video and the drivers of the live demo recordings (screens predate the current name) |
| `spike/` | The first feasibility probe, kept for reference |
| `CLAUDE.md` | Working notes: decisions, test results and IDE behaviour found along the way, by date |

Not in git: `.mcp.json` and `tools/.env` (tokens), `labkits/` (Vantiq's lab kits and tutorial projects, reference only), `dist/`, `shell/src/generated/`, rendered videos.

## Documentation

| Document | For | Covers |
|---|---|---|
| [docs/ADMIN.md](docs/ADMIN.md) | Administrators | Requirements, install, upgrade, settings, training paths, modes and co-pilot limits, progress and the cohort report, learners' OpenAI keys, data and privacy, costs, removal, troubleshooting |
| [docs/AUTHORING.md](docs/AUTHORING.md) | Lab authors | Adding a lab, sections and steps, conditions, Do it actions, the UI map, the recorder, solutions, testing a lab |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Developers | Components, the build, what happens at run time, the backend, the security model, how the coach depends on the IDE |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Developers | Setup and credentials, the everyday loop, backend changes, every tool, what to test when, the weekly checks, conventions, release checklist |
| [docs/CURRICULUM.md](docs/CURRICULUM.md) | Everyone | Vantiq's courses and tutorials, and which are labs here |
| [CLAUDE.md](CLAUDE.md) | Maintainers | The project's history and the IDE and platform facts learned on the way |

## Requirements

- A Vantiq server with GenAI procedures and LLM resources. Tested on dev.vantiq.com, 1.44.8 and 1.45.0.
- An Anthropic API key, and a token for the Vantiq knowledge base MCP server.
- Node.js 20 or later for the tooling (developed with 24).
- Learners need Developer rights in the namespace, and a browser that reaches the Vantiq server, plus Vimeo and YouTube for the videos.

## Status and known limitations

- **The labs depend on IDE internals.** The anchors follow the IDE build they were written for (1.45.0). Run `node tools/drift.mjs https://<server>` before installing on another version.
- **The AI coach depends on the organization's GenAI Flow service connector.** When it stops or runs short of memory, chat and co-pilot stop working; the labs keep working. See ADMIN.md, *Troubleshooting*.
- **Not yet walked live with Do it:** the tutorials Sources, Testing the Source, Conversation, the three GenAI Builder tutorials, Catalogs, Assemblies, Deployment and Quickstart, plus Edge 1 and the third section of Edge 3. Their server checks are proven by `tools/own-labs.mjs`.
- **Some steps stay with the learner by design:**
  - keys, secrets and tokens;
  - steps outside the IDE (Docker, the Vantiq CLI, Git, curl);
  - collaboration steps that would notify the learner's own phone.
- **The chosen training path is kept in the browser,** not on the server: a learner on a second computer chooses it again.
- **Signing in inside the frame** has not been verified on every sign-in setup. Signing in in another tab always works.

## Security and privacy

- **Tokens never go into git.** `.mcp.json` and `tools/.env` hold tokens and are git-ignored. The tools never print tokens.
- **The coach never sees or types secret values.** It does not type into secret, password, token or key fields, and it does not read secret values. Messages that look like keys are not sent to the model.
- **The page is locked down.** It runs under a strict Content Security Policy: no outside scripts, and only Vimeo and YouTube frames. Text from the IDE, the knowledge base and the model is escaped before it is shown.

What leaves the namespace, and who sees it, is in [docs/ADMIN.md](docs/ADMIN.md#data-and-privacy).

## Credits

The training videos and the course portal's lab kits are Vantiq's. The lab texts and their code were written anew for this project. Vantiq's finished tutorial projects (Apache 2.0, `github.com/Vantiq/vantiq-tutorials`) are used to generate known-good solutions and are not committed. This repository has no open-source license.
