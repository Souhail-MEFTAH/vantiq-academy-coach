# Vantiq Coach: administrator guide

Vantiq Coach teaches new partners Vantiq inside the real IDE. Learners open one web page. It shows their own Vantiq IDE on the left and a coach panel on the right. The panel runs labs: a short Vantiq training video, then step-by-step hands-on sections that point at the exact controls and check the learner's work. It also has an AI coach that answers questions from the Vantiq knowledge base.

The product was first called Vantiq Academy. The names inside the namespace still say so (the package `com.vantiq.academy`, the project `VantiqAcademy`, the secrets `AcademyAnthropicKey` and `AcademyKbToken`): renaming them would lose learners' progress and the audit log, and you would have to enter the secrets again.

This guide covers installing the kit into a namespace, the settings you control, what data leaves the namespace, and how to remove it.

## How it fits together

```
Learner's browser
  Coach page  /ui/docs/NS/<namespace>/coach/index.html     (the first address, …/academy/coach/index.html, redirects here)
   ├─ the Vantiq IDE, in a frame, signed in as the learner
   ├─ labs (run in the browser, no AI involved)
   ├─ training videos, played from Vimeo or YouTube    → player.vimeo.com, www.youtube-nocookie.com
   └─ coach panel ──► Coach.turn (in your namespace)
                         ├─ Claude, through the LLM resource TutorLLM      → api.anthropic.com
                         ├─ the Vantiq knowledge base, through KbSource   → dev.vantiq.com (KB MCP server)
                         └─ Inspect.* (reads the learner's resources and errors)
```

Everything the coach changes in the IDE, it changes in the learner's browser with the learner's own session. The server side only reads and answers.

## Requirements

- A Vantiq server with GenAI procedures and LLM resources (tested on 1.44.8 and 1.45.0).
- Administrator rights in the namespace where you install the kit. Learners need Developer rights in that namespace.
- An Anthropic API key.
- A token for the Vantiq KB MCP server (`https://dev.vantiq.com/mcp/com.vantiq.KB.KB`), from Vantiq.
- Outbound HTTPS from the Vantiq server to `api.anthropic.com` and `dev.vantiq.com`.
- For the training videos: learners' browsers must reach `player.vimeo.com` and `www.youtube-nocookie.com`, and the servers those players load the video from. Lectures play from Vimeo, or from Vantiq's YouTube training channel where that has the newer (1.45) recording or the only copy. Without them the labs still work; learners skip the video.
- For the engine monitor lab: the **IntroductoryStarter** contribution must be available to import on your server (section 1 imports it).
- On the machine that runs the installer: Node.js 20 or later, and a clone of this repository with `npm install` done.

## Install as a contribution: one namespace per learner

The coach is also a Vantiq contribution: a project zip that anyone imports into their own namespace from the IDE, with no token and no command line. This is the way for cohorts (the product owner's decision, 2026-12-16): each learner works in a namespace of their own, so labs that build one application step by step never collide.

1. **Make or pick the namespace** (Administer ▸ Namespaces), and switch the IDE to it.
2. **Import the coach:** **Projects ▸ Import**, *Select Import Type* **Project from URL (zip)**, and the address `https://raw.githubusercontent.com/Souhail-MEFTAH/vantiq-academy-coach/main/contribution/VantiqCoach.zip`. (Or download that zip and drop it on **Projects**.) The dialog shows what the coach is and what it brings: types, services, procedures, the GenAI flow, the LLM resource, the knowledge-base source, the page and its language packs. Press **Import**; it takes about ten seconds and ends with *Import finished successfully*.
3. **Open the coach** at `https://<server>/ui/docs/NS/<namespace>/coach/index.html`. The labs work at once.
4. **Turn on the AI coach.** It needs the learner's Anthropic API key as the secret `AcademyAnthropicKey`; the coach's chat shows a card whose **Do it** opens the form and fills in the name (the key itself is the learner's to paste). The token for Vantiq's documentation server comes with the contribution when it was built with one (secret `AcademyKbToken`); the page switches the knowledge-base source on by itself once that secret is there. Until a Vantiq-provided key is ready, learners use their own Anthropic key.

To update, import the newer zip the same way: it replaces the kit's resources and keeps learners' progress and the secrets. The contribution is rebuilt with `node tools/contribution.mjs` (DEVELOPMENT.md); it will also be offered to Vantiq for the IDE's own **Contributions** list.

**Who can read the knowledge-base token.** A contribution built with the token carries it in clear text in the zip, so anyone who has the zip can use it (the product owner's decision, 2026-12-16). Replacing it means a new zip, and revoking it stops the documentation lookups of every namespace that imported the old one until they import the new one.

## Install with the installer: one namespace for a team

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
   The preflight stops if the token belongs to a different namespace. It also reports whether the labs' UI anchors match your server's IDE build.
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
9. **Send learners the coach page URL** the installer prints. They sign in to the IDE (in the page, or in another tab) and pick a lab.

Installer options: `--model <id>` sets the LLM model (default `anthropic/claude-opus-5-5`); `--kb-url <url>` points at another KB server; `--no-build` uploads the existing `dist/coach.html`; `--skip-drift` skips the IDE build check.

## Upgrade

Pull the new version of this repository and run the same install command. It updates every kit resource in place. It keeps your secrets, your TutorLLM model and KB URL (unless you pass `--model` or `--kb-url`), the audit log, and any `AcademyConfig` record. Learners reload the coach page to get the new version.

Close the `VantiqAcademy` project in your own IDE before upgrading. An open copy of a project can overwrite the server's when the IDE saves it.

## Settings

Defaults: the AI coach is on, co-pilot mode is on, and each learner may ask 200 questions a day. To change them, add one record of the type `com.vantiq.academy.AcademyConfig` with the id `default`, either from the type's records in the IDE or with the REST API (`POST /api/v1/resources/custom/com.vantiq.academy.AcademyConfig?upsert=true`). Its fields:

| Field | Meaning |
|---|---|
| `id` | Always `default` |
| `llmEnabled` | `false` turns the AI coach off. Labs keep working; the chat says the coach is off |
| `copilotEnabled` | `false` hides co-pilot mode, and with it the mode switch: the coach guides |
| `dailyTurnLimit` | Questions per learner per day (UTC). Usage is counted in `com.vantiq.academy.CoachUsage`. Evaluation runs (`tools/verify.mjs evals`) count towards the limit of the account that runs them |

The coach page reads these when it starts, and the server checks them on every question.

To change the model, edit `com.vantiq.academy.TutorLLM` (`modelName`) or re-run the installer with `--model`. Its `config.model_kwargs` go to Anthropic with every call:

- `cache_control: {type: "ephemeral"}` (set by the kit) turns on prompt caching. Keep it: it halves the cost of a question.
- `output_config: {effort: "low"}` makes answers faster and cheaper at some cost in detail (measured in *Costs* below). Claude Opus 5.5 runs at `medium` when it is not set.

The installer keeps an existing `config` on upgrade and adds the kit's settings that are missing.

## Training paths

The coach's home screen follows the training paths of Vantiq's course portal (Server Developer, UI Developer, AI Developer, Architect, Administrator), and a learner is expected to take one. Under one **Continue** button come *Getting started* (one heading with three lessons: the IDE tour, agentic coding, and the learner's own OpenAI key), then the paths, then *Tutorials*.

- **Before a learner has a path**, all five are there as folded categories, with a line asking them to pick one.
- **Once they have one**, the home screen shows only that path, open, and the other four fold into one row, *Other training paths*. From there a learner can **Show** a path (it comes back as a category, with **Hide this path** to put it away again) or **Make it my path**. Search still finds everything.
- A path is set with **Make this my path**, by `?path=<id>` on the address, or on its own when the learner starts a lesson that only one path has. The path and the paths shown are kept in the learner's browser.

To send a cohort straight to their path, add `?path=<id>` to the coach's address, for example `…/coach/index.html?path=ai`. The ids are `server`, `ui`, `ai`, `architect` and `admin`. Which courses a path has is set in `content/courses.yaml` (see [AUTHORING.md](AUTHORING.md#adding-a-course)).

## Languages

Learners read the coach in English, Japanese or Korean, chosen in the menu at the top of the coach (日本語, 한국어). The first visit takes the browser's language; `?lang=ja` or `?lang=ko` on the address sets it, for links sent to a cohort.

- **Everything learners read is translated:** the page itself, every course, lesson, lab and step, the callouts of Show me and Do it, and the AI coach's answers. Lab text was translated by machine (marked under each translated step, with **Show English** to read the original); the titles of the Foundations course are LearnDash's own Japanese and Korean ones.
- **The IDE follows the language.** Vantiq ships the IDE in Japanese, so a Japanese learner gets a Japanese IDE; there is no Korean IDE, so a Korean learner sees it in English. Step text names IDE controls and resources the way the IDE shows them (Service, Project, **Save**).
- **Videos stay English.** YouTube videos show captions, in the learner's language where the video has them.
- Changing the language reloads the page and the IDE; the menu refuses while the IDE has unsaved work.
- The translations are two documents next to the page, `public/coach/lang-ja.json` and `lang-ko.json`, installed with it. Without them (an older kit), the page stays in English.

## Modes

- **Guide** (the default, and the only mode when co-pilot is off): every step has **Show me**, which points at the controls, and, where the coach can, **Do it**, which clicks, types and opens panes in the IDE to do the step. It types each value a character at a time so the learner can follow (at once when the browser asks for reduced motion). From the chat, the coach may point at controls and, when the learner asks, do a step the same way.
- **Co-pilot**: the coach may also propose changes to the learner's own resources, for example a fix for a procedure that does not compile. Each proposal appears as a card with a line-by-line diff. Nothing is written until the learner clicks **Apply**, and an applied change can be undone. The first time a learner turns co-pilot on, they see a consent notice.

Steps marked as assessments (`assist: none`) allow highlights and tips only, in every mode.

### What co-pilot may change

- Only these kinds: procedures, services, types, sources, collaboration types (event handlers), clients, design models and rules.
- Only names inside the learner's package (`my.<username>.*`) and the resources of the section they are in (the engine monitor lab allows `com.vantiq.engines.*`).
- Never the coach's own resources (`com.vantiq.academy.*`), secrets, users, profiles, tokens, namespaces or LLMs. Never a definition that references a secret.
- At most two proposals per answer.

These rules are enforced twice: on the server (`Coach.policy`) and again in the browser before anything runs. The browser also checks that the IDE is still in the same namespace, that the resource has no unsaved edits in an open pane, and that nobody changed it since the learner saw the diff.

### Audit log

Every proposal a learner applies, rejects or undoes, and every proposal the rules block, is a record of `com.vantiq.academy.CoachAction`: time, user, namespace, operation, resource, summary, status (`applied`, `rejected`, `blocked`, `failed`) and error. Query it in the IDE or through the REST API.

### The Engine Monitor project

The engine monitor lab's project, `EngineMonitorProject`, is one per namespace and shared: every learner in the namespace works on the same `com.vantiq.engines.*` resources and sees the others' changes. For a class where everyone should do the whole lab, give each learner a namespace.

Some labs work in the learner's own package (`my.<username>`) instead. Their **Set it up for me** button creates the starting material there (types with sample records, a service, a client), as the learner and only when they click it; every resource is recorded in `CoachAction`. The Integration labs have learners create a Vantiq access token of their own and use it outside the IDE; the coach never sees it.

When a learner opens a section of that lab, the coach checks that the right project is open and that the earlier sections' work is in place. If not, it says what is missing and offers to open the project or to **Catch me up**. In any section, **Finish this section for me** brings the project to the section's finished state. When a section's work is there already, the coach asks whether the learner wants to do it themselves: **Start this section over** sets the project back to where the section starts (the work of later sections goes back with it). All three:

- list the resources they will change and wait for the learner to confirm;
- run in the learner's browser with the learner's own rights, and write only `com.vantiq.engines.*` and the project's resource list;
- refuse while the IDE has unsaved edits (the learner can let the coach save them first);
- reload the IDE afterwards, and can be undone until the page is closed or another one is run;
- are recorded in `CoachAction`, one record per resource written.

In the first section, **Start this lab over** removes the project and its resources for everyone in the namespace, so that it can be imported again. It lists what goes, says how many other learners have progress in the lab, and needs the project's name typed in. This one cannot be undone.

They work without the AI coach. Two MQTT sources in this project read simulated engine data from `public.vantiq.com:1883` about once a second for as long as they are active; deactivate `SpeedSensor` and `TemperatureSensor` when a class is over.

## Learner progress and the cohort report

The coach page keeps each learner's progress in this namespace as well as in their browser, so they pick up where they left off on any computer. As they work, it records events: a step reached, verified by the IDE, passed with **Next**, skipped, gone back from, a hint, **Show me**, a question to the coach, a section finished. They are stored in `com.vantiq.academy.LearnerEvent`; each learner's position in each section is in `com.vantiq.academy.LearnerProgress`.

**Reset all labs…** (a link under the categories) puts the learner's own labs back to the start, in every browser they use. It lists what the labs created and still exists: items in the learner's own package are ticked for deletion, shared ones (the tutorial's `com.vantiq.engines.*`) are not. It does not undo changes made inside the Engine Monitor project, and it does not touch other learners' progress.

A separate choice, off by default, also removes **EngineMonitorProject** for everyone in the namespace, so section 1 imports a fresh copy. It lists the resources that go (named `com.vantiq.engines.*`), says how many other learners have progress in the lab, and needs the project's name typed in. It refuses while the IDE has unsaved edits, keeps anything outside that package, and leaves alone (and reports) anything that was not on the list. Nothing can be undone. A reset section no longer counts as started in the report until the learner starts it again; its events stay.

To see how a cohort is doing:

```
node tools/report.mjs --url https://your.vantiq.server --namespace <namespace> [--days 30]
```

It lists how many learners started and finished each section of each lab (its video counts as one), then the steps where learners struggle most. Skips weigh most, then questions to the coach, then hints, Show me and time spent. Add `--json` for every step's numbers. Lab authors use the stuck list to decide which steps to rewrite, give better hints, or split. The same data is available to other tools through the procedure `com.vantiq.academy.Progress.report`.

## Learners' own OpenAI keys

The AI labs ask each learner to store an OpenAI key of their own as the secret `my.<user>.OpenAIKey` in the namespace, and to make the LLM `my.<user>.Gpt` with it. The coach checks that both exist. It cannot read a secret's value (nobody can), does not type into secret fields, and is not involved when a lab calls OpenAI: the learner's account pays. Two things to know:

- Other developers of the namespace cannot read the secret, but what they build there can use it. For a cohort of people who do not know each other, give everyone a namespace of their own.
- The Vantiq server needs outbound HTTPS to `api.openai.com`, and to `huggingface.co` the first time the labs' free embedding model is used.

## Data and privacy

What leaves your namespace when a learner asks the coach a question:

- **Keys and tokens** stay out of everything that goes to Anthropic. A chat message that looks like one (OpenAI, Anthropic, Tavily, AWS, Google, GitHub, JWT, Vantiq) is not sent and not kept, and such text is blanked in the description of the screen and in resources the coach reads.
- **To Anthropic (Claude):** the learner's question, the recent conversation, a description of what the IDE shows (open dialog fields with any password or secret field hidden, open panes, visible controls, project resource names), the current section step, and any of the learner's resource definitions the coach chooses to read. Source credentials are shown to the model as `(hidden)`.
- **To the Vantiq KB server (dev.vantiq.com):** search terms and document reads. The learner's question, the documents read and whether the KB covered it also go to the KB's question log, which Vantiq uses to improve the knowledge base. A random session id is sent with them; the learner's name is not.

When a learner opens a training video, it plays in their browser from **Vimeo** or **YouTube**, which see their IP address and that your Vantiq server embeds the video. The coach asks Vimeo not to track (`dnt`) and plays YouTube videos from `youtube-nocookie.com` (no cookies until the video plays). Nothing about the learner or their work is sent. The video loads only when they click it. Most lectures are *unlisted* on Vimeo: they play only with a code, which Vantiq gives to registered partners through its course portal. The coach page is public and does not contain these codes. They are in the document `coach/video-codes.json`, which only signed-in users of the namespace can read; give access to the namespace accordingly.

Stays in your namespace: section progress and events (user id, the name shown in the IDE, section, step, what happened and how long it took), the co-pilot audit log, daily usage counts, one record per question in `com.vantiq.academy.CoachTurnStats` (user id, time, mode, section, how long it took, the number of model calls, the tools used and the token counts; never the question or the answer), and the learners' ratings of answers in `com.vantiq.academy.CoachFeedback`. A rating is the one place that keeps text: when a learner clicks thumbs up or down under an answer, the record holds the question, the answer, its sources and the learner's optional comment, so that you can see what the coach got wrong. Anything shaped like a key or token is blanked in the browser first, and a comment that looks like one is not sent. Anyone with Developer rights in the namespace can read them. `node tools/feedback.mjs` lists the ratings.

While the coach answers, the chat shows what it is doing ("Searching the docs for …", "Reading your procedure …"). Those lines are kept in `com.vantiq.academy.CoachProgress`: one record per line with the user id, the search terms, document titles and resource names, replaced at the learner's next question. A learner can only read their own (`Coach.progress`).

Stays in the browser: the conversation (session storage, cleared when the tab closes) and a local copy of section progress.

The coach's labs make no AI calls of their own. In the AI labs the learners build things that call OpenAI, with their own key. With `llmEnabled: false`, the coach itself sends nothing out of the namespace.

## Costs

A question is a short loop: the model looks something up, reads the result, and answers, about two model calls on average. Measured on the coach's 24 golden questions with Claude Opus 5.5 at Anthropic's list prices (2026-12-15): about 15,000 input tokens per question, most of them read from the prompt cache, and 600 output tokens; **2 to 3 cents a question**, answered in about 5 seconds (12 seconds for the slowest). Small talk is under a cent; a co-pilot repair, which reads the resource first, about 6 cents. The daily limit caps each learner's usage, and `CoachTurnStats` shows the figures for your learners. The coach streams its answers (the text appears as it is written), and that way of calling the model reports no token counts: for learners' questions `CoachTurnStats` holds estimates from the characters sent and received (`estimated: true`), calibrated against the exact counts of the evals; the evals keep exact counts.

With `output_config: {effort: "low"}` (see *Settings*) a question costs 1.3 to 1.8 cents and the slowest answers take about 7 seconds instead of 12, but answers to concept questions leave out more: on two runs 21 and 18 of 24 passed, against 21 of 24 twice at the default. Claude Sonnet 5.5 cost the same as Opus at `low` and scored lower (17 of 24).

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
| Questions get no answer for about two minutes, or fail with "Could not reach service connector GenAIFlowService", while the labs work | The organization's GenAI Flow service connector is stopped or short of memory. Since 1.45 it also runs the IDE's AI Assistant and needs about 5 GB (8 to 10 GB with Unstructured). Ask the organization's administrator or Vantiq support to raise its memory and restart it |
| "You've reached today's limit" | Raise `dailyTurnLimit`, or delete the learner's record in `CoachUsage` for today |
| A section's highlight points at nothing | Your IDE build differs from the one the labs were written for. Run `node tools/drift.mjs https://your.vantiq.server` and tell the lab authors which anchors are missing |
| Sign-in with Google, Microsoft or another provider does nothing inside the page | Some providers refuse to run inside a frame. Sign in to the IDE in another tab; the coach page picks up the session |
| "This video is not set up in this namespace" | The document `coach/video-codes.json` is missing: run the installer again |
| A training video stays black | The network blocks Vimeo or YouTube. The player offers **Open on Vimeo** (or **YouTube**); **Skip the video** goes on without it |
| Steps say *Already done* | The work was there before the learner reached the step (an earlier run, a colleague in the shared project). **I want to do it myself** in the step, or **Start this section over** below it, sets it back |
| The Engine Monitor sections say earlier work is missing | Someone changed or removed part of the shared project. **Catch me up** repairs it |
| An Engine Monitor diagram opens empty | The wrong project is open. Close the diagram and answer **No** to saving it, then use **Open it for me** in the lab. Saving an empty one can overwrite the real diagram |
| The IDE asks to switch to a project that "was updated unexpectedly" | Somebody else in the namespace saved that project. Answer **No** to stay in yours |
| Switching namespace from the coach is stuck on "Leave Project" | The IDE has unsaved changes. Save or discard them; the coach never decides that for the learner |

## Security note

The coach page is a public document in your namespace, served from the same origin as the IDE. That is what lets it see and drive the IDE for the signed-in learner. Any public document in a namespace has the same reach, so limit who can upload documents in namespaces where learners work.
