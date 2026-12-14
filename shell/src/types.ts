/** Shared types for the Coach Shell. Content (UI map, lessons) is authored in YAML and compiled into these shapes. */

/** One way of finding a control. Strategies never use visible label text: the IDE is localized. */
export interface Strategy {
  id?: string; // "$1": the anchor's argument is the id (a Client Builder widget)
  vnClick?: string; // exact value of the IDE's vn-click attribute
  ngClick?: string;
  ngModel?: string;
  css?: string; // structural CSS only, never text
  modal?: string; // a visible dialog whose leading template comment equals this, e.g. "AddTypePopupController.js"
  ctxKey?: string; // an item of the open right-click menu, by its jQuery contextMenu key (e.g. "openServiceBuilder")
  named?: string; // with css: keep the match whose node label / own text equals this resource or task name ("$1" = anchor argument)
  within?: string; // CSS scope for the search; "@workspace" = the pane area in any layout
  inModal?: string; // restrict the search to the dialog with this template
  last?: boolean; // of several matches on screen, the last one: the row just added to a list (a tag, an example)
  fromEnd?: number; // of several matches on screen, this one counted from the end (1 = the last, 2 = the one before)
  rowOf?: string; // keep matches in the table row whose first cell starts with this name ("$1" = anchor argument)
  ofNode?: string; // Design Model connector dots of the node with this label ("$1"); "Node/CONNECTOR" picks one dot
  linkOf?: string; // canvas lines between two tasks, "From/To" ("$1"), by the d3 data of the line
}

export interface Anchor {
  id: string;
  find: Strategy[];
  label?: string; // English fallback label used when the control is not on screen
  about?: string; // one-line description for the coach model
  menu?: string; // element id of the dropdown this button opens
  parent?: string; // anchor that must be open (a menu) before this one is visible
  optional?: boolean; // conditionally rendered by the IDE; a miss is not drift
  safe?: boolean; // styled as a danger button by the IDE, but destroys nothing (Stop Capture): Do it may click it
  rowAction?: boolean; // an action the IDE keeps in a hidden cell of a list row and offers in the row's right-click menu: Do it clicks it there
}

export type UiMap = Record<string, Anchor>;

/** A verification condition. Level-triggered: true while the IDE is in that state. */
export interface Condition {
  menuOpen?: string; // anchor id of a menu button
  modalOpen?: string; // dialog template
  modalClosed?: string;
  anchorVisible?: string;
  filled?: string; // the field this anchor finds is on screen and not empty (a folder the IDE remembered)
  projectOpen?: boolean | string; // any project, or this one by name
  active?: string; // the pane in front shows this resource, "kind/id" (REST kinds: services, clients, designmodels...)
  saved?: string; // no open pane has unsaved changes to this resource, "kind/id"
  watched?: string; // edge: this training video (its Vimeo or YouTube id) ended, or the learner says so, since the step started
  records?: { type: string; where?: Record<string, unknown>; min?: number; max?: number; ns?: string }; // how many records the type holds (that match `where`), in `ns` or the IDE's namespace
  handler?: HandlerCheck; // the event handler as it is in the editor right now, saved or not
  paneOpen?: string; // a pane whose title contains this text (a resource name, never a label)
  treeHas?: string; // Project Contents lists an entry containing this text
  namespace?: string;
  clicked?: string; // edge: the learner clicked this anchor since the step started
  resource?: ResourceCheck; // platform assertion, evaluated with the learner's own session
  not?: Condition;
  any?: Condition[];
}

/**
 * The visual event handler open in the IDE, unsaved edits included. `expect` paths start at `tasks.<name>` (pattern,
 * configuration.childStreams, configuration.<property>...) or `contexts.<name>`; expectations as in ResourceCheck.
 */
export interface HandlerCheck {
  id: string; // the handler's resource name, e.g. com.acme.Orders.OrderPlaced
  expect?: Record<string, unknown>;
}

export interface ResourceCheck {
  kind: string; // REST resource name: types, services, procedures, sources, clients, designmodels, collaborationtypes...
  id: string; // may contain ${learnerPkg}
  ns?: string; // the namespace to look in (may contain ${learnerTag}, ${coachNs}); default: the one the IDE is in
  /**
   * path -> expectation. Paths are dotted; `list[key=value]` picks the first array element with that field.
   * Expectations: a plain value (strings compare case-insensitively), "*" present, "!" absent,
   * { contains: x }, { matches: "regex" } (tested against the JSON of the value), { minItems: n }.
   */
  expect?: Record<string, unknown>;
}

export type ActionType = 'highlight' | 'callout' | 'click' | 'fill' | 'openResource' | 'proposeChange' | 'drag' | 'upload' | 'pause';

export interface UiAction {
  type: ActionType;
  target?: string;
  note?: string;
  text?: string;
  value?: string;
  resource?: string;
  id?: string;
  op?: string; // proposeChange: create | update | delete
  summary?: string;
  definition?: unknown;
  optional?: boolean; // Show me: skip this action when its target is not on screen (e.g. Save when nothing changed)
  wait?: number; // Show me: seconds to wait for the target to appear (e.g. the next live event), at most 30
  right?: boolean; // click: with the right button, to open a right-click menu (canvas tasks and nodes)
  shift?: boolean; // click: with Shift held, to add a canvas task to the selection (GenAI Builder: Enclose In…)
  double?: boolean; // click: a double click (rename a note on the System Modeler canvas)
  append?: boolean; // fill: a code editor keeps its code and gets the value added at the end (unless it has it already)
  to?: string; // drag: the anchor to drop on (a palette entry is dragged there with the mouse)
  dx?: number; // drag: drop this many pixels right of the destination's center; click: click this far right of the target's center
  dy?: number; // drag: and this many pixels below it
  name?: string; // upload: the file's name (by default the step's own data file, name and rows)
  seconds?: number; // pause: how long Do it waits (a capture collecting events), at most 120
}

/** A group of demo actions that runs only while its condition holds, so Show me can continue half-done work. */
export interface DemoGroup {
  when: Condition;
  do: DemoItem[];
  doOnly?: true; // only when the coach does the step (a fresh copy of a pane, a second try); Show me leaves it out
}

export type DemoItem = UiAction | DemoGroup;

/** A Vantiq training video, played from Vantiq's Vimeo account or its YouTube channel. */
export interface Video {
  id: string; // its number on Vimeo, or its id on YouTube
  host: 'vimeo' | 'youtube';
  title: string;
  seconds: number;
  uri?: string; // its transcript in the knowledge base
  unlisted?: boolean; // Vimeo only: plays only with a code, which signed-in learners get from the namespace
}

export interface Step {
  id: string;
  title?: string;
  text: string; // Markdown-lite, supports {{label:anchor}}, {{ns}}, {{user}}, ${learnerPkg}
  anchor?: string | string[]; // what to point at; with a list, the first one on screen
  verify?: Condition[]; // all must hold; none = learner presses Next
  when?: Condition; // the step does not apply here unless this holds when it is reached: it is passed over
  already?: Condition; // done before the learner got here, though `verify` cannot tell (an import that must not be repeated)
  outcome?: boolean; // false: what the step checks is passing, not part of the section's result
  hints?: string[];
  demo?: DemoItem[]; // what "Do it" does; "Show me" only points at its targets
  video?: Video; // a step of the generated video section
  assist?: 'full' | 'guide' | 'none';
  kb?: { uri: string; note?: string }[];
  file?: { name: string; rows: Record<string, unknown>[] }; // data the step needs, offered as a JSON file to save
  handOver?: boolean; // Show me does only the beginning; the rest is the learner's
  provide?: SolutionOp[]; // starting material in the learner's own package: the coach creates it when the learner asks for it
}

/** One section of a lab, or a video (`kind: video`, "v-<video id>", generated by tools/content.mjs: a lecture of a unit, or a recording of a lab being done). */
export interface Lesson {
  id: string;
  kind?: 'video';
  walkthrough?: boolean; // a video of a lab being done (optional: it does not count towards anything)
  title: string;
  minutes?: number;
  summary: string;
  sources?: string[];
  requires?: { project?: boolean; developer?: boolean };
  coachNote?: string; // facts the coach should know while this lesson runs (e.g. errors that are expected)
  reset?: ResourceCheck[]; // resources this lesson creates, deleted by "Reset lesson"
  writes?: string[]; // resource names (exact or "prefix.*") the co-pilot may change during this lesson, besides ${learnerPkg}.*
  steps: Step[];
}

/** One write that brings a resource to a lesson's known-good end state. See engine/solutions.ts. */
export interface SolutionOp {
  kind: string;
  id: string;
  create?: Record<string, any>; // full definition, used only when the resource does not exist
  put?: Record<string, any>; // top-level properties replaced as a whole
  merge?: Record<string, any>; // deep merge: objects are merged, everything else is replaced
  unset?: string[]; // paths to delete
  removeNodes?: string[]; // Design Model: External System nodes to delete, by label
  rows?: Record<string, any>[]; // kind "records": the type's records, inserted when it has none (`id` is the type); kind "entries": a semantic index's entries ({ id, resource }), added when it has none (`id` is the index)
  resave?: boolean; // save again even when nothing changed (a service generates its state procedures on save)
}

export interface Solution {
  summary: string; // what it changes, for the confirmation
  open?: { kind: string; id: string }; // what to show the learner afterwards
  ops: SolutionOp[];
}

/** A lab: a topic of a unit, with its hands-on sections (and, before them, recordings of the lab being done). */
export interface Lab {
  id: string;
  title: string;
  summary?: string;
  walkthrough?: string[]; // video sections: the lab being done (optional)
  sections: string[]; // the hands-on ones, in order
  links?: { title: string; url: string }[]; // labs of this lesson that are only on the course portal
  needs?: string[]; // labs whose results this one uses (their OpenAI key, the Foundations application...)
  namespaces?: string[]; // other namespaces the learner works in during this lab (may contain ${learnerTag}): the coach stays open there
  project?: { name: string; package: string }; // shared by the namespace, and by every lab that names it: their sections build on each other in course order
}

/** A topic of a unit: a video (its section) or a lab. */
export interface Topic {
  kind: 'video' | 'lab';
  title: string;
  section?: string; // video: its section "v-<video id>"
  lab?: string; // lab: its id
}

/** A unit of a course: a LearnDash lesson for the courses of the course portal. Its topics come in this order. */
export interface Unit {
  id: string; // "<course>-u<n>"
  title: string;
  topics: Topic[];
}

export interface Course {
  id: string;
  title: string;
  group?: string; // heading in search results; the category of a course that is in no path
  portal?: string; // the LearnDash course it mirrors (its slug on community.vantiq.com)
  units: Unit[];
  labs: string[]; // its labs, in unit order
}

/** A training path of the course portal (Server Developer, AI Developer...). Most learners follow one, so the home screen shows it alone. */
export interface Path {
  id: string;
  title: string;
  summary: string;
  courses: string[]; // all of them, in the order a learner takes them (the start courses too)
}

export interface Content {
  version: string;
  builtAt: string;
  ide: string;
  uiMap: UiMap;
  start: string[]; // courses shown first, above the paths (Getting started, the OpenAI key)
  paths: Path[];
  courses: Course[];
  labs: Lab[];
  lessons: Lesson[];
  solutions: Record<string, Solution>; // by lesson id
}
