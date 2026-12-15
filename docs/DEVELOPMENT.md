# Vantiq Coach: development guide

How to work on the coach page, the backend and the tooling. What the pieces are: [ARCHITECTURE.md](ARCHITECTURE.md). Writing labs: [AUTHORING.md](AUTHORING.md). Installing for others: [ADMIN.md](ADMIN.md).

## Setup

- **Node.js 20 or later** (developed with 24), then `npm install` in the repository root. That installs esbuild, TypeScript and js-yaml; nothing else is needed.
- **Two namespaces**, both on a Vantiq server with GenAI support:
  - The **main namespace**, where you develop the kit and run the evals. Today it is `sm_Training_Playground` on dev.vantiq.com.
  - A **test namespace** for the installer, the regression tests and live walks. Today it is `sm_Academy_Install`. Several tools refuse to run anywhere else, because they create and delete resources.
- **Credentials**, both files git-ignored. The tools never print tokens.
  - `.mcp.json` in the repository root holds the main namespace's token and the knowledge base's token. The tools read the server address and the bearer token from it:
    ```json
    {
      "mcpServers": {
        "vantiq":   { "type": "http", "url": "https://<server>/mcp/io.vantiq.via.mcpServer", "headers": { "Authorization": "Bearer <token of the main namespace>" } },
        "vantiqKB": { "type": "http", "url": "https://dev.vantiq.com/mcp/com.vantiq.KB.KB", "headers": { "Authorization": "Bearer <KB token>" } }
      }
    }
    ```
  - `tools/.env` holds the test namespace's token, as the line `VANTIQ_INSTALL_TOKEN=<token>`.
  - Environment variables win over both: `VANTIQ_URL`, `VANTIQ_TOKEN`, `KB_URL`, `KB_TOKEN`, `VANTIQ_INSTALL_TOKEN`.
- **The tokens are your own account.** Progress the tools reset or overwrite is your own progress. Back up `com.vantiq.academy.LearnerProgress`, and your browser's `vantiqAcademy.v1.*` keys, before a walk or a reset, and restore them after.

## The everyday loop

```
npm run build                       # content/ + shell/src → dist/coach.html (stops on any content error)
node shell/build.mjs --check        # or: validate content only
npx tsc -p tsconfig.json            # type-check (the build bundles without type-checking)
node tools/test-<area>.mjs          # the tests for what you changed (below)
node tools/deploy.mjs doc public/coach/index.html dist/coach.html text/html          # the main namespace
node tools/deploy.mjs doc coach/video-codes.json dist/video-codes.json application/json
```

Then reload the coach page. To put the page, and any backend changes, into another namespace, run the installer there. It is an upgrade when the kit is already installed:

```
node tools/install.mjs --url https://<server> --namespace <namespace>            # rebuilds, then writes everything
node tools/install.mjs --url https://<server> --namespace <namespace> --no-build # uploads the existing dist/coach.html
```

Opening the page with `?author=1` adds the lab recorder (AUTHORING.md, *Record a section first*). With `?locale=ja`, the framed IDE opens in Japanese, in that tab only.

## Changing the backend

The server is the source of truth for compiled fields. The files in `VantiqAcademy/` are what you edit and what the installer writes.

- **Procedures:** edit `VantiqAcademy/procedures/com/vantiq/academy/<Service>_<proc>.vail`, then run `node tools/deploy.mjs proc <file>`. Compile errors print with 1-based line numbers and make the command fail.
- **Run every new or changed procedure** with sample values right after it compiles.
- **When you add or remove a public procedure**, rebuild its service's interface: `node tools/deploy.mjs iface com.vantiq.academy.<Service>`. Use the full name, because a short name creates a new, empty service. A public procedure missing from the interface makes the whole service fail to bind.
- **Other resources:** `node tools/deploy.mjs res <resource> <file.json>`. For the GenAI procedure `Coach:reason`, never write `script`, `imports`, `computedTaskTypes` or `runtimeVersion`: the server compiles those.
- **Check everything compiles:** `node tools/verify.mjs compile`.
- **Pull the server's copy back to disk:** `node tools/sync.mjs pull`. `node tools/sync.mjs project` writes the project's resource list from `tools/project-manifest.json`. Close the `VantiqAcademy` project in your own IDE first, because the IDE's open copy can overwrite the server's.
- **Keep the co-pilot rules in step.** `Coach.policy` and `shell/src/copilot/policy.ts` must stay identical. `node tools/test-policy.mjs` runs one table of cases against both.
- **Changes to the prompt** (`Coach.systemPrompt`) or the flow change the AI coach's answers. Run the affected evals (below). A change to the tools goes in both `Coach.tools` and the `Coach:reason` flow's custom tools (`verify.mjs compile` compares them). After a change of model or prompt, re-measure the characters per token that `Coach.turn` uses to estimate streamed turns: in an eval's results, `stats.inChars / stats.inputTokens` and `stats.outChars / stats.outputTokens`, summed over the cases.
- **Don't deploy while an eval runs.** A new public procedure unbinds its service until the interface is rebuilt (`deploy.mjs iface`), and a changed signature needs the rebuild too: the questions in flight then fail.

VAIL habits that save time:

- A `return` never exits early: use one result variable and one `return` at the end.
- Use `arr = arr + [x]`.
- There is no short-circuit `&&`/`||`: nest null guards.
- `String.replace` and `String.split` take regular expressions.
- A document's `content` is replaced as a whole.

## Tools

All in `tools/`, run from the repository root. *Main* uses `.mcp.json`; *test* uses `VANTIQ_INSTALL_TOKEN`.

| Tool | What it does | Where |
|---|---|---|
| `install.mjs` | Install, upgrade (`--dry-run`, `--smoke`, `--model`, `--kb-url`, `--no-build`) or `--uninstall` the kit | any namespace (its token) |
| `deploy.mjs` | `proc`, `res`, `iface` and `doc` uploads of single resources | main |
| `sync.mjs` | `pull` the kit's resources to `VantiqAcademy/`; `project` writes the project list | main |
| `verify.mjs` | `compile` checks the kit, and that the coach's tools are the same in the `Coach:reason` flow and in `Coach.tools`; `evals [ids] [--suite golden\|injection] [--no-judge] [--label name]` runs the AI coach's 24 golden questions (with lab context, graded by checks and by the model against a rubric) and 12 red-team cases through `Coach.turn`, and prints pass rate, quality, model calls, tokens, cost and latency per category (costs money: a full run is about $1 to $1.50, the grading included). Results go to `evals/results/` | main (or the namespace of `VANTIQ_TOKEN`) |
| `drift.mjs [server]` | Checks every UI-map anchor and the IDE internals the shell uses against a server's public IDE files; exit 1 on a required miss | any server, no token |
| `check-lessons.mjs [ids]` | Evaluates every step's server checks against the namespace with the shell's own `verify.ts` (needs `npm run build` first) | main |
| `own-labs.mjs [labs] [--real] [--main] [--pkg my.<x>] [--one-ns] [--keep]` | Proves the labs in the learner's own package: follows the last hint of every step and runs its checks, in `my.coachtest`, and removes everything after. `--real` uses a real OpenAI key (secret `CoachTestOpenAIKey`, main namespace) for the AI labs | test (or main) |
| `tutorial.mjs build \| test [project] \| clean` | The Engine Monitor's solutions from Vantiq's published projects. `test` proves every section of a lab project on a renamed copy (`GoldenTestProject`, package `com.vantiq.goldentest`): apply, check, set back, check again (about 5 minutes) | test |
| `pumps.mjs build \| replay \| test \| solutions \| clean` | The Foundations pump application, stage by stage (`tools/pumps-stages.json`), and the labs' `solution.json` from it | test |
| `engine-tutorial.mjs build` | Solutions of the App Components and Stateful Services tutorials | local files |
| `report.mjs [--days n] [--json]` | The cohort report: sections started and finished by lesson, the steps where learners get stuck | main, or `--url`/`--namespace` with the test token |
| `feedback.mjs [--days n] [--down] [--yaml]` | The learners' ratings of the AI coach's answers; `--yaml` prints each thumbs down as a draft case for `evals/questions.yaml` | main, or `--url`/`--namespace` with the test token |
| `check-portal.mjs [--file f]` | The Vantiq Academy courses against LearnDash's published ones (`content/portal/learndash.txt`, refreshed with `learndash-export.js` in the browser) | local |
| `test-engine.mjs` | When a step ticks, waits or moves on, against a pretend IDE | local |
| `test-labs.mjs` | Paths, lessons, Continue, Start and Resume, the lesson after a finished one | local |
| `test-placement.mjs` | Where callouts go | local |
| `test-keys.mjs` | Keys and tokens kept away from the model | local |
| `test-policy.mjs [--local]` | Co-pilot rules in the browser and on the server | local + main |
| `vantiq.mjs`, `content.mjs` | Shared modules: the REST and MCP client, and the content loader | |

## What to test when

| You changed | Run |
|---|---|
| `shell/src/engine/lesson.ts` or `verify.ts` | `node tools/test-engine.mjs` |
| `shell/src/engine/labs.ts`, or paths in `courses.yaml` | `node tools/test-labs.mjs` |
| A course file in `content/courses/`, or LearnDash changed | `node tools/check-portal.mjs` (refresh the export first when LearnDash changed) |
| `shell/src/bridge/placement.ts` | `node tools/test-placement.mjs` |
| `shell/src/coach/keys.ts` or `Inspect.resource` | `node tools/test-keys.mjs` |
| `shell/src/copilot/policy.ts` or `Coach.policy` | `node tools/test-policy.mjs` |
| The UI map | `node tools/drift.mjs` |
| A lab in the learner's own package | `npm run build`, `node tools/own-labs.mjs <lab>`, then a live walk |
| A lab with a shared project (Engine Monitor, Foundations, the engine tutorials) | the generator of its solutions, then `node tools/tutorial.mjs test [EngineMonitorProject \| PumpMonitorProject \| EngineTutorialProject]`, then a live walk |
| A backend procedure | `node tools/deploy.mjs proc …`, run it, `node tools/verify.mjs compile` |
| The prompt or the coach's flow | `node tools/verify.mjs evals <case ids>` |
| Anything in the panel or the bridge | a live walk of the screens it touches |

**Live walks.** A check that passes on the server does not prove the right control was used. Once, a label typed onto the footer's Submit button passed a check meant for a new button. So walk every new or changed section in the coach page:

1. Use **Show me**: every highlight must land on the right control.
2. Use **Do it**: every demo must run.
3. Do the section wrong on purpose: the final check must stay pending.

Walk in the test namespace, with a project of the lab's own open, never inside `VantiqAcademy`. Never let a collaboration's Notify reach your own user id. The walks recorded in CLAUDE.md were driven by a small script that presses Do it or Next step by step; that script is not in this repository yet.

## Conventions

- **Names.** People read *Vantiq Coach*. Identifiers keep *academy*: the package, project, type, secrets and storage keys.
- **Text-free anchors.** Never find a control by its label. In step text, write control names as `**{{label:<anchor>}}**`, so they show in the IDE's language.
- **The CSP.** No inline `style` attributes (set styles through CSSOM), no outside scripts. A new outside origin means changing the CSP in `shell/index.html`.
- **Line endings.** Many files are CRLF. Edit them with tools that keep line endings; Python on Windows must write in binary mode. `styles.css` must reach the browser as LF (the build normalizes it), or the page loses its styles under its own CSP.
- **Secrets.** Never print or commit a token. Lab content never contains a key.
- **Documentation.**
  - Keep ADMIN.md and AUTHORING.md in step with the code.
  - Add what you learn about the IDE and the platform to CLAUDE.md, under the date.
  - Record a decision of the product owner as such.

## Release checklist

1. `npm run build` and `npx tsc -p tsconfig.json`.
2. `node tools/test-engine.mjs`, `test-labs.mjs`, `test-placement.mjs`, `test-keys.mjs`, `test-policy.mjs`.
3. `node tools/drift.mjs`, plus every server you will install on.
4. `node tools/verify.mjs compile`.
5. Regressions of the lab content:
   - `node tools/tutorial.mjs test`, `… test PumpMonitorProject`, `… test EngineTutorialProject`;
   - `node tools/own-labs.mjs`;
   - `--real --main` for the AI labs when the test key is set: it costs a few cents.
6. After prompt changes: `node tools/verify.mjs evals` (all, or the affected cases).
7. Upgrade the test namespace with the installer and walk what changed.
8. Upgrade the main namespace and the installations you look after.
9. Commit, with what was verified in the message.
