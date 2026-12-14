# The Vantiq training curriculum, and what is in Vantiq Coach

Read from the Partner Community on 2026-12-02 (`https://community.vantiq.com/academy-courses/`, `/technical-training-paths/`; sign-in needed), and the courses' structure from LearnDash on 2026-12-14. Use it to plan which labs to add next. How to add one: [AUTHORING.md](AUTHORING.md#adding-a-lab).

## The structure follows LearnDash (2026-12-14)

The 27 published English courses of the Vantiq Academy are in the coach with exactly their LearnDash structure: the course and lesson titles verbatim, numbers included, and each lesson's lectures and labs in LearnDash's order (a lecture that comes after a lab in LearnDash comes after it here). Quizzes are left out. The export is `content/portal/learndash.txt` (read through LearnDash's REST API, read-only); `node tools/check-portal.mjs` compares the course files with it and found no differences on 2026-12-14. AUTHORING.md, *Mirroring LearnDash*, says how to refresh it.

What that changed on 2026-12-14:

- The coach has lessons now: a course unfolds into LearnDash's lessons, a lesson into its topics.
- Labs carry LearnDash's titles (*Lab 2.1: Services & Sources*). Integration's lab became two labs, Lab 2.1 and Lab 2.2, as in LearnDash; VAIL AI 3.1's callback is the lab *Adding a Callback to a Conversation*; GenAI Builder's two labs are one topic, *GenAI Builder Class Labs*, at the end of the course.
- LearnDash's 12 recordings of Foundations labs being done are the labs' walkthrough videos (optional).
- The videos are the ones LearnDash plays: the Foundations introduction and five Foundations lectures moved to LearnDash's YouTube copies, Server Developer Best Practices 1.2 to its 1.45 recording; the 26-second GenAI Builder lab demo that LearnDash no longer has is gone.
- *Getting Started with Agentic Coding Vantiq Applications* is a course of its own, listed after Getting started.
- Not mirrored: LearnDash's 15 unpublished courses (among them a new *AI Applications Developer Foundations Course*, *AI in Event-Driven Applications*, *Design Model*, *Vantiq Software Development Life Cycle*), and the Japanese and Korean Foundations courses, which play the English course's videos. When Vantiq publishes a course, refresh the export and add it.

## In Vantiq Coach today

- **All 27 technical courses**, with LearnDash's lessons, lectures and labs (above): every published lecture (145 on 2026-12-14), and 13 short how-to videos (four *Short videos* courses, each in the training paths it serves). 173 videos in all: 161 lectures and 12 lab walkthroughs.
- **Hands-on labs**: `ide-basics`, `engine-monitor` (Vantiq's Introductory Tutorial, not a course on the portal), the Foundations labs 2.1, 2.3, 3.2, 3.3, 4.2, 5.1, 5.5, 6.2, 7.2, 7.3 and 8.2, and from the other courses VAIL DML 1.5, Integration 2.1 and 2.2, Testing Tools 1.4, App & GenAI Components 1.4, Dynamic Client Content 2.1 and 3.2, Launchable Clients 1.1 and 2.2, Client Layouts 1.3, 2.3 and 3.2, VAIL AI 1.2, 2.1, 3.1 (with *Adding a Callback to a Conversation*) and 4.1, GenAI Builder 2.2 and 4.2, Visual Event Handler AI 1.2 and 2.1, AI Multi-Agent Architecture 1.1, 1.2, 1.3 and 1.5, and the labs that work across namespaces or outside the IDE: Foundations 7.1, Assemblies, Distributed Deployment 1.4.1, Version Control 1.1, Edge 1 and 3, and Organization Administration 2.2 (Grafana). That is all 43 of the portal's labs. `openai-key` (*Your own OpenAI key*) comes before the AI labs and is not a lab of the portal.
- **Not mirrored**: quizzes, exams and certificates; sales training; the security training for employees.
- **The tutorials of the Vantiq documentation** (`/docs/system/tutorials/`, 22 of them, added 2026-12-08): Introductory is `engine-monitor`, which also has *Testing the Introductory Tutorial* as its section 10. Since 2026-12-14 it is the first lesson of the tutorial course *The engine monitor* (with App Components and Stateful Services after it), the first course under Tutorials; it was in Getting started before, where learners on a path did the same ground as Foundations twice (the user's decision). The other 21 are the labs `tut-*` under the heading *Tutorials*: Quickstart (Claude Code); App Components and Stateful Services (in their own copy of the finished engine monitor); Client Builder, Client Components (with a progress-bar script of our own instead of progressbar.js), Floor Plan; Introduction to Collaboration, Advanced Collaborations, Conversation; GenAI Builder as three labs (formats and streaming, ingestion, NeMo guardrails: the rest of that tutorial is covered by the GenAI Builder and VAIL AI labs); Sources and Testing the Source (OpenWeatherMap with the learner's own key); Debugging and Testing the Debugging; System Modeler (1.45 has no Generate Design Model: the lab provides it); Catalogs, Assemblies, Deployment (across namespaces of the learner's); Open Inference and User and Namespace Administration as reading labs. Each is written for 1.45 in the learner's own package and corrects the tutorial's mistakes (listed in each lab's `coachNote`).

Since 2026-12-14 90 videos play from Vantiq's Vimeo account and **83 from Vantiq's YouTube training channel** (`vantiq_training`, unlisted), as LearnDash plays them (the 12 lab walkthroughs and LearnDash's YouTube copies of six lectures came then). Before that the newest recording won, wherever it was; this is what moved to YouTube on 2026-12-08:

- the ten Foundations lectures the portal itself played from YouTube: 1.1 Vantiq Applications, 1.2 AI Orchestration, 3.3 Design Model, 4.1 VAIL Features, 4.2 App Builder VAIL, 5.1 State in Activity Patterns, 5.2 Generative Large Language Models, 5.3 Agents, 6.1 The Vantiq Client, 8.2 LLM Playground. For 1.2, 3.3, 5.2 and 5.3 the portal's YouTube copies are gone (404): Vantiq re-recorded them for 1.45 (`E_EDAFound_145_…`), and those are what play here;
- four lectures of the 1.45 edition that the portal did not have on 2026-12-02: GenAI Builder *GenAI Fundamental Components* and *MCP Servers in GenAI Flows* (GenAI Builder lesson 1), Integration *Setting Up Python Services* and *Using Python Services* (Integration lesson 4, before *MCP Servers*); LearnDash has all four since;
- 13 short how-to videos that belong to no portal course (in the courses `videos-platform` (every path), `videos-services` (Server Developer), `videos-clients` (UI Developer) and `videos-ai` (AI Developer), group *Short videos*): how Vantiq works, namespace invites, project secrets, the REST API, creating a source, ComputeStatistics and Analytics, SplitByGroup, calling procedures by properties, arranging widgets, widget CSS, generative AI, the LLM Playground, a question about a picture. Several are from the 1.35 era (`GS135_…`), as is the IDE introduction the portal itself uses.
- 38 lectures that played from Vimeo until then, now in their 1.45 recording (listed below).

Where they came from: the knowledge base's video indexes (`vantiq://kr/<subject>/context/videos.md`, 175 YouTube links, each with its transcript), compared with the portal's outline. Left out: copies of the edition that already plays from Vimeo, older editions of current lectures (134_PROC, 138_Integration 1.2/1.3, 143_AIFoundation, OLD_DCL1 Packages), duplicates (143_DynMapViewer, 142_CliCom 3.2), the two 35-second VCS clips (the CLI changed in 1.45), and 17 links that are gone. **38 lectures switched from Vimeo to their 1.45 recording on YouTube** (`145_…`, the user's decision of 2026-12-08): Foundations 1.3, 2.1, 2.3, 3.1, 3.2, 5.4, 5.5, 7.1, 7.2; GenAI Builder 1.1, 1.2, 1.3, 1.4 (renumbered 1.4 and 1.5 there), 2.1, 2.2, 3.1, 4.1, 4.2; VEH AI 1.1 to 1.3 and 2.1; App & GenAI Components 1.1 to 1.4; Catalog 2.2; Edge 1.1, 2.1, 3.1; CLI 1.1 to 1.3; Org Admin 2.2; System Model 1.1, 1.2; Integration 2.3, 3.2. About half are new recordings (Edge, CLI, App Components, System Model and four of GenAI Builder differ by a minute or more); for the others the length is within a few seconds, so they are probably the same recording republished under the 1.45 name. Their transcripts are the 1.45 ones. Integration 1.1, 2.1, 3.1, 5.1 and the four VAIL DML lectures stay on Vimeo: the portal already plays their 1.45 edition there. Integration's *Using a Camel Assembly (Demonstration)* stays too, although the 1.45 edition has no such lecture.

### How the Foundations labs differ from the portal's

- One project (`PumpMonitorProject`) and **one package** (`com.vantiq.pumps`) instead of three packages (`pkg.sensors`, `pump.monitor`, `world.maps`), so that the coach can set sections back and remove the project safely. Resource, task and widget names are the portal's.
- The first section creates an empty project; the portal has the learner create a namespace and import the Lab Kit. The data files come from the coach page.
- The checks are modelled on the kit's own check procedures (`lab.kit.Tutor.checkL…`). Code is written anew.
- The Discussion widget of lab 6.2 needs the agent of lab 5.5 and the learner's key, so it is the last section of lab 8.2.
- Lab 5.5: AnalyzeService uses the learner's `Gpt` (*Advanced Agent Extension Options*) instead of `io.vantiq.a2a.agentDispatch` and `VANTIQ_A2A_SECRET`, and has *Discussion Creation* off for the Discussion widget. It keeps the default planning dispatch, which chose the right skill for all three kinds of question in a test. The three skills and the prompt of `explainPumpCondition` are written anew; the agent card and the A2A question are procedures in the learner's own package.
- Lab 8.2: the embedding model is `huggingface/all-MiniLM-L6-v2`, which needs no key (the portal uses OpenAI's with `VANTIQ_A2A_SECRET`), and the maintenance manual is written anew. Without a phone, the questions are tried by running `answerRepairQuestion`.
- RepairService (labs 7.2 and 7.3) is in a namespace of its own on the portal and gets `PumpFailure` through the catalog of lab 7.1. Here it is the third service on the Design Model. Every technician gets one notification (`[event.techs[event.counter].UserId]`), where the portal's loop sends all of them to everybody each time, so `getUserId` is not needed.
- Lab 7.3 has a procedure `answerAsMe` that answers a notification, so that the lab can be finished without a phone.
- Lab 3.3 has an extra step that gives `PumpEvent` its schema back: the IDE empties it when SenseService is placed on the Design Model (build 1.44.8).

### The labs of the other courses

They are written anew in the learner's own package, with the portal's exercises and other data (work orders of the five pumps, visitors). Differences: Integration 2.2 uses the records of 2.1 instead of a second kit; the Testing lab's integration test is checked by its definition, because running it makes Vantiq create a testing namespace; the App Components lab uses event generators instead of the training data generator; the Launchable Clients and Client Layouts labs have clients and pictures of their own (a team table, a plant page, an area picker for a floor plan), and the portal's Client Layouts 1.3 asks the learner to copy a much richer page.

### The AI labs

Decided on 2026-12-02: learners use **OpenAI with a key of their own**. Each stores it in the secret `${learnerPkg}.OpenAIKey` and makes the LLM `${learnerPkg}.Gpt` (lab `openai-key`); the AI labs name that lab under `needs`. The labs are written anew, with a pump station as their story instead of the portal's executive assistant, dog psychologist and celebrity party. Differences:

- Embeddings come from `huggingface/all-MiniLM-L6-v2`, which runs on the Vantiq server without a key.
- VAIL AI: every lab has a service of its own, so none depends on another. The callback is registered by the client, because the Conversation widget of 1.44.8 does that only for the conversation of a collaboration.
- GenAI Builder 4.2 continues a help desk instead of the celebrity news of lab 2.2 and needs no Tavily key (the portal's lab 3 searches the web with one).
- Visual Event Handler AI: the chat window talks to the service with events, instead of code that publishes and builds widgets. Prompt templates are left to VAIL AI 2.1.
- AI Multi-Agent Architecture keeps the portal's three agents and their names (`OrchestratorAgent`, `TimeExpert`, `WeatherExpert`, the planner `ReWOOPlan`, the skill `requestHandler`, the client `AskTheExperts`), in the learner's package. Differences: every agent uses the learner's `Gpt` through its *Advanced Agent Extension Options* instead of `io.vantiq.a2a.agentDispatch` and the namespace's `VANTIQ_A2A_SECRET`; the orchestrator dispatches with `algorithm: tools` (the default planning turned time questions down) and has *Discussion Creation* off (with it on, the Discussion widget of 1.44.8 shows every answer as an error, see AUTHORING); the planner prompt is a document of our own that describes the JSON in words; the graph is made by a VAIL CodeBlock instead of a Python Transform; `requestHandler` finds only the experts of the learner's package, gets the discussion id from the current task (no extra parameter to add and remove), and answers when no expert fits. Lab 1.5 asks for the user's location instead of a magic word, answers an agent's question from VAIL, and the Tokyo button shows the answer with `client.infoDialog`.

### The labs across namespaces and outside the IDE

Added on 2026-12-03. The learner makes the extra namespaces in the IDE (`${learnerTag}_Catalog`, `_Field`, `_Consumer`, `_DPNode1`, `_DPNode2`, `_Branch`); a lab lists them under `namespaces`, so the coach stays open there (AUTHORING: *Labs in more than one namespace*).

- **Foundations 7.1** (*The service catalog*): a catalog in `${learnerTag}_Catalog`, AnalyzeService of the pump application published to it, and a field team's namespace that subscribes and draws a RepairService on a Design Model. The portal's `pump.repair.RepairService` is `com.vantiq.field.RepairService` here, so that it is not taken for the RepairService of labs 7.2 and 7.3. Walked by hand.
- **Assemblies**: a small application of our own (a client that asks the learner's model for maintenance tips, with the instructions and the client theme as configuration) instead of the dog picture. Converted, configured, published, installed in `${learnerTag}_Consumer` and updated. Walked by hand, without an OpenAI key in that namespace; the answer of a real model was seen in `own-labs --real`.
- **Distributed Deployment 1.4.1**: an application of our own split over two partitions and deployed to two namespaces through nodes, an environment and a deployment with records as a parameter. Walked by hand.
- **Organization Administration 2.2** (Grafana): a project of its own with an event generator that keeps the namespace busy, then the Grafana dashboards. Walked by hand.
- **Edge 1 and 3**: Docker on the learner's computer, so the coach cannot see those steps. The cloud side of lab 3 (partitions, environment, deployment, token, node template and configuration) was walked by hand; nothing on an Edge server was tried.
- **Version Control 1.1**: needs the Vantiq CLI running as the IDE's VCS server on the learner's computer (`vantiq VCSSERVER`). Walked by hand with the CLI 1.44.8 and Git, and proved by own-labs.

The instructions of these labs are in the kits' project descriptions (`labkits/texts/`, extracted) and partly in the knowledge base (`labkits/kb/`).

The lab kits of all courses are in `labkits/` on the author's machine (git-ignored; downloaded from the portal with the user's permission). `labkits/portal-courses.json` is the outline as read from the portal.

## Applications Developer Foundations Course

25 short video lectures, 23 quizzes, 12 labs, a final exam. About 1.5 hours of video and 8.5 hours of labs. Every lab follows one or more lectures, which is the shape of a lab here (`videos`, then `sections`).

| Lab | Lectures since the previous lab | Needs |
|---|---|---|
| 2.1 Services & Sources | 1.1 Vantiq Applications · 1.2 AI Orchestration · 1.3 Vantiq Application Architecture · 2.1 Service Sources | the lab kit project |
| 2.3 Simulating Events | Schema & Standard Types · 2.3 Simulating Events | |
| 3.2 Service & Visual Event Handler | Service Event Handlers · 3.2 Visual Event Handler Activity Patterns | |
| 3.3 Design Model | 3.3 Design Model | |
| 4.2 VAIL Procedures | VAIL Features · 4.2 App Builder VAIL | |
| 5.1 Maintaining Statistics With State | 5.1 State in Activity Patterns | |
| 5.5 Agents and Skills | 5.2 Generative Large Language Models · 5.3 Agents · 5.4 GenAI Builder · 5.5 Prompt Templates | an OpenAI API key (check) |
| 6.2 Building a Real Time Dashboard | The Vantiq Client · 6.2 Client Builder Widgets | |
| 7.1 The Service Catalog | 7.1 Application System Catalog Architecture | probably more than one namespace (check) |
| 7.2 Service Collaborations | 7.2 Service Collaborations | |
| 7.3 Vantiq Mobile App Clients | 7.3 Vantiq Mobile App Clients | a phone with the Vantiq mobile app |
| 8.2 Building an AI Chat Window | 8.1 Semantic Searches · 8.2 LLM Playground | an OpenAI API key (check) |

Closing lecture: 8.3 Continuing Your Learning Journey. The *Needs* column is from the first lab's page and the lab titles; only lab 2.1's page was opened.

Facts that matter when turning these into labs here:

- The 12 labs build **one application**: five HVAC pumps in a smart building, with the services Sense, Analyze and Repair and the client PumpStatus. Each lab starts from the previous one's result, so the lab needs a shared `project` and solutions, like `engine-monitor`.
- The starting project is the lab kit (`lab.kit_.LabKit.zip`, linked from the lab 2.1 page). The step-by-step text is inside it (also in Korean, Japanese and Arabic), not on the page, and not in the knowledge base.
- **The knowledge base describes an older edition of these labs** (`vantiq://kr/lab/context/_143_FounLabStartCheck.md`, five labs about a dog behavior app). Do not write the new labs from it.
- The lab 2.1 page ends with a recording of the lab being done (on YouTube). Useful for an author.
- Lectures on the portal play from Vantiq's Vimeo account. The knowledge base links YouTube copies of some of the same recordings (same file name, for example `144_DCL1_L1_1.3_AppArch`); its transcripts can be used for `uri`.
- The lecture pages offer their slides in English, Korean and Japanese.

## The other technical courses

| Course | Path(s) | Lab text in the KB |
|---|---|---|
| Getting Started with Agentic Coding for Vantiq Applications | Foundations | |
| System Model | Architect | |
| Server Developer Best Practices | Architect, Server Developer | |
| Version Control System | Server, AI, UI Developer | |
| Testing Tools | Server Developer | |
| Visual Event Handler AI Features | Server, AI Developer | |
| VAIL Procedures, Tools & Skills | Server, AI Developer | |
| Integration | Server, UI Developer | |
| VAIL DML | Server Developer | |
| VAIL Rules | Server Developer | |
| App & GenAI Components | Server, AI Developer | `_140_App_GenAI_ComponentLab.md` |
| The Vantiq Catalog | Server, UI Developer | |
| Assemblies | Server, UI Developer | `_142_AssemblyLabStart.md` |
| Distributed Deployment | Server Developer | |
| Vantiq Edge | Server Developer | |
| GenAI Builder | AI Developer | `_143_GABLabs_Lab3Solution.md` |
| VAIL AI | AI Developer | `_143_VAIL_AI_LabStart.md` |
| AI Multi-Agent Architecture | AI Developer | |
| Client Developer Best Practices | UI Developer | |
| Client Layouts, Templates & Components | UI Developer | |
| Launchable Clients | UI Developer | |
| Dynamic Client Content | UI Developer | `_142_DynClientLab.md` |
| Vantiq Server Deployment | Administrator | |
| System Administration | Administrator | |
| Organization & Namespace Administration | Administrator | |
| Vantiq Command Line Interface | Administrator | |

KB lab texts are in `vantiq://kr/lab/context/`. Check their edition against the portal before using one (see above). Some are done outside the IDE (the command line, server deployment, Edge) and do not fit a coach that checks work in the IDE.

Sales training paths and the security training for employees are left out.
