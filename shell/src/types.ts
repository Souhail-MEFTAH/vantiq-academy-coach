/** Shared types for the Coach Shell. Content (UI map, lessons) is authored in YAML and compiled into these shapes. */

/** One way of finding a control. Strategies never use visible label text: the IDE is localized. */
export interface Strategy {
  id?: string;
  vnClick?: string; // exact value of the IDE's vn-click attribute
  ngClick?: string;
  ngModel?: string;
  css?: string; // structural CSS only, never text
  modal?: string; // a visible dialog whose leading template comment equals this, e.g. "AddTypePopupController.js"
  ctxKey?: string; // an item of the open right-click menu, by its jQuery contextMenu key (e.g. "openServiceBuilder")
  named?: string; // with css: keep the match whose node label / own text equals this resource or task name ("$1" = anchor argument)
  within?: string; // CSS scope for the search; "@workspace" = the pane area in any layout
  inModal?: string; // restrict the search to the dialog with this template
}

export interface Anchor {
  id: string;
  find: Strategy[];
  label?: string; // English fallback label used when the control is not on screen
  about?: string; // one-line description for the coach model
  menu?: string; // element id of the dropdown this button opens
  parent?: string; // anchor that must be open (a menu) before this one is visible
  optional?: boolean; // conditionally rendered by the IDE; a miss is not drift
}

export type UiMap = Record<string, Anchor>;

/** A verification condition. Level-triggered: true while the IDE is in that state. */
export interface Condition {
  menuOpen?: string; // anchor id of a menu button
  modalOpen?: string; // dialog template
  modalClosed?: string;
  anchorVisible?: string;
  projectOpen?: boolean;
  paneOpen?: string; // a pane whose title contains this text (a resource name, never a label)
  treeHas?: string; // Project Contents lists an entry containing this text
  namespace?: string;
  clicked?: string; // edge: the learner clicked this anchor since the step started
  resource?: ResourceCheck; // platform assertion, evaluated with the learner's own session
  not?: Condition;
  any?: Condition[];
}

export interface ResourceCheck {
  kind: string; // REST resource name: types, services, procedures, sources, clients, designmodels, collaborationtypes...
  id: string; // may contain ${learnerPkg}
  /**
   * path -> expectation. Paths are dotted; `list[key=value]` picks the first array element with that field.
   * Expectations: a plain value (strings compare case-insensitively), "*" present, "!" absent,
   * { contains: x }, { matches: "regex" } (tested against the JSON of the value), { minItems: n }.
   */
  expect?: Record<string, unknown>;
}

export type ActionType = 'highlight' | 'callout' | 'click' | 'fill' | 'openResource' | 'proposeChange';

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
}

export interface Step {
  id: string;
  title?: string;
  text: string; // Markdown-lite, supports {{label:anchor}}, {{ns}}, {{user}}, ${learnerPkg}
  anchor?: string;
  verify?: Condition[]; // all must hold; none = learner presses Next
  when?: Condition; // skip the step unless this holds when it is reached
  hints?: string[];
  demo?: UiAction[]; // "Show me": run in Demonstrate mode, highlighted only in Guide mode
  assist?: 'full' | 'guide' | 'none';
  kb?: { uri: string; note?: string }[];
}

export interface Lesson {
  id: string;
  title: string;
  track: string;
  minutes?: number;
  summary: string;
  sources?: string[];
  requires?: { project?: boolean; developer?: boolean };
  reset?: ResourceCheck[]; // resources this lesson creates, deleted by "Reset lesson"
  writes?: string[]; // resource names (exact or "prefix.*") the co-pilot may change during this lesson, besides ${learnerPkg}.*
  steps: Step[];
}

export interface Track {
  id: string;
  title: string;
  lessons: string[];
}

export interface Content {
  version: string;
  builtAt: string;
  ide: string;
  uiMap: UiMap;
  tracks: Track[];
  lessons: Lesson[];
}
