/**
 * Actuator: performs UI actions in the IDE on the learner's behalf. The caller decides whether the
 * current mode allows an action; the actuator only refuses what it cannot do safely.
 */
import type { UiAction } from '../types';
import type { Locator } from './locator';
import { isVisible } from './locator';
import type { Overlay } from './overlay';
import type { IdeFrame } from './frame';

/** Resource kind -> the IDE's ResourceType name, and the project-key prefix seen in the IDE as a fallback. */
const KINDS: Record<string, { type: string; prefix?: string }> = {
  services: { type: 'SERVICE', prefix: 'services' },
  clients: { type: 'CLIENT', prefix: 'client' },
  designmodels: { type: 'DESIGNMODEL', prefix: 'designmodel' },
  collaborationtypes: { type: 'APP', prefix: 'app' },
  types: { type: 'TYPE' },
  sources: { type: 'SOURCE' },
  procedures: { type: 'PROCEDURE' },
  eventgenerators: { type: 'EVENTGENERATOR' },
  llms: { type: 'LLM' },
  semanticindexes: { type: 'SEMANTICINDEX' },
  genaiflows: { type: 'GENAIFLOW' },
  documents: { type: 'DOCUMENT' },
};

const WIZARD = 'NewProjectWizardController.js';

/** Only opened when the open project contains them. */
const NEEDS_PROJECT = new Set(['designmodels', 'clients', 'services', 'collaborationtypes']);

export interface ActionResult {
  ok: boolean;
  action: UiAction;
  error?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fields for the value of a secret or a password (not for the name of one). The coach never types into them. */
const SECRET_VALUE = /\.(secret|password|token)$/i;

/** What the coach uses of a CodeMirror 5 editor. */
interface CodeMirrorLike {
  focus(): void;
  setValue(v: string): void;
  setCursor(line: number, ch: number): void;
  lineCount(): number;
  lastLine(): number;
  getLine(n: number): string;
  replaceRange(text: string, from: { line: number; ch: number }, to?: { line: number; ch: number }): void;
}

/** The CodeMirror editor an anchor points at: the editor element itself, one inside it, or the one it is in. */
function codeMirrorOf(el: Element): CodeMirrorLike | null {
  const host = el.classList.contains('CodeMirror') ? el : el.closest('.CodeMirror') || el.querySelector('.CodeMirror');
  const cm = host ? (host as unknown as { CodeMirror?: CodeMirrorLike }).CodeMirror : null;
  return cm && typeof cm.setValue === 'function' ? cm : null;
}

export class Actuator {
  constructor(private locator: Locator, private overlay: Overlay, private frame: IdeFrame) {}

  /**
   * Open a resource in a pane the way the IDE does (project controller, keyed by resource), which is
   * language-independent and works from any screen.
   */
  private openResource(kind: string, id: string): string | null {
    const k = KINDS[kind];
    const w = this.frame.win as any;
    const M = this.frame.modeloscope();
    const root = this.frame.rootScope();
    const scope = M?.project?.controllerScope;
    if (!k || !w || !root || !scope || typeof scope.newPaneFromKey !== 'function') return 'the IDE has no open project';
    let key: string | null = null;
    try {
      // The IDE's Project class is a top-level class declaration: a global binding, but not a window property.
      const P = new w.Function('return typeof Project === "undefined" ? null : Project')();
      if (P && M.ResourceType && M.ResourceType[k.type] !== undefined) key = P.getKeyForProjectResource(M.ResourceType[k.type], id);
    } catch {
      key = null;
    }
    if (!key && k.prefix) key = `${k.prefix}/${id}`;
    if (!key) return `cannot open ${kind}`;
    // The IDE opens a resource that is not in the open project from what it has cached. For these kinds that is an
    // empty, unsaved canvas with a Save button, which could overwrite the real one.
    if (NEEDS_PROJECT.has(kind) && typeof M.project.getResourceByKey === 'function' && !M.project.getResourceByKey(key)) {
      // A handler that the Design Model made for an inbound event is not listed in the project, but its service is. The
      // service's Implement tab lists the handler.
      const service = id.slice(0, id.lastIndexOf('.'));
      if (kind === 'collaborationtypes' && M.project.getResourceByKey(`services/${service}`)) return this.openResource('services', service);
      return `${id} is not in the open project (${M.project.name || 'none'})`;
    }
    root.$evalAsync(() => scope.newPaneFromKey(key));
    return null;
  }

  /** Wait until an anchor is visible (dialogs animate in). */
  private async waitVisible(anchor: string, ms = 2500): Promise<Element | null> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const el = this.locator.resolve(anchor);
      if (isVisible(el)) return el;
      await sleep(100);
    }
    return null;
  }

  /** Make an anchor reachable: open its parent menu first when needed. */
  private async reveal(anchor: string, wait = 1.5): Promise<Element | null> {
    let el = this.locator.resolve(anchor);
    if (isVisible(el)) return el;
    const parent = this.locator.anchor(anchor)?.parent;
    if (parent && !this.locator.menuOpen(parent)) {
      const p = await this.waitVisible(parent, 800);
      if (p) {
        await this.overlay.ghostTo(p);
        this.press(p);
        await sleep(250);
      }
    }
    const sub = this.locator.submenuOf(anchor);
    if (sub) {
      // Opens by the mouse hovering over it, which a page cannot imitate: show it the way the IDE's own :hover rule does.
      await this.overlay.ghostTo(sub.entry);
      Object.assign(sub.list.style, { display: 'block', position: 'absolute', left: '100%' });
      this.openedSubmenu = sub.list;
      await sleep(350);
    }
    el = await this.waitVisible(anchor, Math.min(30, wait) * 1000);
    return el;
  }

  private openedSubmenu: HTMLElement | null = null;

  private closeSubmenu(): void {
    if (this.openedSubmenu) Object.assign(this.openedSubmenu.style, { display: '', position: '', left: '' });
    this.openedSubmenu = null;
  }

  /** With no project open the IDE keeps its New Project wizard on screen: cancel it when the action is elsewhere. */
  private async leaveWizard(target: string): Promise<void> {
    const a = this.locator.anchor(target);
    if (!this.locator.modalByTemplate(WIZARD) || a?.find.some((s) => s.inModal === WIZARD || s.modal === WIZARD)) return;
    const b = this.locator.resolve('dialog.newProject.cancel');
    if (!b || !isVisible(b)) return;
    this.press(b);
    const end = Date.now() + 3000;
    while (Date.now() < end && this.locator.modalByTemplate(WIZARD)) await sleep(100);
  }

  /** A dialog the IDE opened over this element, as a short text, or null. The learner reads it; the coach never clicks behind it. */
  private dialogInTheWay(el: Element | null): string | null {
    const top = this.locator.openModals().slice(-1)[0];
    if (!top || top.contains(el)) return null;
    const text = ((top as HTMLElement).innerText || '').split('\n').map((t) => t.trim()).filter(Boolean);
    return `the IDE is showing a message: "${text.slice(0, 2).join(': ').slice(0, 140)}"`;
  }

  /** The same after a moment: a dialog that the last click finished may take a few seconds to go when the server is slow. */
  private async stillInTheWay(el: Element | null): Promise<string | null> {
    const end = Date.now() + 5000;
    let over = this.dialogInTheWay(el);
    while (over && Date.now() < end) {
      await sleep(150);
      over = this.dialogInTheWay(el);
    }
    return over;
  }

  /**
   * Saving is asynchronous: a service save takes over two seconds, then rewires the Design Model using whichever event is
   * selected at that moment, then replaces what the pane holds. Going on too early leaves dead connections and
   * duplicate events. So wait until the IDE's own "Saving…" block is gone and the pane has been clean for a moment.
   * Returns false when the pane is still unsaved after 25 seconds, or after two minutes while the IDE says it is saving
   * (a service with collaborations takes up to a minute).
   */
  private async settle(): Promise<boolean> {
    const saving = () => {
      const root = this.frame.rootScope();
      return !!root?.isBlocked || !!root?.blockList?.length;
    };
    const busy = () => saving() || this.locator.visible('pane.save');
    const start = Date.now();
    let calm = 0;
    while (calm < 2000 && Date.now() - start < (saving() ? 120000 : 25000)) {
      await sleep(200);
      calm = busy() ? 0 : calm + 200;
      const top = this.locator.openModals().slice(-1)[0];
      if (top) return !this.locator.visible('pane.save'); // a message or question from the IDE: the caller reports it
    }
    return calm >= 2000;
  }

  async run(action: UiAction): Promise<ActionResult> {
    try {
      switch (action.type) {
        case 'highlight': {
          if (!action.target || !this.locator.anchor(action.target)) return { ok: false, action, error: `unknown anchor ${action.target}` };
          this.overlay.spotlight(action.target, action.note);
          return { ok: true, action };
        }
        case 'callout': {
          this.overlay.toast(action.text || action.note || '');
          return { ok: true, action };
        }
        case 'click': {
          if (!action.target) return { ok: false, action, error: 'click needs a target' };
          await this.leaveWizard(action.target);
          const el = await this.reveal(action.target, action.wait);
          if (!el) return action.optional ? { ok: true, action } : { ok: false, action, error: `${this.locator.label(action.target)} is not on screen` };
          const over = await this.stillInTheWay(el);
          if (over) return { ok: false, action, error: over };
          // Destructive confirmations ("Discard Changes", "Leave without saving") are styled btn-danger in the IDE.
          // The learner makes those decisions; the coach never clicks them, whatever the IDE's language.
          if (el.closest('.btn-danger, .btn-dangerRight')) {
            this.overlay.spotlight(action.target, action.note);
            return { ok: false, action, error: 'that button discards or deletes something, so you decide' };
          }
          this.overlay.spotlight(action.target, action.note);
          await this.overlay.ghostTo(el);
          this.press(el);
          if (action.target !== 'pane.save') await sleep(450);
          else if (!(await this.settle())) {
            const top = this.locator.openModals().slice(-1)[0];
            return { ok: false, action, error: (top && this.dialogInTheWay(el)) || 'the IDE did not finish saving' };
          }
          return { ok: true, action };
        }
        case 'fill': {
          if (!action.target) return { ok: false, action, error: 'fill needs a target' };
          const el = await this.reveal(action.target, action.wait);
          if (!el) return action.optional ? { ok: true, action } : { ok: false, action, error: `${this.locator.label(action.target)} is not on screen` };
          if (SECRET_VALUE.test(el.getAttribute('ng-model') || '') || (el as HTMLInputElement).type === 'password') return { ok: false, action, error: 'keys and passwords are yours to fill in' };
          const over = await this.stillInTheWay(el);
          if (over) return { ok: false, action, error: over };
          await this.overlay.ghostTo(el);
          const cm = codeMirrorOf(el);
          if (cm) await this.typeInEditor(cm, action.value ?? '');
          else await this.typeValue(el, action.value ?? '');
          await sleep(150);
          return { ok: true, action };
        }
        case 'openResource': {
          if (!action.resource || !action.id) return { ok: false, action, error: 'openResource needs resource and id' };
          if (await this.stillInTheWay(null)) return { ok: false, action, error: 'a dialog is open in the IDE: finish or close it first' };
          const err = this.openResource(action.resource, action.id);
          await sleep(1200);
          return err ? { ok: false, action, error: err } : { ok: true, action };
        }
        default:
          return { ok: false, action, error: `${action.type} is not available yet` };
      }
    } finally {
      this.closeSubmenu();
      this.overlay.hideCursor();
    }
  }

  /**
   * Click like a person. HTML elements get element.click(); SVG canvas nodes (Design Model, event
   * handlers) have no click() and select on mousedown/mouseup, so they get the full mouse sequence.
   */
  private press(el: Element): void {
    const w = el.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    if (!w) return;
    // Items of a right-click menu (jQuery contextMenu, also behind some "+" buttons) ignore click events: the library
    // runs an item on its own mouseup handler, which a jQuery-triggered mouseup reaches.
    const item = el.closest('.context-menu-list > li');
    const jq = (w as any).jQuery;
    if (item && jq) {
      jq(item).trigger('mouseup');
      return;
    }
    if (el instanceof w.HTMLElement) {
      el.click();
      return;
    }
    const r = el.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, view: w, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    for (const t of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new w.MouseEvent(t, init));
  }

  /**
   * Type into a text field one character at a time (about a second for a long value), so a demonstration reads like
   * someone typing. Lists, check boxes, very long values and reduced-motion settings get the value at once.
   */
  private async typeValue(el: Element, value: string): Promise<void> {
    const w = el.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    if (!w) return;
    const textField = (el instanceof w.HTMLInputElement && !['checkbox', 'radio', 'file', 'range', 'color'].includes(el.type)) || el instanceof w.HTMLTextAreaElement;
    if (!textField || value.length > 200 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.setValue(el, value);
      return;
    }
    const field = el as HTMLInputElement | HTMLTextAreaElement;
    const proto = el instanceof w.HTMLInputElement ? w.HTMLInputElement.prototype : w.HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    const set = (v: string) => (setter ? setter.call(field, v) : (field.value = v));
    const delay = Math.max(18, Math.min(45, Math.round(900 / Math.max(1, value.length))));
    field.focus();
    set('');
    field.dispatchEvent(new w.Event('input', { bubbles: true }));
    for (let i = 1; i <= value.length; i++) {
      set(value.slice(0, i));
      field.dispatchEvent(new w.Event('input', { bubbles: true }));
      await sleep(delay);
    }
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    field.dispatchEvent(new w.Event('blur', { bubbles: true }));
  }

  /**
   * Type into a CodeMirror editor (the Edit Markdown dialog, the JSON editor) through its own API: the dialog listens to
   * the editor's changes, not to the hidden textarea behind it.
   */
  private async typeInEditor(cm: CodeMirrorLike, value: string): Promise<void> {
    cm.focus();
    if (value.length > 200 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) cm.setValue(value);
    else {
      const delay = Math.max(18, Math.min(45, Math.round(900 / Math.max(1, value.length))));
      for (let i = 0; i <= value.length; i++) {
        cm.setValue(value.slice(0, i));
        cm.setCursor(cm.lineCount(), 0);
        await sleep(delay);
      }
    }
    // The IDE starts listening to a new editor a moment after showing it: text set before then never reached its copy,
    // and Save stored the procedure template (Add Public Procedure, 1.45, a whole procedure set at once). So after a
    // pause, change the text once more and back: the IDE then takes in all of it.
    await sleep(800);
    const end = { line: cm.lastLine(), ch: cm.getLine(cm.lastLine()).length };
    cm.replaceRange(' ', end);
    cm.replaceRange('', end, { line: end.line, ch: end.ch + 1 });
    await sleep(400);
  }

  /** Set a field the way a person would, so AngularJS sees the change. */
  private setValue(el: Element, value: string): void {
    const w = el.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    if (!w) return;
    if (el instanceof w.HTMLSelectElement) {
      const opt = [...el.options].find((o) => o.value === value || o.value === `string:${value}` || o.textContent?.trim() === value);
      if (opt) el.value = opt.value;
      el.dispatchEvent(new w.Event('change', { bubbles: true }));
      return;
    }
    if (el instanceof w.HTMLInputElement || el instanceof w.HTMLTextAreaElement) {
      el.focus();
      const proto = el instanceof w.HTMLInputElement ? w.HTMLInputElement.prototype : w.HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      el.dispatchEvent(new w.Event('input', { bubbles: true }));
      el.dispatchEvent(new w.Event('change', { bubbles: true }));
      el.dispatchEvent(new w.Event('blur', { bubbles: true }));
    }
  }
}
