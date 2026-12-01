/**
 * Lesson recorder for authors (page opened with ?author=1). The author does a task in the IDE; every click and
 * field change becomes a lesson step, with the anchor it touched, a demo action, and a check derived from what
 * the IDE did next (a dialog or menu opened, a dialog closed, a pane opened). Controls the UI map does not know
 * yet get a proposed anchor, built from the same text-free handles the locator uses and tested against the live
 * IDE before it is suggested. The result is YAML to paste into content/.
 */
import type { Anchor, Condition, Step, Strategy, UiAction } from '../types';
import type { IdeFrame } from '../bridge/frame';
import type { IdeEvent, Sensor } from '../bridge/sensor';
import { modalTemplate, type Locator } from '../bridge/locator';

const ACTIONABLE = '[vn-click],[ng-click],button,a,[role="button"],[role="menuitem"],td.gePaletteObject,g.nodeGroup,li[id],[id]';
const FIELD = 'input,select,textarea';
const SECRET = /pass(word)?|secret|token|apikey|credential/i;
const WORKSPACE = '#FLEXGRID, #TILEGRID, #CUSTOMGRID';
const OUTCOME_MS = 2500;

export interface NewAnchor {
  id: string;
  anchor: Anchor;
  verified: boolean; // the proposed strategy resolves back to the recorded control
  note?: string;
}

export interface Recorded {
  kind: 'click' | 'fill';
  anchor: string;
  label: string;
  value?: string;
  modal: string | null;
  at: number;
  outcome: Condition[];
}

const camel = (s: string) =>
  s
    .replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''))
    .replace(/^[A-Z]/, (c) => c.toLowerCase());

/** A short name for a dialog from its template: AddTypePopupController.js -> addType. */
const dialogName = (tpl: string) => camel(tpl.replace(/\.js$/, '').replace(/(Popup)?Controller$/, '').replace(/Popup$/, '')) || 'dialog';

/** Ids the IDE generates per instance (numbers, uuids) are useless as anchors. */
const stableId = (id: string) => /^[A-Za-z][\w-]*$/.test(id) && !/\d{2,}|[0-9a-f]{8}/i.test(id);

export class Recorder {
  recording = false;
  actions: Recorded[] = [];
  newAnchors: NewAnchor[] = [];
  private doc: Document | null = null;
  private onChangeFns: (() => void)[] = [];
  private readonly clickTap = (ev: Event) => this.onClick(ev);
  private readonly changeTap = (ev: Event) => this.onFieldChange(ev);
  private timer = 0;

  constructor(
    private frame: IdeFrame,
    private locator: Locator,
    sensor: Sensor,
    private vars: Record<string, string>,
  ) {
    sensor.onEvent((e) => this.onIdeEvent(e));
  }

  onChange(fn: () => void): void {
    this.onChangeFns.push(fn);
  }

  private changed(): void {
    for (const fn of this.onChangeFns) fn();
  }

  start(): void {
    this.actions = [];
    this.newAnchors = [];
    this.recording = true;
    this.attach();
    // The IDE document is replaced when the IDE reloads: re-attach the taps.
    this.timer = window.setInterval(() => this.attach(), 500);
    this.changed();
  }

  stop(): void {
    this.recording = false;
    clearInterval(this.timer);
    this.detach();
    this.changed();
  }

  private attach(): void {
    const d = this.frame.doc;
    if (!d || d === this.doc) return;
    this.detach();
    this.doc = d;
    d.addEventListener('click', this.clickTap, true);
    d.addEventListener('change', this.changeTap, true);
  }

  private detach(): void {
    if (!this.doc) return;
    this.doc.removeEventListener('click', this.clickTap, true);
    this.doc.removeEventListener('change', this.changeTap, true);
    this.doc = null;
  }

  // ----- capture -----

  private modalOf(el: Element): string | null {
    const m = el.closest('.modal');
    return m ? modalTemplate(m) : null;
  }

  private labelOf(el: Element): string {
    const h = el as HTMLElement;
    let t = (el.getAttribute('aria-label') || el.getAttribute('title') || (el as HTMLInputElement).placeholder || h.innerText || el.textContent || '').trim();
    t = t.split('\n')[0].replace(/[\s….]+$/g, '').trim();
    if (!t && el instanceof HTMLElement && el.id) {
      const lab = el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      t = (lab?.textContent || '').trim();
    }
    return t.slice(0, 40);
  }

  /** The UI-map anchor for exactly this control (not a big container that happens to hold it). */
  private knownAnchor(el: Element): string | null {
    const id = this.locator.anchorFor(el);
    if (!id) return null;
    const a = this.locator.resolve(id);
    if (!a) return null;
    if (a === el || el.contains(a)) return id;
    const controls = a.querySelectorAll(`${ACTIONABLE},${FIELD}`).length;
    return controls <= 1 ? id : null;
  }

  private onClick(ev: Event): void {
    if (!this.recording || !ev.isTrusted) return;
    const t = ev.target as Element | null;
    if (!t || !t.closest) return;
    if (t.closest(FIELD) && !t.closest('input[type="checkbox"],input[type="radio"]')) return; // typing is captured on change
    const el = t.closest(ACTIONABLE);
    if (!el) return;
    const anchor = this.knownAnchor(el) || this.propose(el);
    this.actions.push({ kind: 'click', anchor, label: this.labelOf(el), modal: this.modalOf(el), at: Date.now(), outcome: [] });
    this.changed();
  }

  private onFieldChange(ev: Event): void {
    if (!this.recording) return;
    const el = ev.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
    if (!el || !el.matches || !el.matches(FIELD)) return;
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) return;
    const model = el.getAttribute('ng-model') || '';
    let value = String(el.value ?? '').replace(/^string:/, '');
    if ((el instanceof HTMLInputElement && el.type === 'password') || SECRET.test(model) || SECRET.test(el.id)) value = '<type this yourself>';
    else if (this.vars.learnerPkg && value.includes(this.vars.learnerPkg)) value = value.split(this.vars.learnerPkg).join('${learnerPkg}');
    const anchor = this.knownAnchor(el) || this.propose(el);
    // Several changes to the same field in a row keep only the last value.
    const last = this.actions[this.actions.length - 1];
    if (last && last.kind === 'fill' && last.anchor === anchor) {
      last.value = value;
      last.at = Date.now();
    } else this.actions.push({ kind: 'fill', anchor, label: this.labelOf(el), value, modal: this.modalOf(el), at: Date.now(), outcome: [] });
    this.changed();
  }

  /** What the IDE did right after an action becomes that action's check. */
  private onIdeEvent(e: IdeEvent): void {
    if (!this.recording) return;
    const last = this.actions[this.actions.length - 1];
    if (!last || e.at - last.at > OUTCOME_MS) return;
    let c: Condition | null = null;
    if (e.type === 'modal:open') c = { modalOpen: e.target };
    else if (e.type === 'modal:close') c = { modalClosed: e.target };
    else if (e.type === 'menu:open') c = { menuOpen: e.target };
    else if (e.type === 'pane:open') c = { paneOpen: e.target.includes(': ') ? e.target.slice(e.target.indexOf(': ') + 2) : e.target };
    if (c && !last.outcome.some((o) => JSON.stringify(o) === JSON.stringify(c))) {
      last.outcome.push(c);
      this.changed();
    }
  }

  // ----- anchors -----

  private uniqueId(base: string): string {
    let id = base;
    for (let i = 2; this.locator.map[id] || this.newAnchors.some((n) => n.id === id); i++) id = `${base}${i}`;
    return id;
  }

  /** Propose (or reuse) a new anchor for a control the UI map does not know. Returns its id. */
  private propose(el: Element): string {
    const existing = this.newAnchors.find((n) => this.resolveNew(n) === el);
    if (existing) return existing.id;
    const tpl = this.modalOf(el);
    const inPane = !tpl && !!el.closest(WORKSPACE);
    const scope: Partial<Strategy> = tpl ? { inModal: tpl } : inPane ? { within: '@activePane' } : {};
    const cands: { s: Strategy; key: string }[] = [];
    const id = el.getAttribute('id');
    if (id && stableId(id)) cands.push({ s: { id, ...scope }, key: id });
    for (const [attr, prop] of [['vn-click', 'vnClick'], ['ng-click', 'ngClick'], ['ng-model', 'ngModel']] as const) {
      const v = el.getAttribute(attr);
      // Name it after the handler or model field: onCancelClicked() -> cancel, arsType.description -> description.
      const key = (v || '').replace(/\(.*$/, '').split('.').pop()!.replace(/^on(?=[A-Z])/, '').replace(/(Clicked|Click|Pressed|Changed)$/, '');
      if (v) cands.push({ s: { [prop]: v, ...scope } as Strategy, key: key || v });
    }
    let note: string | undefined;
    if (el.closest('svg')) note = 'canvas node: use a css + named "$1" anchor (see docs/AUTHORING.md)';
    if (!cands.length) {
      const classes = [...el.classList].filter((c) => !/\d|^ng-|^(active|open|in|focus|hover|selected|disabled)$/.test(c)).slice(0, 3);
      const css = el.tagName.toLowerCase() + classes.map((c) => `.${CSS.escape(c)}`).join('');
      cands.push({ s: { css, ...scope }, key: classes[0] || el.tagName.toLowerCase() });
      note = note || 'structural selector: check it is specific enough';
    }
    const pick = cands.find((c) => this.locator.testStrategy(c.s) === el) || cands[0];
    const verified = this.locator.testStrategy(pick.s) === el;
    const prefix = tpl ? `dialog.${dialogName(tpl)}` : inPane ? 'pane' : 'nav';
    const newId = this.uniqueId(`${prefix}.${camel(pick.key) || 'control'}`);
    const label = this.labelOf(el);
    this.newAnchors.push({ id: newId, anchor: { id: newId, find: [pick.s], ...(label ? { label } : {}) }, verified, note: verified ? note : note || 'does not resolve back to this control yet: adjust the strategy' });
    return newId;
  }

  private resolveNew(n: NewAnchor): Element | null {
    for (const s of n.anchor.find) {
      const el = this.locator.testStrategy(s);
      if (el) return el;
    }
    return null;
  }

  // ----- output -----

  /** Turn the recording into lesson steps: fills in one dialog plus the click that closes it make one step. */
  steps(): Step[] {
    const out: Step[] = [];
    const used = new Set<string>();
    const stepId = (base: string) => {
      let id = base.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'step';
      for (let i = 2; used.has(id); i++) id = `${id.replace(/-\d+$/, '')}-${i}`;
      used.add(id);
      return id;
    };
    const lab = (a: string) => `{{label:${a}}}`;
    let i = 0;
    while (i < this.actions.length) {
      const a = this.actions[i];
      if (a.kind === 'fill') {
        const fills: Recorded[] = [];
        while (i < this.actions.length && this.actions[i].kind === 'fill' && this.actions[i].modal === a.modal) fills.push(this.actions[i++]);
        const closer = i < this.actions.length && this.actions[i].kind === 'click' && this.actions[i].modal === a.modal ? this.actions[i++] : null;
        const demo: UiAction[] = fills.map((f) => ({ type: 'fill', target: f.anchor, value: f.value }));
        if (closer) demo.push({ type: 'click', target: closer.anchor });
        const lines = fills.map((f, n) => `${n + 1}. **${lab(f.anchor)}:** \`${f.value}\``);
        const verify = closer ? (closer.outcome.length ? closer.outcome : [{ clicked: closer.anchor }]) : fills.flatMap((f) => f.outcome);
        out.push({
          id: stepId(`fill-${a.modal ? dialogName(a.modal) : 'fields'}`),
          title: a.modal ? 'Fill in the dialog' : 'Fill in the fields',
          anchor: fills[0].anchor,
          text: `${lines.join('\n')}${closer ? `\n\nThen click **${lab(closer.anchor)}**.` : ''}\n`,
          ...(verify.length ? { verify } : {}),
          demo,
          hints: [],
        });
      } else {
        i++;
        out.push({
          id: stepId(a.anchor.split('.').pop() || 'click'),
          title: `Click ${a.label || a.anchor}`,
          anchor: a.anchor,
          text: `Click **${lab(a.anchor)}**.\n`,
          verify: a.outcome.length ? a.outcome : [{ clicked: a.anchor }],
          demo: [{ type: 'click', target: a.anchor }],
          hints: [],
        });
      }
    }
    return out;
  }

  yaml(): string {
    const parts: string[] = [];
    if (this.newAnchors.length) {
      parts.push('# New anchors: paste under `anchors:` in content/ui-map/ide.yaml (already indented); check the ones marked CHECK.');
      for (const n of this.newAnchors) {
        const { id, ...rest } = n.anchor;
        parts.push(`${n.verified && !n.note ? '' : `  # CHECK ${n.id}: ${n.note}\n`}${toYaml({ [id]: rest }, 2)}`);
      }
      parts.push('');
    }
    parts.push('# Lesson skeleton: save as content/lessons/<track>/<id>.yaml, then write the text and hints.');
    parts.push(
      toYaml(
        {
          id: 'new-lesson',
          title: 'TODO lesson title',
          track: 'track1',
          minutes: 5,
          summary: 'TODO one or two sentences for the lesson card.',
          requires: { developer: true },
          steps: this.steps(),
        },
        0,
      ),
    );
    return parts.join('\n');
  }
}

// ----- a small YAML writer for this one shape (maps, lists, scalars); strings are JSON-quoted, which YAML accepts -----

function scalar(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = String(v);
  return /^[A-Za-z_][\w.-]*$/.test(s) && !/^(true|false|null|yes|no|on|off)$/i.test(s) ? s : JSON.stringify(s);
}

function isFlat(v: unknown): boolean {
  if (Array.isArray(v)) return v.every((x) => x === null || typeof x !== 'object');
  return !!v && typeof v === 'object' && Object.values(v as object).every((x) => x === null || typeof x !== 'object');
}

function flow(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(scalar).join(', ')}]`;
  return `{ ${Object.entries(v as object)
    .filter(([, x]) => x !== undefined)
    .map(([k, x]) => `${k}: ${scalar(x)}`)
    .join(', ')} }`;
}

export function toYaml(v: unknown, indent: number): string {
  const pad = ' '.repeat(indent);
  if (Array.isArray(v)) {
    if (!v.length) return `${pad}[]`;
    return v
      .map((item) => {
        if (item !== null && typeof item === 'object' && !isFlat(item)) {
          const body = toYaml(item, indent + 2);
          return `${pad}- ${body.slice(indent + 2)}`;
        }
        return `${pad}- ${item !== null && typeof item === 'object' ? flow(item) : scalar(item)}`;
      })
      .join('\n');
  }
  if (v !== null && typeof v === 'object') {
    return Object.entries(v as object)
      .filter(([, x]) => x !== undefined)
      .map(([k, x]) => {
        if (typeof x === 'string' && x.includes('\n')) return `${pad}${k}: |\n${x.replace(/\n$/, '').split('\n').map((l) => (l ? `${pad}  ${l}` : '')).join('\n')}`;
        if (x !== null && typeof x === 'object') {
          if (Array.isArray(x) && !x.length) return `${pad}${k}: []`;
          if (isFlat(x)) return `${pad}${k}: ${flow(x)}`;
          return `${pad}${k}:\n${toYaml(x, indent + 2)}`;
        }
        return `${pad}${k}: ${scalar(x)}`;
      })
      .join('\n');
  }
  return pad + scalar(v);
}
