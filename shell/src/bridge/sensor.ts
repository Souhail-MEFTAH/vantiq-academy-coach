/**
 * Sensor: turns the live IDE into (1) a small state object polled several times a second,
 * (2) semantic events (the learner clicked "nav.add", a dialog opened...), and (3) a compact
 * snapshot for the coach model. Reads only; never changes the IDE.
 */
import type { IdeFrame, FrameState } from './frame';
import { Locator, modalTemplate, isVisible } from './locator';

export interface IdeState {
  frame: FrameState;
  namespace: string;
  user: string;
  developer: boolean;
  project: string | null;
  modals: string[]; // dialog templates, bottom to top
  menus: string[]; // anchor ids of open dropdown menus
  panes: string[]; // titles of open panes in the workspace
  active: string; // resource shown in the pane in front, "kind/id", or ''
  unsaved: string[]; // resources with unsaved changes in any pane, also those behind other tabs
}

export interface IdeEvent {
  at: number;
  type: 'click' | 'modal:open' | 'modal:close' | 'menu:open' | 'project' | 'namespace' | 'pane:open';
  target: string;
}

/** The IDE's project keys ("designmodel/com.acme.Orders") use their own prefixes for some kinds. */
const KEY_KIND: Record<string, string> = { designmodel: 'designmodels', client: 'clients', app: 'collaborationtypes', type: 'types', source: 'sources', procedure: 'procedures', service: 'services' };

/** An event handler as the IDE's editor holds it. */
export interface OpenHandler {
  tasks: Record<string, any>;
  contexts: Record<string, any>;
}

const SECRET_FIELD = /pass(word)?|secret|token|apikey|credential/i;

export class Sensor {
  state: IdeState = { frame: 'loading', namespace: '', user: '', developer: false, project: null, modals: [], menus: [], panes: [], active: '', unsaved: [] };
  recent: IdeEvent[] = [];
  ideVersion = '';
  private listeners: ((e: IdeEvent) => void)[] = [];
  private stateListeners: ((s: IdeState) => void)[] = [];
  private tappedDoc: Document | null = null;

  constructor(private frame: IdeFrame, private locator: Locator) {
    setInterval(() => this.poll(), 300);
    // A GET (the frame has just loaded the page, so it is cached): since 1.45 the server answers HEAD with 404.
    fetch('/ui/ide/index.html', { credentials: 'same-origin' })
      .then((r) => (this.ideVersion = r.headers.get('x-server-version') || ''))
      .catch(() => undefined);
  }

  onEvent(fn: (e: IdeEvent) => void): void {
    this.listeners.push(fn);
  }

  onState(fn: (s: IdeState) => void): void {
    this.stateListeners.push(fn);
  }

  private emit(type: IdeEvent['type'], target: string): void {
    const e: IdeEvent = { at: Date.now(), type, target };
    this.recent = [...this.recent.slice(-19), e];
    for (const fn of this.listeners) fn(e);
  }

  /** Capture-phase click tap on the IDE document; re-attached after every IDE reload. */
  private tap(): void {
    const d = this.frame.doc;
    if (!d || d === this.tappedDoc) return;
    this.tappedDoc = d;
    d.addEventListener(
      'click',
      (ev) => {
        const t = ev.target as Element | null;
        if (!t || !(t instanceof d.defaultView!.Element)) return;
        const id = this.locator.anchorFor(t);
        if (id) this.emit('click', id);
      },
      true,
    );
  }

  private read(): IdeState {
    const frameState = this.frame.state;
    const s: IdeState = { frame: frameState, namespace: '', user: '', developer: false, project: null, modals: [], menus: [], panes: [], active: '', unsaved: [] };
    if (frameState !== 'ready') return s;
    const sess = this.frame.session();
    if (sess) {
      s.namespace = sess.namespace;
      s.user = sess.user;
      s.developer = sess.developer;
    }
    const M = this.frame.modeloscope();
    const name = M && M.project && M.project.name;
    s.project = name ? String(name) : null;
    s.modals = this.locator.openModals().map((m) => modalTemplate(m) || 'unknown');
    for (const [id, a] of Object.entries(this.locator.map)) if (a.menu && this.locator.menuOpen(id)) s.menus.push(id);
    const d = this.frame.doc;
    if (d) {
      // Resource panes in any layout (flex grid, tiled, custom); the docks also use title bars, skip them.
      s.panes = [...d.querySelectorAll('.titleBarTextCell')]
        .filter((e) => isVisible(e) && !e.closest('#LEFTDOCK, #BOTTOMDOCK'))
        .map((e) => ((e as HTMLElement).innerText || '').trim())
        .filter(Boolean)
        .slice(0, 12);
    }
    s.active = this.activeResource(M);
    s.unsaved = this.unsavedResources(M);
    return s;
  }

  /** The resource in the active pane. Right after loading the IDE has no active pane yet: then the only one on screen. */
  private activeResource(M: any): string {
    const key = this.resourceKey(M?.project?.activeDashboardPane?.projectToolKey);
    if (key) return key;
    const d = this.frame.doc;
    const tools: any[] = Array.isArray(M?.project?.projectTools) ? M.project.projectTools : [];
    const shown = tools.filter((t) => t?.dashboardPane?.name && !/^(list|errorviewer|tiledock)\//.test(String(t.key)) && isVisible(d?.getElementById(t.dashboardPane.name) || null));
    return shown.length === 1 ? this.resourceKey(shown[0].key) : '';
  }

  /** "designmodel/com.acme.Orders" -> "designmodels/com.acme.Orders". */
  private resourceKey(key: unknown): string {
    const k = typeof key === 'string' ? key : '';
    const i = k.indexOf('/');
    return i < 0 ? k : `${KEY_KIND[k.slice(0, i)] || k.slice(0, i)}/${k.slice(i + 1)}`;
  }

  /** The test the IDE itself makes before it leaves a project: panes showing a Save button, whether in front or not. */
  private unsavedResources(M: any): string[] {
    const tools: any[] = Array.isArray(M?.project?.projectTools) ? M.project.projectTools : [];
    if (!tools.length) return [];
    let saveIcon = 0;
    try {
      saveIcon = Number(new (this.frame.win as any).Function('return typeof DashboardPane === "undefined" ? 0 : DashboardPane.SAVE_PANE_ICON')()) || 0;
    } catch {
      return [];
    }
    if (!saveIcon) return [];
    return tools
      .filter((t) => t?.dashboardPane && (t.dashboardPane.iconMask & saveIcon) === saveIcon && typeof t.controllerScope?.onSaveClicked === 'function')
      .filter((t) => !this.onlyViewChanged(t))
      .map((t) => this.resourceKey(t.key) || String(t.dashboardPane.title || 'a pane'));
  }

  /** Opening a Design Model fits it to the window, which the IDE counts as an edit. Without any action to undo there is nothing to lose. */
  private onlyViewChanged(t: any): boolean {
    const c = t.controllerScope;
    const dm = String(t.key).startsWith('designmodel/') ? c?.designModel : null;
    return !!dm && Array.isArray(dm.actions) && !dm.actions.length && !!c.targetObject?.name && (dm.description || '') === (c.targetObject.description || '');
  }

  /** The event handler `id`, or the GenAI procedure `<service>:<name>`, as it is in the editor now, or null when it is not the one on screen. */
  handler(id: string): OpenHandler | null {
    const pane = this.locator.activePane();
    const ng = (this.frame.win as any)?.angular;
    if (!pane || !ng) return null;
    const canvas = [...pane.querySelectorAll('svg')].filter((e) => isVisible(e));
    for (const el of canvas) {
      for (let s: any = ng.element(el).scope(); s; s = s.$parent) {
        const own = (k: string) => (Object.prototype.hasOwnProperty.call(s, k) ? s[k] : null);
        const flow = own('aiComponent'); // the GenAI Builder's
        if (flow) {
          if (flow.name !== id || !Array.isArray(flow.assembly)) break;
          const task = (t: any) => ({ pattern: String(t.pattern).split('.').pop(), configuration: { ...t.initialConfigurationProperties, children: (t.children || []).map((c: any) => c?.name ?? c) } });
          return { tasks: Object.fromEntries(flow.assembly.filter(Boolean).map((t: any) => [t.name, task(t)])), contexts: {} };
        }
        const a = own('arsCollaborationType');
        if (!a) continue;
        if (a.name !== id || !a.assembly) break;
        const list: any[] = Array.isArray(a.assembly) ? a.assembly : Object.values(a.assembly);
        return { tasks: Object.fromEntries(list.filter(Boolean).map((t) => [t.name, t])), contexts: { ...(a.contextHash || a.contextualizedAssembly || {}) } };
      }
    }
    return null;
  }

  private poll(): void {
    if (this.frame.state === 'ready') this.tap();
    const prev = this.state;
    const next = this.read();
    this.state = next;
    for (const t of next.modals) if (!prev.modals.includes(t)) this.emit('modal:open', t);
    for (const t of prev.modals) if (!next.modals.includes(t)) this.emit('modal:close', t);
    for (const m of next.menus) if (!prev.menus.includes(m)) this.emit('menu:open', m);
    for (const p of next.panes) if (!prev.panes.includes(p)) this.emit('pane:open', p);
    if (next.project !== prev.project && next.project) this.emit('project', next.project);
    if (next.namespace !== prev.namespace && next.namespace) this.emit('namespace', next.namespace);
    if (JSON.stringify(prev) !== JSON.stringify(next)) for (const fn of this.stateListeners) fn(next);
  }

  /** The IDE has a save of the open project pending (layout, added resources). Not `projectWasModified`: that only says it tidied the list on opening. */
  projectSavePending(): boolean {
    return this.frame.modeloscope()?.project?._hasBeenModified === true;
  }

  /** Project Contents tree text, for "does my new resource show up" checks. */
  treeText(): string {
    const t = this.frame.doc?.getElementById('projectContentsTree');
    return t ? (t as HTMLElement).innerText || '' : '';
  }

  /** Compact snapshot for the coach model (~1-2k tokens). No raw HTML, no credentials, no secret field values. */
  snapshot(extra: Record<string, unknown> = {}): Record<string, unknown> {
    const s = this.state;
    const d = this.frame.doc;
    let modal: Record<string, unknown> | null = null;
    const top = this.locator.openModals().slice(-1)[0];
    if (top) {
      const fields = [...top.querySelectorAll('input,select,textarea')]
        .filter((e) => isVisible(e))
        .slice(0, 20)
        .map((e) => {
          const el = e as HTMLInputElement;
          const model = el.getAttribute('ng-model') || '';
          const secret = el.type === 'password' || SECRET_FIELD.test(model) || SECRET_FIELD.test(el.id);
          const value = secret ? '(hidden)' : el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : String(el.value || '').slice(0, 80);
          return { id: el.id || undefined, model: model || undefined, kind: el.tagName === 'SELECT' ? 'select' : el.type, value };
        });
      const buttons = [...top.querySelectorAll('[vn-click],[ng-click]')]
        .filter((e) => isVisible(e) && (e.tagName === 'BUTTON' || e.classList.contains('btn')))
        .slice(0, 6)
        .map((b) => ({ action: b.getAttribute('vn-click') || b.getAttribute('ng-click'), text: ((b as HTMLElement).innerText || '').trim().slice(0, 30) }));
      const title = top.querySelector('.modal-title');
      modal = { template: modalTemplate(top), title: title ? (title as HTMLElement).innerText.trim().slice(0, 60) : undefined, fields, buttons };
    }
    const resources = this.treeText()
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.includes('.'))
      .slice(0, 40);
    return {
      v: 1,
      unsaved: s.unsaved.slice(0, 6),
      ide: this.ideVersion,
      lang: d?.documentElement.lang || navigator.language,
      ns: s.namespace,
      project: s.project ? { name: s.project, resources } : null,
      view: { panes: s.panes.slice(0, 8), modal, menus: s.menus },
      anchors: this.locator.visibleAnchors(40),
      nodes: this.locator.visibleNamedNodes(30),
      recent: this.recent.slice(-8).map((e) => `${e.type} ${e.target}`),
      ...extra,
    };
  }
}
