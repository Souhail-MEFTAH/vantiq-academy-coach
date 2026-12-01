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
}

export interface IdeEvent {
  at: number;
  type: 'click' | 'modal:open' | 'modal:close' | 'menu:open' | 'project' | 'namespace' | 'pane:open';
  target: string;
}

const SECRET_FIELD = /pass(word)?|secret|token|apikey|credential/i;

export class Sensor {
  state: IdeState = { frame: 'loading', namespace: '', user: '', developer: false, project: null, modals: [], menus: [], panes: [] };
  recent: IdeEvent[] = [];
  ideVersion = '';
  private listeners: ((e: IdeEvent) => void)[] = [];
  private stateListeners: ((s: IdeState) => void)[] = [];
  private tappedDoc: Document | null = null;

  constructor(private frame: IdeFrame, private locator: Locator) {
    setInterval(() => this.poll(), 300);
    fetch('/ui/ide/index.html', { method: 'HEAD', credentials: 'same-origin' })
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
    const s: IdeState = { frame: frameState, namespace: '', user: '', developer: false, project: null, modals: [], menus: [], panes: [] };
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
    return s;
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
