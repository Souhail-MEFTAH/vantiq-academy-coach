/**
 * Actuator: performs UI actions in the IDE on the learner's behalf. The caller decides whether the
 * current mode allows an action; the actuator only refuses what it cannot do safely.
 */
import type { UiAction } from '../types';
import type { Locator } from './locator';
import { isVisible } from './locator';
import type { Overlay } from './overlay';
import type { IdeFrame } from './frame';
import { tr } from '../i18n';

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
  rules: { type: 'RULE', prefix: 'rule' },
  tests: { type: 'TEST' },
  testsuites: { type: 'TESTSUITE' },
  systemmodels: { type: 'SYSTEMMODEL' },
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

/** Fields for the value of a secret, a password or a token (not for the name of one). The coach never types into them. */
const SECRET_VALUE = /(\.(secret|password|token)|accessToken|apiKey)$/i;

/** The IDE's messages for buttons that throw unsaved work away. Most are not styled btn-danger ("Leave without saving" is
 * btn-info, "Leave Without Saving" btn-primary, both `.bootbox-accept`), so the coach recognizes them by their label, read
 * from the IDE's own message table (`LOCALE_MSG_HASH` in localized.js), which is in whatever language the IDE runs in. */
/** How long Do it waits for the learner to answer the IDE's question about unsaved changes. */
const ASK_WAIT = 300000;

const LOSES_WORK = ['csr.nosave', 'clp.nosave', 'clprj.leaveLeave', 'clprj.logoutLeave', 'csr.closeallwo', 'text.discardBtn', 'btn.DiscardChanges', 'btn.discard.and.switch', 'text.discardOption'];

/** The entry of a list for a value: by AngularJS value ("string:x"), by the text shown, or by the name in front of a
 * description in brackets ("PumpArrayStream (Service Event for ...)", "my.app.Gpt (openai/...)"). */
function choiceOf(el: HTMLSelectElement, value: string): HTMLOptionElement | undefined {
  const opts = [...el.options];
  // "#2": the second entry of the list, for lists whose words are the IDE's own and change with its language.
  const nth = /^#(\d+)$/.exec(value);
  if (nth) return opts[Number(nth[1]) - 1];
  const text = (o: HTMLOptionElement) => o.textContent?.trim() || '';
  // A name the IDE shows with a prefix (a catalog as "dev_vantiq_com_<name>"): the one choice that ends with it.
  const ending = value ? opts.filter((o) => text(o).endsWith(`_${value}`)) : [];
  return (
    opts.find((o) => o.value === value || o.value === `string:${value}` || text(o) === value) ||
    opts.find((o) => text(o).startsWith(`${value} (`)) ||
    (ending.length === 1 ? ending[0] : undefined)
  );
}

/** A code editor of the IDE, as the coach types into it: CodeMirror 5 (procedures, dialogs) or Monaco (client code). */
interface CodeEditor {
  focus(): void;
  setValue(v: string): void;
  /** The text the coach would replace: the whole text, or for client code the function's body. */
  body(): string;
}

/** The code editor an anchor points at: the editor element itself, one inside it, or the one it is in. */
function editorOf(el: Element): CodeEditor | null {
  const host = el.classList.contains('CodeMirror') ? el : el.closest('.CodeMirror') || el.querySelector('.CodeMirror');
  const cm = host ? (host as unknown as { CodeMirror?: any }).CodeMirror : null;
  if (cm && typeof cm.setValue === 'function') {
    return {
      focus: () => cm.focus(),
      setValue: (v) => {
        cm.setValue(v);
        cm.setCursor(cm.lineCount(), 0);
      },
      body: () => cm.getValue(),
    };
  }
  // Monaco: the IDE's frame has the global, and every editor knows its element.
  const monaco = (el.ownerDocument.defaultView as any)?.monaco;
  const editors: any[] = monaco?.editor?.getEditors?.() || [];
  const ed = editors.find((e) => {
    const node: Element | null = e.getDomNode?.();
    return node && (node === el || node.contains(el) || el.contains(node));
  });
  return ed ? { focus: () => ed.focus(), setValue: (v) => ed.setValue(inFunctionBody(ed.getValue(), v)), body: () => functionBody(ed.getValue()) } : null;
}

/** The body of the function the Client Builder shows around an event's code (the whole text when there is none). */
function functionBody(current: string): string {
  const fn = current.search(/^function\b/m);
  const open = fn >= 0 ? current.indexOf('{', fn) : -1;
  const close = current.lastIndexOf('}');
  return open >= 0 && close > open ? current.slice(open + 1, close).replace(/^\n/, '').replace(/\n$/, '') : current;
}

/**
 * The Client Builder shows an event's code inside the function the IDE generates ("function Client_onEnd(client) {"
 * … "}", read-only), and on Save takes the body back out of that text: the coach replaces only the body.
 */
function inFunctionBody(current: string, body: string): string {
  const fn = current.search(/^function\b/m);
  const open = fn >= 0 ? current.indexOf('{', fn) : -1;
  const close = current.lastIndexOf('}');
  return open >= 0 && close > open ? `${current.slice(0, open + 1)}\n${body}\n${current.slice(close)}` : body;
}

export class Actuator {
  constructor(private locator: Locator, private overlay: Overlay, private frame: IdeFrame) {}

  /** Whether the IDE has no unsaved work but view changes (set by main.ts from the sensor). */
  nothingUnsaved: () => boolean = () => false;

  /** Set by openResource when a handler opens through its service: the handler to select there. */
  private handlerInService: string | null = null;

  /** The control is one of the IDE's buttons that leave or close without saving (see LOSES_WORK). */
  private losesWork(el: Element): boolean {
    const msgs = (this.frame.win as any)?.LOCALE_MSG_HASH;
    const button = el.closest('button, a, .btn') || el;
    const text = (button.textContent || '').trim().toLowerCase();
    if (!text || !msgs) return false;
    return LOSES_WORK.some((k) => typeof msgs[k] === 'string' && msgs[k].trim().toLowerCase() === text);
  }

  /**
   * A handler the Design Model made is shown inside its service: Implement tab, its group of event handlers unfolded,
   * the handler selected. Each click happens only when what it leads to is not on screen yet.
   */
  private async showHandler(id: string): Promise<string | null> {
    // Already on screen (a step after the first one): selecting it again could reload it without the unsaved tasks.
    if (this.handlerOnScreen(id)) return null;
    const name = id.slice(id.lastIndexOf('.') + 1);
    const shown = () => {
      const el = this.locator.resolve(`svc.impl.handler:${name}`);
      return el && isVisible(el) ? el : null;
    };
    const tab = this.locator.resolve('svc.tab.implement');
    if (tab && isVisible(tab) && !tab.closest('.active')) {
      this.press(tab);
      await sleep(1500);
    }
    for (const group of ['svc.impl.publicEH', 'svc.impl.privateEH']) {
      if (shown()) break;
      const g = this.locator.resolve(group);
      if (!g || !isVisible(g)) continue;
      this.press(g.querySelector('[vn-click]') || g);
      await sleep(1000);
    }
    const entry = shown();
    if (!entry) return tr('the handler of {name} is not listed on its service\'s Implement tab', { name });
    this.press(entry);
    await sleep(2500);
    return null;
  }

  /** The event handler `id` is the one on the canvas of the active pane (unsaved edits included). */
  private handlerOnScreen(id: string): boolean {
    const pane = this.locator.activePane();
    const ng = (this.frame.win as any)?.angular;
    if (!pane || !ng) return false;
    for (const el of [...pane.querySelectorAll('svg')].filter((e) => isVisible(e))) {
      for (let s: any = ng.element(el).scope(); s; s = s.$parent) {
        if (!Object.prototype.hasOwnProperty.call(s, 'arsCollaborationType')) continue;
        if (s.arsCollaborationType?.name === id) return true;
        break;
      }
    }
    return false;
  }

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
    if (!k || !w || !root || !scope || typeof scope.newPaneFromKey !== 'function') return tr('the IDE has no open project');
    let key: string | null = null;
    try {
      // The IDE's Project class is a top-level class declaration: a global binding, but not a window property.
      const P = new w.Function('return typeof Project === "undefined" ? null : Project')();
      if (P && M.ResourceType && M.ResourceType[k.type] !== undefined) key = P.getKeyForProjectResource(M.ResourceType[k.type], id);
    } catch {
      key = null;
    }
    if (!key && k.prefix) key = `${k.prefix}/${id}`;
    if (!key) return tr('cannot open {kind}', { kind });
    // The IDE opens a resource that is not in the open project from what it has cached. For these kinds that is an
    // empty, unsaved canvas with a Save button, which could overwrite the real one.
    if (NEEDS_PROJECT.has(kind) && typeof M.project.getResourceByKey === 'function' && !M.project.getResourceByKey(key)) {
      // A handler that the Design Model made for an inbound event is not listed in the project, but its service is. The
      // service's Implement tab lists the handler.
      const service = id.slice(0, id.lastIndexOf('.'));
      if (kind === 'collaborationtypes' && M.project.getResourceByKey(`services/${service}`)) {
        this.handlerInService = id;
        return this.openResource('services', service);
      }
      return tr('{id} is not in the open project ({name})', { id, name: M.project.name || 'none' });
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
    return tr('the IDE is showing a message: "{text}"', { text: text.slice(0, 2).join(': ').slice(0, 140) });
  }

  /** The title of an open IDE question with a button that loses unsaved work ("Leave Project"), or null. */
  private unsavedQuestion(): string | null {
    for (const m of this.locator.openModals()) {
      if (this.leaveButton(m)) return (m.querySelector('.modal-title')?.textContent || '').trim() || tr('unsaved changes');
    }
    return null;
  }

  /** The button of an IDE question that goes on without saving ("Leave without saving"), if it has one. */
  private leaveButton(modal: Element): HTMLElement | null {
    return ([...modal.querySelectorAll('button, .btn')].find((b) => isVisible(b) && this.losesWork(b)) as HTMLElement) || null;
  }

  /** The same after a moment: a dialog that the last click finished may take a few seconds to go when the server is slow
   * (the OK of a code block compiles the code on the server first). */
  private async stillInTheWay(el: Element | null): Promise<string | null> {
    const end = Date.now() + 12000;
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
    // A service whose save makes collaboration procedures keeps its Save button for about 45 s without blocking the IDE.
    while (calm < 2000 && Date.now() - start < (saving() ? 120000 : 75000)) {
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
          // With a target, the text stands next to the control the learner goes on with (a hand-over); without, a toast.
          const el = action.target && this.locator.anchor(action.target) ? this.locator.resolve(action.target) : null;
          if (el && isVisible(el)) {
            // A long form may have scrolled it out of its pane (the Node pane, after the fields below it were filled).
            el.scrollIntoView({ block: 'center', inline: 'nearest' });
            await sleep(300);
            this.overlay.spotlight(action.target!, action.text || action.note);
          } else this.overlay.toast(action.text || action.note || '');
          return { ok: true, action };
        }
        case 'click': {
          if (!action.target) return { ok: false, action, error: 'click needs a target' };
          // The IDE runs one client at a time and only says so in a message: stop one left running in another pane first.
          if (action.target === 'pane.run' && this.stopOtherClients()) await sleep(1500);
          if (this.locator.anchor(action.target)?.rowAction) {
            // The IDE keeps some actions of a list row (Add Procedure of an unbound procedure) in hidden cells of the row
            // and builds the row's right-click menu from them. A page cannot open that menu, so click the action itself.
            const rowOf = () => {
              const a = this.locator.resolve(action.target!);
              const row = a?.closest('tr');
              return a && row && isVisible(row) ? { a, row } : null;
            };
            let hit = rowOf();
            for (const end = Date.now() + Math.min(30, action.wait ?? 1.5) * 1000; !hit && Date.now() < end; hit = rowOf()) await sleep(250);
            if (!hit) return action.optional ? { ok: true, action } : { ok: false, action, error: `${this.locator.label(action.target)} is not on screen` };
            const over = await this.stillInTheWay(hit.row);
            if (over) return { ok: false, action, error: over };
            await this.overlay.ghostTo(hit.row);
            (hit.a as HTMLElement).click();
            await sleep(450);
            return { ok: true, action };
          }
          await this.leaveWizard(action.target);
          const el = await this.reveal(action.target, action.wait);
          if (!el) return action.optional ? { ok: true, action } : { ok: false, action, error: `${this.locator.label(action.target)} is not on screen` };
          const over = await this.stillInTheWay(el);
          if (over) return { ok: false, action, error: over };
          // A greyed-out button ignores clicks (Targeted Capture while a capture records): wait a little, then say so.
          const greyed = () => el.hasAttribute('disabled') || (el as HTMLButtonElement).disabled === true;
          for (let t = Date.now(); greyed() && Date.now() - t < Math.max(1.5, action.wait ?? 0) * 1000; ) await sleep(250);
          if (greyed()) return action.optional ? { ok: true, action } : { ok: false, action, error: `${this.locator.label(action.target)} is greyed out` };
          // Destructive confirmations (red buttons, and the IDE's "Leave without saving" and "Discard Changes" whatever
          // their style). The learner makes those decisions; the coach never clicks them, whatever the IDE's language.
          if ((el.closest('.btn-danger, .btn-dangerRight') || this.losesWork(el)) && !this.locator.anchor(action.target)?.safe) {
            this.overlay.spotlight(action.target, action.note);
            return { ok: false, action, error: 'that button discards or deletes something, so you decide' };
          }
          this.overlay.spotlight(action.target, action.note);
          await this.overlay.ghostTo(el);
          if (action.right) this.rightClick(el);
          else if (action.double) this.doublePress(el);
          else if (action.dx || action.dy) this.pressAt(el, action.dx ?? 0, action.dy ?? 0);
          else this.press(el, !!action.shift);
          if (action.target !== 'pane.save') {
            await sleep(450);
            // Leaving a project or a namespace makes the IDE ask about unsaved changes (it counts fitting a Design Model
            // to the window as one). The answer is the learner's: say so and wait for it. Once they have answered, the IDE
            // goes on (with the wizard, the other namespace) and so does the demo; if they stay, the next action finds
            // nothing and says so.
            const q = this.unsavedQuestion();
            // Unless nothing but the view changed (the IDE fits a Design Model to the window when it reopens it after a
            // reload): then there is nothing to lose, and Do it answers itself (the user's decision, 2026-12-07).
            if (q && this.nothingUnsaved()) {
              const m = this.locator.openModals().find((x) => this.leaveButton(x));
              const leave = m && this.leaveButton(m);
              if (leave) {
                leave.click();
                this.overlay.toast(tr('The IDE asked about unsaved changes (“{q}”), but only the view of a Design Model had changed (it was fitted to the window), so I went on without saving it.', { q }), 7000);
                await sleep(1200);
              }
            }
            if (this.unsavedQuestion()) {
              this.overlay.toast(tr('The IDE asks what to do with your unsaved changes (“{q}”). That is your choice; I go on once you have answered.', { q }), ASK_WAIT);
              const end = Date.now() + ASK_WAIT;
              while (this.unsavedQuestion() && Date.now() < end) await sleep(400);
              if (this.unsavedQuestion()) return { ok: false, action, error: `the IDE still asks what to do with unsaved changes (“${q}”). Answer it, then press Do it again` };
              this.overlay.toast(tr('Thanks. Going on.'), 2500);
              await sleep(1200);
            }
          } else if (!(await this.settle())) {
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
          // A list without that choice would keep what it shows and the step would go on with it: say so instead.
          const w = el.ownerDocument.defaultView as (Window & typeof globalThis) | null;
          if (w && el instanceof w.HTMLSelectElement && !choiceOf(el, action.value ?? ''))
            return { ok: false, action, error: `${this.locator.label(action.target)} has no choice “${action.value}”` };
          const editor = editorOf(el);
          if (editor && action.append) {
            // Add to the code that is there (a lab that builds one event's code step by step), unless it is there already.
            const cur = editor.body().replace(/\s+$/, '');
            const add = (action.value ?? '').replace(/\s+$/, '');
            const norm = (t: string) => t.replace(/\s+/g, ' ');
            if (!norm(cur).includes(norm(add))) await this.typeInEditor(editor, cur.trim() ? `${cur}\n\n${add}\n` : `${add}\n`);
          } else if (editor) await this.typeInEditor(editor, action.value ?? '');
          else await this.typeValue(el, action.value ?? '');
          await sleep(150);
          return { ok: true, action };
        }
        case 'pause': {
          // Some steps need time to pass in the IDE (a capture collecting events): say so, then wait.
          const s = Math.max(1, Math.min(120, action.seconds ?? 5));
          this.overlay.toast(action.text || tr('Waiting {s} seconds…', { s }), s * 1000);
          await sleep(s * 1000);
          return { ok: true, action };
        }
        case 'upload': {
          // A file the learner would drop or pick (the step's data file): the IDE's drop zones read only real drags,
          // but the file chooser behind them takes a file set by script, followed by its change event.
          if (!action.target || action.value === undefined) return { ok: false, action, error: 'upload needs a target and the file' };
          const input = (await this.reveal(action.target, action.wait)) || this.locator.resolve(action.target);
          const w = input?.ownerDocument.defaultView as (Window & typeof globalThis) | null;
          if (!input || !w || !(input instanceof w.HTMLInputElement) || input.type !== 'file') return { ok: false, action, error: `${this.locator.label(action.target)} is not on screen` };
          const zone = input.parentElement && isVisible(input.parentElement) ? input.parentElement : null;
          if (zone) await this.overlay.ghostTo(zone);
          const dt = new w.DataTransfer();
          const name = action.name || 'data.json';
          // A zip (the localization import takes one): the value lists its files as JSON, zipped with the IDE's own JSZip.
          const JSZip = (w as unknown as { JSZip?: any }).JSZip;
          if (/\.zip$/i.test(name) && JSZip) {
            const zip = new JSZip();
            for (const [file, text] of Object.entries(JSON.parse(action.value) as Record<string, string>)) zip.file(file, text);
            dt.items.add(new w.File([await zip.generateAsync({ type: 'blob' })], name, { type: 'application/zip' }));
          } else dt.items.add(new w.File([action.value], name, { type: /\.csv$/i.test(name) ? 'text/csv' : 'application/json' }));
          input.files = dt.files;
          input.dispatchEvent(new w.Event('change', { bubbles: true }));
          await sleep(1200);
          return { ok: true, action };
        }
        case 'drag': {
          if (!action.target || !action.to) return { ok: false, action, error: 'drag needs a target and a destination (to)' };
          // A palette entry in a folded group is still where the IDE's drag starts from: it need not be on screen.
          const src = (await this.reveal(action.target, action.wait)) || this.locator.resolve(action.target);
          if (!src) return { ok: false, action, error: `${this.locator.label(action.target)} is not on screen` };
          const dst = await this.reveal(action.to, action.wait);
          if (!dst) return { ok: false, action, error: `${this.locator.label(action.to)} is not on screen` };
          const over = await this.stillInTheWay(dst);
          if (over) return { ok: false, action, error: over };
          this.overlay.spotlight(action.to, action.note);
          if (isVisible(src)) await this.overlay.ghostTo(src);
          await this.dragTo(src, dst, action.dx ?? 0, action.dy ?? 0);
          await sleep(600);
          return { ok: true, action };
        }
        case 'openResource': {
          if (!action.resource || !action.id) return { ok: false, action, error: 'openResource needs resource and id' };
          if (await this.stillInTheWay(null)) return { ok: false, action, error: 'a dialog is open in the IDE: finish or close it first' };
          // The handler is on the canvas already, maybe with unsaved tasks: leave it as it is.
          if (action.resource === 'collaborationtypes' && this.handlerOnScreen(action.id)) return { ok: true, action };
          this.handlerInService = null;
          const err = this.openResource(action.resource, action.id);
          await sleep(1200);
          if (err) return { ok: false, action, error: err };
          let why = this.handlerInService ? await this.showHandler(this.handlerInService) : null;
          // Since 1.45 a handler opens inside its service's pane. When that pane already showed another handler, the IDE
          // only brings the pane forward and keeps the other one on the canvas: select this one there.
          if (!why && !this.handlerInService && action.resource === 'collaborationtypes' && !this.handlerOnScreen(action.id)) why = await this.showHandler(action.id);
          return why ? { ok: false, action, error: why } : { ok: true, action };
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
  private press(el: Element, shift = false): void {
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
    // A pane's Back and Forward arrows answer to the mouse (mousedown/mouseup), not to a bare click.
    if (el instanceof w.HTMLElement && el.matches('#paneBtnBackOn, #paneBtnForwardOn')) {
      const r = el.getBoundingClientRect();
      const init = { bubbles: true, cancelable: true, view: w, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
      for (const t of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new w.MouseEvent(t, init));
      return;
    }
    if (el instanceof w.HTMLElement && !el.classList.contains('geObject')) {
      el.click();
      return;
    }
    // SVG canvas nodes, and the widgets on a Client Builder page (geObject: selected by its own mouse handlers, on
    // whatever the widget shows at that point), get the whole mouse sequence.
    if (el instanceof w.HTMLElement) {
      const b = el.getBoundingClientRect();
      const x = b.left + b.width / 2;
      const y = b.top + Math.min(10, b.height / 2);
      const at = (el.ownerDocument.elementFromPoint(x, y) as Element | null) || el;
      const target = el.contains(at) ? at : el;
      const init = { bubbles: true, cancelable: true, view: w, clientX: x, clientY: y, button: 0 };
      for (const t of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new w.MouseEvent(t, init));
      return;
    }
    const r = el.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, view: w, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, shiftKey: shift };
    for (const t of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new w.MouseEvent(t, init));
  }

  /**
   * A double click (renaming a note on the System Modeler canvas): two mouse sequences and a dblclick, on whatever the
   * element shows at its center (on an SVG group, its shape or label).
   */
  private doublePress(el: Element): void {
    const w = el.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    if (!w) return;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const at = el.ownerDocument.elementFromPoint(x, y);
    const target = at && el.contains(at) ? at : el.tagName.toLowerCase() === 'g' ? el.querySelector('rect, path, text, .nodeLabel') || el : el;
    for (const detail of [1, 2]) for (const t of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new w.MouseEvent(t, { bubbles: true, cancelable: true, view: w, clientX: x, clientY: y, button: 0, detail }));
    target.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true, cancelable: true, view: w, clientX: x, clientY: y, button: 0, detail: 2 }));
  }

  /** Click at a point away from the element's center (a place on a running client's floor plan): the whole mouse sequence there. */
  private pressAt(el: Element, dx: number, dy: number): void {
    const w = el.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    if (!w) return;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2 + dx;
    const y = r.top + r.height / 2 + dy;
    const at = el.ownerDocument.elementFromPoint(x, y);
    const target = at && el.contains(at) ? at : el;
    const init = { bubbles: true, cancelable: true, view: w, clientX: x, clientY: y, button: 0 };
    for (const t of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new w.MouseEvent(t, init));
  }

  /** Stop a client that is running in another pane (its Stop button shows, even while the pane is parked behind a tab). */
  private stopOtherClients(): boolean {
    const run = this.locator.resolve('pane.run');
    const mine = run?.closest('[id^="DashboardPane"]');
    const doc = this.frame.doc;
    let stopped = false;
    for (const stop of doc ? doc.querySelectorAll<HTMLElement>('[id="paneBtnStop"]') : []) {
      const pane = stop.closest('[id^="DashboardPane"]');
      if (!pane || pane === mine || !pane.querySelector('#paletteList') || stop.getBoundingClientRect().width === 0) continue;
      stop.click();
      stopped = true;
    }
    return stopped;
  }

  /**
   * Open the right-click menu of a control: a canvas task or node, a tree entry. The IDE's menus (jQuery contextMenu)
   * open on the contextmenu event at the pointer's position.
   */
  private rightClick(el: Element): void {
    const w = el.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    if (!w) return;
    const r = el.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, view: w, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 2, buttons: 2 };
    // On a canvas node the menu is bound to its shapes and label, not to the group around them.
    const target = el.tagName.toLowerCase() === 'g' ? el.querySelector('rect, path, .nodeLabel') || el : el;
    target.dispatchEvent(new w.MouseEvent('contextmenu', init));
  }

  /**
   * Drag with the mouse from one element to another (the Client Builder's palette, which is a d3 drag: it starts on a
   * mousedown on the entry and follows mousemove and mouseup events on the frame's window).
   */
  private async dragTo(src: Element, dst: Element, dx: number, dy: number): Promise<void> {
    const d = src.ownerDocument;
    const w = d.defaultView as (Window & typeof globalThis) | null;
    if (!w) return;
    // Entries of a tree (fancytree with HTML5 drag and drop: an assembly's Visible Resources) move with drag events.
    const srcNode = src.closest('.fancytree-node');
    if (srcNode) {
      const dstNode = dst.closest('.fancytree-node') || dst;
      const dt = new w.DataTransfer();
      const at = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      };
      const fire = (el: Element, type: string) => el.dispatchEvent(new w.DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt, ...at(el) }));
      await this.overlay.ghostTo(srcNode);
      fire(srcNode, 'dragstart');
      await sleep(100);
      fire(dstNode, 'dragenter');
      fire(dstNode, 'dragover');
      await this.overlay.ghostTo(dstNode);
      fire(dstNode, 'dragover');
      fire(dstNode, 'drop');
      fire(srcNode, 'dragend');
      return;
    }
    const s = src.getBoundingClientRect();
    const t = dst.getBoundingClientRect();
    const sx = s.left + s.width / 2, sy = s.top + s.height / 2;
    const tx = t.left + t.width / 2 + dx, ty = t.top + t.height / 2 + dy;
    const fire = (type: string, x: number, y: number, target: EventTarget, buttons: number) =>
      target.dispatchEvent(new w.MouseEvent(type, { bubbles: true, cancelable: true, view: w, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons }));
    fire('mousedown', sx, sy, src, 1);
    const pointer = this.overlay.ghostDragTo(tx, ty);
    const steps = 14;
    // Some canvases react to the pointer entering their nodes (the System Modeler's link handles use jQuery mouseenter,
    // which is built on mouseover): tell each element the pointer arrives on and leaves, as a real mouse would.
    let over: Element | null = src;
    const cross = (to: Element | null, x: number, y: number) => {
      if (to === over) return;
      const init = { bubbles: true, cancelable: true, view: w, clientX: x, clientY: y, button: 0, buttons: 1 };
      if (over) {
        over.dispatchEvent(new w.MouseEvent('mouseout', { ...init, relatedTarget: to }));
        over.dispatchEvent(new w.MouseEvent('mouseleave', { ...init, bubbles: false, relatedTarget: to }));
      }
      if (to) {
        to.dispatchEvent(new w.MouseEvent('mouseover', { ...init, relatedTarget: over }));
        to.dispatchEvent(new w.MouseEvent('mouseenter', { ...init, bubbles: false, relatedTarget: over }));
      }
      over = to;
    };
    for (let i = 1; i <= steps; i++) {
      const x = sx + ((tx - sx) * i) / steps, y = sy + ((ty - sy) * i) / steps;
      const under = d.elementFromPoint(x, y);
      cross(under, x, y);
      fire('mousemove', x, y, under || d, 1);
      fire('mousemove', x, y, w, 1);
      await sleep(40);
    }
    fire('mouseup', tx, ty, d.elementFromPoint(tx, ty) || d, 0);
    fire('mouseup', tx, ty, w, 0);
    await pointer;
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
    // Some IDE fields notice a change only on a key-up (the New Namespace name marks the pane changed that way).
    field.dispatchEvent(new w.KeyboardEvent('keyup', { bubbles: true, key: value.slice(-1) || 'Unidentified' }));
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    field.dispatchEvent(new w.Event('blur', { bubbles: true }));
  }

  /**
   * Type into a code editor (CodeMirror: the Edit Markdown dialog, the JSON editor, procedures; Monaco: client code)
   * through its own API: the IDE listens to the editor's changes, not to the hidden textarea behind it.
   */
  private async typeInEditor(ed: CodeEditor, value: string): Promise<void> {
    ed.focus();
    if (value.length > 200 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) ed.setValue(value);
    else {
      const delay = Math.max(18, Math.min(45, Math.round(900 / Math.max(1, value.length))));
      for (let i = 0; i <= value.length; i++) {
        ed.setValue(value.slice(0, i));
        await sleep(delay);
      }
    }
    // The IDE starts listening to a new editor a moment after showing it: text set before then never reached its copy,
    // and Save stored the procedure template (Add Public Procedure, 1.45, a whole procedure set at once). So after a
    // pause, change the text once more and back: the IDE then takes in all of it.
    await sleep(800);
    ed.setValue(`${value} `);
    ed.setValue(value);
    await sleep(400);
  }

  /** Set a field the way a person would, so AngularJS sees the change. */
  private setValue(el: Element, value: string): void {
    const w = el.ownerDocument.defaultView as (Window & typeof globalThis) | null;
    if (!w) return;
    if (el instanceof w.HTMLSelectElement) {
      const opt = choiceOf(el, value);
      if (opt) el.value = opt.value;
      el.dispatchEvent(new w.Event('change', { bubbles: true }));
      return;
    }
    if (el instanceof w.HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      // A tick box: "true" ticks it, "false" clears it, and a click (what AngularJS listens to) only when it must change.
      const want = !/^(false|off|no|0)$/i.test(value.trim());
      if (el.checked !== want) el.click();
      return;
    }
    if (el instanceof w.HTMLInputElement || el instanceof w.HTMLTextAreaElement) {
      el.focus();
      const proto = el instanceof w.HTMLInputElement ? w.HTMLInputElement.prototype : w.HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      el.dispatchEvent(new w.Event('input', { bubbles: true }));
      el.dispatchEvent(new w.KeyboardEvent('keyup', { bubbles: true, key: value.slice(-1) || 'Unidentified' }));
      el.dispatchEvent(new w.Event('change', { bubbles: true }));
      el.dispatchEvent(new w.Event('blur', { bubbles: true }));
    }
  }
}
