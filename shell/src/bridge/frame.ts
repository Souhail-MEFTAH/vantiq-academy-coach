/**
 * IdeFrame: owns the iframe that hosts the real IDE and reports its state.
 * Everything is read from the same-origin frame; nothing is injected into it.
 */

export type FrameState = 'loading' | 'login' | 'ready' | 'unreachable';

export interface Session {
  namespace: string;
  user: string; // preferred username, for display and learner package names
  userId: string; // the platform's own id of the user, e.g. in MQTT topics of training data
  developer: boolean; // may create resources in the current namespace
}

interface Creds {
  access_token?: string;
  preferred_username?: string;
  username?: string;
  hasDevInOrgProfile?: boolean;
  hasNamespaceAdminProfile?: boolean;
  hasOrgAdminProfile?: boolean;
  hasUserProfile?: boolean;
}

// The IDE's AngularJS globals, typed only as far as we use them.
interface NgInjector { get(name: string): any }
interface NgWindow extends Window { angular?: { element(e: Element): { injector(): NgInjector | undefined } } }

export class IdeFrame {
  readonly el: HTMLIFrameElement;
  private listeners: ((s: FrameState) => void)[] = [];
  private last: FrameState = 'loading';
  private loadCount = 0;

  constructor(el: HTMLIFrameElement) {
    this.el = el;
    el.addEventListener('load', () => {
      this.loadCount++;
      this.poll();
    });
    setInterval(() => this.poll(), 500);
  }

  get loads(): number {
    return this.loadCount;
  }

  get win(): NgWindow | null {
    try {
      const w = this.el.contentWindow as NgWindow | null;
      void w?.location.href; // throws if the frame left our origin
      return w;
    } catch {
      return null;
    }
  }

  get doc(): Document | null {
    try {
      return this.el.contentDocument;
    } catch {
      return null;
    }
  }

  onState(fn: (s: FrameState) => void): void {
    this.listeners.push(fn);
    fn(this.last);
  }

  get state(): FrameState {
    return this.last;
  }

  /** The IDE's $rootScope, or null while it is not loaded. */
  rootScope(): any {
    const w = this.win;
    const d = this.doc;
    if (!w || !d || !w.angular || !d.documentElement) return null;
    try {
      const inj = w.angular.element(d.documentElement).injector();
      return inj ? inj.get('$rootScope') : null;
    } catch {
      return null;
    }
  }

  modeloscope(): any {
    const root = this.rootScope();
    return root ? root.MODELOSCOPE || null : null;
  }

  private creds(): Creds | null {
    const w = this.win;
    if (!w) return null;
    try {
      const raw = w.sessionStorage.getItem('IDECredentials') || w.localStorage.getItem('IDECredentials');
      return raw ? (JSON.parse(raw) as Creds) : null;
    } catch {
      return null;
    }
  }

  private authService(): any {
    const w = this.win;
    const d = this.doc;
    if (!w || !d || !w.angular || !d.documentElement) return null;
    try {
      return w.angular.element(d.documentElement).injector()?.get('AuthenticationService') || null;
    } catch {
      return null;
    }
  }

  /**
   * The learner's access token, as the IDE itself uses it (refreshed by the IDE). Only the platform
   * client reads this, and only to call this same Vantiq server.
   */
  token(): string | null {
    const auth = this.authService();
    try {
      const live = auth && typeof auth.getAccessToken === 'function' ? auth.getAccessToken() : null;
      if (live) return live;
    } catch {
      /* fall back to the stored credentials */
    }
    return this.creds()?.access_token || null;
  }

  /**
   * The namespace the IDE is working in. The token alone targets the user's home namespace;
   * the IDE adds an X-Target-Namespace header to every request, and so do we.
   */
  namespace(): string {
    const auth = this.authService();
    try {
      const ns = auth && typeof auth.getNamespace === 'function' ? auth.getNamespace() : null;
      if (ns) return ns;
    } catch {
      /* fall through */
    }
    const root = this.rootScope();
    return (root && root.loginNamespace) || '';
  }

  session(): Session | null {
    const root = this.rootScope();
    const c = this.creds();
    if (!root || !c || !c.access_token) return null;
    const ns = this.namespace();
    const developer = !!(c.hasDevInOrgProfile || c.hasNamespaceAdminProfile || c.hasOrgAdminProfile);
    return { namespace: ns, user: c.preferred_username || c.username || '', userId: c.username || '', developer };
  }

  reload(): void {
    this.el.src = this.el.getAttribute('data-src') || this.el.src;
  }

  /** The IDE's own "Leave site?" also asks when only the view of a Design Model changed; callers have checked for real edits. */
  private dropLeavePrompt(): void {
    try {
      if (this.win) this.win.onbeforeunload = null;
    } catch {
      /* the frame is on a sign-in page */
    }
  }

  /**
   * Load the IDE afresh in this namespace and project (the IDE's own deep link). Used instead of the IDE's project menu:
   * switching there while the old project is still saving leaves the IDE unable to save the new one, and panes keep
   * showing what they held before. Anything unsaved is lost, so callers check first.
   */
  open(namespace: string, project?: string): void {
    const u = new URL(this.el.getAttribute('data-src') || this.el.src, location.origin);
    u.searchParams.set('targetNS', namespace);
    if (project) u.searchParams.set('targetProject', project);
    this.last = 'loading';
    for (const fn of this.listeners) fn('loading');
    this.dropLeavePrompt();
    this.el.src = u.pathname + u.search;
  }

  private compute(): FrameState {
    const w = this.win;
    if (!w) return this.loadCount > 0 ? 'unreachable' : 'loading';
    const path = w.location.pathname;
    if (path.startsWith('/auth/')) return 'login';
    const M = this.modeloscope();
    if (M && !M.loading && this.session()) return 'ready';
    return 'loading';
  }

  private poll(): void {
    const s = this.compute();
    if (s !== this.last) {
      this.last = s;
      for (const fn of this.listeners) fn(s);
    }
  }
}
