# Vantiq Academy Coach: administrator guide

The Academy Coach teaches new partners Vantiq inside the real IDE. Learners open one web page. It shows their own Vantiq IDE on the left and a coach panel on the right. The panel runs step-by-step lessons that point at the exact controls and check the learner's work, and it has an AI coach that answers questions from the Vantiq knowledge base.

This guide covers installing the kit into a namespace, the settings you control, what data leaves the namespace, and how to remove it.

## How it fits together

```
Learner's browser
  Coach page  /ui/docs/NS/<namespace>/academy/coach/index.html
   ├─ the Vantiq IDE, in a frame, signed in as the learner
   ├─ lessons (run in the browser, no AI involved)
   └─ coach panel ──► Coach.turn (in your namespace)
                         ├─ Claude, through the LLM resource TutorLLM      → api.anthropic.com
                         ├─ the Vantiq knowledge base, through KbSource   → dev.vantiq.com (KB MCP server)
                         └─ Inspect.* (reads the learner's resources and errors)
```

Everything the coach changes in the IDE, it changes in the learner's browser with the learner's own session. The server side only reads and answers.

## Requirements

- A Vantiq server with GenAI procedures and LLM resources (tested on 1.44.8).
- Administrator rights in the namespace where you install the kit. Learners need Developer rights in that namespace.
- An Anthropic API key.
- A token for the Vantiq KB MCP server (`https://dev.vantiq.com/mcp/com.vantiq.KB.KB`), from Vantiq.
- Outbound HTTPS from the Vantiq server to `api.anthropic.com` and `dev.vantiq.com`.
- For the Introductory tutorial track: the **IntroductoryStarter** contribution must be available to import on your server (lesson 1 imports it).
- On the machine that runs the installer: Node.js 20 or later, and a clone of this repository with `npm install` done.

## Install

1. **Create the namespace** learners will work in (Administer ▸ Namespaces), or pick an existing one. One namespace can serve a whole cohort: each learner's own resources go into the package `my.<username>`.
2. **Create an access token** in that namespace (Administer ▸ Advanced ▸ Access Tokens).
3. **Give the installer the token.** Put it in `tools/.env` (this file is git-ignored):
   ```
   VANTIQ_INSTALL_TOKEN=<the token>
   ```
4. **Check what will happen.** Nothing is written:
   ```
   node tools/install.mjs --url https://your.vantiq.server --namespace <namespace> --dry-run
   ```
   The preflight stops if the token belongs to a different namespace. It also reports whether the lessons' UI anchors match your server's IDE build.
5. **Install:**
   ```
   node tools/install.mjs --url https://your.vantiq.server --namespace <namespace>
   ```
6. **Set the two secrets** in the IDE (Administer ▸ Advanced ▸ Secrets). The installer creates them empty and never sets values:
   - `AcademyAnthropicKey`: the Anthropic API key.
   - `AcademyKbToken`: the KB server's Authorization value, written as `Bearer <token>`.
7. **Reactivate the source** `com.vantiq.academy.KbSource`: open it, deactivate, save, activate, save. A source reads its secrets when it activates.
8. **Confirm it works:**
   ```
   node tools/install.mjs --url https://your.vantiq.server --namespace <namespace> --smoke
   ```
   This re-runs the install, which is harmless, and asks the coach one real question. It costs one model call.
9. **Send learners the coach page URL** the installer prints. They sign in to the IDE (in the page, or in another tab) and pick a lesson.

Installer options: `--model <id>` sets the LLM model (default `anthropic/claude-opus-5-5`); `--kb-url <url>` points at another KB server; `--no-build` uploads the existing `dist/coach.html`; `--skip-drift` skips the IDE build check.

## Upgrade

Pull the new version of this repository and run the same install command. It updates every kit resource in place. It keeps your secrets, your TutorLLM model and KB URL (unless you pass `--model` or `--kb-url`), the audit log, and any `AcademyConfig` record. Learners reload the coach page to get the new version.

Close the `VantiqAcademy` project in your own IDE before upgrading. An open copy of a project can overwrite the server's when the IDE saves it.

## Settings

Defaults: the AI coach is on, co-pilot mode is on, and each learner may ask 200 questions a day. To change them, add one record of the type `com.vantiq.academy.AcademyConfig` with the id `default`, either from the type's records in the IDE or with the REST API (`POST /api/v1/resources/custom/com.vantiq.academy.AcademyConfig?upsert=true`). Its fields:

| Field | Meaning |
|---|---|
| `id` | Always `default` |
| `llmEnabled` | `false` turns the AI coach off. Lessons keep working; the chat says the coach is off |
| `copilotEnabled` | `false` hides co-pilot mode. Guide and Show me remain |
| `dailyTurnLimit` | Questions per learner per day (UTC). Usage is counted in `com.vantiq.academy.CoachUsage` |

The coach page reads these when it starts, and the server checks them on every question.

To change the model, edit `com.vantiq.academy.TutorLLM` (`modelName`) or re-run the installer with `--model`.

## Modes

- **Guide**: the coach only highlights controls and shows tips. The learner does every click.
- **Show me**: the coach may click, type and open panes in the IDE to demonstrate a step. It types each value a character at a time so the learner can follow (at once when the browser asks for reduced motion).
- **Co-pilot**: the coach may also propose changes to the learner's own resources, for example a fix for a procedure that does not compile. Each proposal appears as a card with a line-by-line diff. Nothing is written until the learner clicks **Apply**, and an applied change can be undone. The first time a learner turns co-pilot on, they see a consent notice.

Steps marked as assessments (`assist: none`) allow highlights and tips only, in every mode.

### What co-pilot may change

- Only these kinds: procedures, services, types, sources, collaboration types (event handlers), clients, design models and rules.
- Only names inside the learner's package (`my.<username>.*`) and the resources of the lesson they are in (the Introductory tutorial allows `com.vantiq.engines.*`).
- Never the Academy's own resources (`com.vantiq.academy.*`), secrets, users, profiles, tokens, namespaces or LLMs. Never a definition that references a secret.
- At most two proposals per answer.

These rules are enforced twice: on the server (`Coach.policy`) and again in the browser before anything runs. The browser also checks that the IDE is still in the same namespace, that the resource has no unsaved edits in an open pane, and that nobody changed it since the learner saw the diff.

### Audit log

Every proposal a learner applies, rejects or undoes, and every proposal the rules block, is a record of `com.vantiq.academy.CoachAction`: time, user, namespace, operation, resource, summary, status (`applied`, `rejected`, `blocked`, `failed`) and error. Query it in the IDE or through the REST API.

## Learner progress and the cohort report

The coach page keeps each learner's progress in this namespace as well as in their browser, so they pick up where they left off on any computer. As they work, it records lesson events: a step reached, verified by the IDE, passed with **Next**, skipped, gone back from, a hint, **Show me**, a question to the coach, a lesson finished. They are stored in `com.vantiq.academy.LearnerEvent`; each learner's position in each lesson is in `com.vantiq.academy.LearnerProgress`.

To see how a cohort is doing:

```
node tools/report.mjs --url https://your.vantiq.server --namespace <namespace> [--days 30]
```

It lists how many learners started and finished each lesson, then the steps where learners struggle most. Skips weigh most, then questions to the coach, then hints, Show me and time spent. Add `--json` for every step's numbers. Lesson authors use the stuck list to decide which steps to rewrite, give better hints, or split. The same data is available to other tools through the procedure `com.vantiq.academy.Progress.report`.

## Data and privacy

What leaves your namespace when a learner asks the coach a question:

- **To Anthropic (Claude):** the learner's question, the recent conversation, a description of what the IDE shows (open dialog fields with any password or secret field hidden, open panes, visible controls, project resource names), the current lesson step, and any of the learner's resource definitions the coach chooses to read. Source credentials are shown to the model as `(hidden)`.
- **To the Vantiq KB server (dev.vantiq.com):** search terms and document reads. The learner's question, the documents read and whether the KB covered it also go to the KB's question log, which Vantiq uses to improve the knowledge base. A random session id is sent with them; the learner's name is not.

Stays in your namespace: lesson progress and lesson events (user id, the name shown in the IDE, lesson, step, what happened and how long it took), the co-pilot audit log and daily usage counts. Anyone with Developer rights in the namespace can read them.

While the coach answers, the chat shows what it is doing ("Searching the docs for …", "Reading your procedure …"). Those lines are kept in `com.vantiq.academy.CoachProgress`: one record per line with the user id, the search terms, document titles and resource names, replaced at the learner's next question. A learner can only read their own (`Coach.progress`).

Stays in the browser: the conversation (session storage, cleared when the tab closes) and a local copy of lesson progress.

Lessons themselves make no AI calls. With `llmEnabled: false`, nothing leaves the namespace.

## Costs

A typical question uses 7,000 to 14,000 input tokens and well under 1,000 output tokens, including knowledge-base lookups: a few cents per question with Claude Opus. A co-pilot repair, which reads the resource first, is at the upper end. The daily limit caps each learner's usage.

## Remove the kit

```
node tools/install.mjs --uninstall --url https://your.vantiq.server --namespace <namespace>
```

This lists what it would delete and stops. Add `--yes` to delete: the project, the coach page, the GenAI flow, procedures, services, the KB source, the LLM and the kit's types. The audit log, usage records and learner progress go with their types. Secrets are kept unless you add `--include-secrets`. Learners' own resources (`my.*`, the tutorial project) are not touched.

## Troubleshooting

| Symptom | What to check |
|---|---|
| The coach says it can't reach the coach | The learner's IDE must be in the kit's namespace (the panel offers **Switch for me**). The procedures must compile: re-run the installer and read the Verify section |
| Answers never cite documents, or the installer says the knowledge base is not reachable | `AcademyKbToken` must be `Bearer <token>`, including the word Bearer. Reactivate `KbSource` after changing it. The server needs outbound HTTPS to dev.vantiq.com |
| "The coach is turned off by your administrator" | `AcademyConfig` record `default` has `llmEnabled: false` |
| "You've reached today's limit" | Raise `dailyTurnLimit`, or delete the learner's record in `CoachUsage` for today |
| A lesson's highlight points at nothing | Your IDE build differs from the one the lessons were written for. Run `node tools/drift.mjs https://your.vantiq.server` and tell the lesson authors which anchors are missing |
| Sign-in with Google, Microsoft or another provider does nothing inside the page | Some providers refuse to run inside a frame. Sign in to the IDE in another tab; the coach page picks up the session |
| Switching namespace from the coach is stuck on "Leave Project" | The IDE has unsaved changes. Save or discard them; the coach never decides that for the learner |

## Security note

The coach page is a public document in your namespace, served from the same origin as the IDE. That is what lets it see and drive the IDE for the signed-in learner. Any public document in a namespace has the same reach, so limit who can upload documents in namespaces where learners work.
