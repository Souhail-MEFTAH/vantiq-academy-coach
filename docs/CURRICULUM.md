# The Vantiq training curriculum, and what is in Vantiq Coach

Read from the Partner Community on 2026-12-02 (`https://community.vantiq.com/academy-courses/`, `/technical-training-paths/`; sign-in needed). Use it to plan which labs to add next. How to add one: [AUTHORING.md](AUTHORING.md#adding-a-lab).

## In Vantiq Coach today

- **All 27 technical courses**, as video lessons with the portal's own titles: 133 lectures, about 9 hours, 126 of them with a transcript in the knowledge base that the AI coach can answer from. Labs that only the portal has are linked at the lesson.
- **Hands-on labs**: `ide-basics`, `engine-monitor` (Vantiq's Introductory Tutorial, not a course on the portal), the Foundations labs 2.1, 2.3, 3.2, 3.3, 4.2, 5.1, 6.2, 7.2 and 7.3, and from the other courses VAIL DML 1.5, Integration 2.1 and 2.2, Testing Tools 1.4, App & GenAI Components 1.4, Dynamic Client Content 2.1 and 3.2, Launchable Clients 1.1 and 2.2, and Client Layouts 1.3, 2.3 and 3.2. That is 21 of the portal's 41 labs.
- **Not mirrored**: quizzes, exams and certificates; the labs of the other courses that are not named above; Foundations 5.5 and 8.2 (need an OpenAI key) and 7.1 (more than one namespace); sales training; the security training for employees.

The lectures come from Vantiq's Vimeo account, never YouTube. Ten Foundations lectures are missing, because the portal showed a YouTube copy when it was read and their Vimeo numbers are not known: 1.1 Vantiq Applications, 1.2 AI Orchestration, 3.3 Design Model, 4.1 VAIL Features, 4.2 App Builder VAIL, 5.1 State in Activity Patterns, 5.2 Generative Large Language Models, 5.3 Agents, 6.1 The Vantiq Client, 8.2 LLM Playground. (Earlier on the same day the portal still played 0.0, 1.3 and 2.2 from Vimeo: it was being changed.) To add one, put its number under `videos` in the lesson's `lab.yaml`.

### How the Foundations labs differ from the portal's

- One project (`PumpMonitorProject`) and **one package** (`com.vantiq.pumps`) instead of three packages (`pkg.sensors`, `pump.monitor`, `world.maps`), so that the coach can set sections back and remove the project safely. Resource, task and widget names are the portal's.
- The first section creates an empty project; the portal has the learner create a namespace and import the Lab Kit. The data files come from the coach page.
- The checks are modelled on the kit's own check procedures (`lab.kit.Tutor.checkL…`). Code is written anew.
- The Discussion widget of lab 6.2 needs the agent of lab 5.5 and is left out.
- RepairService (labs 7.2 and 7.3) is in a namespace of its own on the portal and gets `PumpFailure` through the catalog of lab 7.1. Here it is the third service on the Design Model. Every technician gets one notification (`[event.techs[event.counter].UserId]`), where the portal's loop sends all of them to everybody each time, so `getUserId` is not needed.
- Lab 7.3 has a procedure `answerAsMe` that answers a notification, so that the lab can be finished without a phone.
- Lab 3.3 has an extra step that gives `PumpEvent` its schema back: the IDE empties it when SenseService is placed on the Design Model (build 1.44.8).

### The labs of the other courses

They are written anew in the learner's own package, with the portal's exercises and other data (work orders of the five pumps, visitors). Differences: Integration 2.2 uses the records of 2.1 instead of a second kit; the Testing lab's integration test is checked by its definition, because running it makes Vantiq create a testing namespace; the App Components lab uses event generators instead of the training data generator; the Launchable Clients and Client Layouts labs have clients and pictures of their own (a team table, a plant page, an area picker for a floor plan), and the portal's Client Layouts 1.3 asks the learner to copy a much richer page.

| Still missing | What it needs |
|---|---|
| Assemblies · Foundations 5.5, 8.2 · GenAI Builder 2.2, 4.2 · VAIL AI (5 labs) · Visual Event Handler AI 1.2, 2.1 · Multi-Agent (4 labs) | a key for the models the learners use (the portal's kits use OpenAI, also for embeddings) |
| Foundations 7.1 · Deployment 1.4.1 | two or three namespaces |
| Version Control 1.1 · Edge 1 and 3 · Organization Administration 2.2 (Grafana) | tools outside the IDE, or administrator rights |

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
