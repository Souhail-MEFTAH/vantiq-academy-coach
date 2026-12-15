/**
 * Co-pilot apply: turns an approved proposeChange into a write made with the learner's own session.
 *
 * Order of checks for every apply and undo: policy again (same rules as the server), the IDE is still
 * in the namespace the proposal was made in, the resource's pane has no unsaved edits, and the
 * resource has not changed since the learner reviewed the diff. Writes are pinned to that namespace.
 * An open pane does not refresh after an API write, so it is closed and reopened afterwards.
 */
import type { UiAction } from '../types';
import type { Platform } from '../bridge/platform';
import type { IdeFrame } from '../bridge/frame';
import type { Actuator } from '../bridge/actuator';
import { isVisible } from '../bridge/locator';
import { invalidateResources } from '../engine/verify';
import { proposalProblem } from './policy';
import { tr } from '../i18n';

export type ProposalStatus = 'pending' | 'applying' | 'applied' | 'rejected' | 'failed' | 'blocked' | 'undone';

export interface Proposal {
  pid: string;
  action: UiAction;
  ns: string; // the namespace the proposal was made in; it is applied there or nowhere
  status: ProposalStatus;
  message?: string;
  prepared?: boolean;
  baseVersion?: number | null; // ars_version when the learner reviewed it; null = did not exist
  appliedVersion?: number | null;
  before?: string; // display text of the current definition
  after?: string; // display text of the proposed definition
  previous?: Record<string, unknown> | null; // the definition before the change, for Undo
  compileErrors?: string[];
}

export interface AuditEntry {
  op: string;
  kind: string;
  resourceId: string;
  summary?: string;
  status: 'applied' | 'rejected' | 'blocked' | 'failed';
  error?: string;
}

const HIDDEN = '(hidden)';
const CREDENTIAL_KEY = /^(password|accessToken|apiKey|apiKeySecret|clientSecret|secret|token|Authorization)$/i;
const DISPLAY_SKIP = new Set(['_id', 'resourceBinding', 'compilerOCC', 'rules', 'storageName', 'events', 'vailErrors']);
const COMPILED_KINDS = new Set(['procedures', 'services', 'rules', 'collaborationtypes']);
const REOPENABLE = new Set(['procedures', 'services', 'types', 'sources', 'collaborationtypes', 'clients', 'designmodels']);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isObj = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Without server bookkeeping (ars_*, _id): what Undo writes back. */
function serverClean(def: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(def)) if (!k.startsWith('ars_') && k !== '_id') out[k] = v;
  return out;
}

/** Deterministic JSON with credentials hidden: what the learner reviews. */
function display(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(display);
  if (!isObj(v)) return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v).sort()) {
    if (k.startsWith('ars_') || DISPLAY_SKIP.has(k)) continue;
    out[k] = CREDENTIAL_KEY.test(k) && typeof v[k] === 'string' && v[k] ? HIDDEN : display(v[k]);
  }
  return out;
}

/** The model only ever sees credentials as "(hidden)": put the real values back before writing. */
export function restoreHidden(proposed: unknown, current: unknown): unknown {
  if (proposed === HIDDEN) return current !== undefined ? current : proposed;
  if (Array.isArray(proposed)) return proposed.map((x, i) => restoreHidden(x, Array.isArray(current) ? current[i] : undefined));
  if (!isObj(proposed)) return proposed;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(proposed)) out[k] = restoreHidden(v, isObj(current) ? current[k] : undefined);
  return out;
}

function errorsOf(def: any): string[] {
  const errs = Array.isArray(def?.vailErrors) ? def.vailErrors : [];
  return errs
    .filter((e: any) => (e.severity || 'ERROR') === 'ERROR')
    .slice(0, 5)
    .map((e: any) => {
      const msg = isObj(e.error) ? e.error.message : e.error || e.message || 'error';
      const line = e.location?.startPosition?.line;
      return typeof line === 'number' ? tr('line {line}: {msg}', { line: line + 1, msg }) : String(msg);
    });
}

export class Copilot {
  constructor(
    private platform: Platform,
    private frame: IdeFrame,
    private actuator: Actuator,
    private record: (e: AuditEntry) => void,
  ) {}

  private kind(p: Proposal): string {
    return p.action.resource || '';
  }

  private id(p: Proposal): string {
    return p.action.id || '';
  }

  /** Text the learner reviews for a definition (a procedure's script, otherwise stable JSON). */
  private text(kind: string, def: any): string {
    if (!def) return '';
    if (kind === 'procedures') return String(def.script ?? '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    return JSON.stringify(display(def), null, 2);
  }

  /** Load the current definition so the card can show a diff, and remember its version. */
  async prepare(p: Proposal): Promise<void> {
    if (p.prepared) return;
    const kind = this.kind(p);
    try {
      const cur = await this.platform.get(kind, this.id(p), p.ns);
      p.baseVersion = cur ? cur.ars_version ?? 0 : null;
      p.before = this.text(kind, cur);
      const proposed = p.action.op === 'delete' ? null : kind === 'procedures' ? p.action.definition : restoreHidden(p.action.definition, cur);
      p.after = this.text(kind, proposed);
      p.prepared = true;
    } catch (e) {
      p.message = tr('Could not read the current {kind} {id}: {message}', { kind, id: this.id(p), message: (e as Error).message });
    }
  }

  /** The open pane showing this resource, if any. Pane titles are "<Kind>: <name>" in the IDE's language. */
  private pane(id: string): HTMLElement | null {
    const d = this.frame.doc;
    if (!d) return null;
    for (const p of d.querySelectorAll('[id^="DashboardPane"]')) {
      const el = p as HTMLElement;
      if (!isVisible(el)) continue;
      const t = ((el.querySelector('.titleBarTextCell') as HTMLElement | null)?.innerText || '').trim();
      if (t === id || t.endsWith(`: ${id}`) || t.endsWith(` ${id}`)) return el;
    }
    return null;
  }

  private dirty(pane: HTMLElement): boolean {
    return isVisible(pane.querySelector('[id="paneBtnSave"]'));
  }

  /** Checks shared by apply and undo. Returns a reason to stop, or null. */
  private preflight(p: Proposal, scope: readonly string[]): { status: 'blocked' | 'pending'; reason: string } | null {
    const problem = proposalProblem(p.action, scope);
    if (problem) return { status: 'blocked', reason: problem };
    const now = this.frame.namespace();
    if (now !== p.ns) return { status: 'blocked', reason: tr('The IDE is in {now} now, not {ns}. Nothing was changed.', { now: now || tr('another namespace'), ns: p.ns }) };
    const pane = this.pane(this.id(p));
    if (pane && this.dirty(pane)) return { status: 'pending', reason: `The ${this.id(p)} pane has unsaved edits. Save or discard them in the IDE, then try again.` };
    return null;
  }

  /**
   * The lowest ars_version among the pane's AngularJS models for this resource (e.g. a type pane's `arsType`),
   * or null when the pane exposes none.
   */
  private paneVersion(pane: HTMLElement, id: string): number | null {
    const ng = (this.frame.win as any)?.angular;
    if (!ng) return null;
    let min: number | null = null;
    const matches = (o: any) => o && typeof o === 'object' && typeof o.ars_version === 'number' && (o.name === id || (o.serviceName && `${o.serviceName}.${o.name}` === id));
    for (const el of [pane, ...pane.querySelectorAll('[ng-model]')].slice(0, 60)) {
      let scope: any;
      try {
        scope = ng.element(el).scope();
      } catch {
        continue;
      }
      if (!scope) continue;
      for (const k of Object.keys(scope)) {
        if (k.startsWith('$')) continue;
        const v = scope[k];
        if (matches(v)) min = min === null ? v.ars_version : Math.min(min, v.ars_version);
      }
    }
    return min;
  }

  /**
   * Close the resource's pane if it is open, and reopen it so it shows the server's version `expect`.
   * Reopening right after a write can hand back the IDE's previous copy, so the reopened pane's own model
   * version is checked and the pane reopened again (up to three times) until it has caught up.
   */
  private async refreshPane(p: Proposal, reopen: boolean, expect?: number | null): Promise<void> {
    const id = this.id(p);
    if (!this.pane(id)) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const pane = this.pane(id);
      if (pane) {
        // The IDE sometimes merges the server's new text into an open editor by itself, which marks the pane as
        // edited; closing it would then ask the learner whether to save. Such a pane already shows the change.
        if (this.dirty(pane)) return;
        (pane.querySelector('[id="paneBtnClose"]') as HTMLElement | null)?.click();
        const end = Date.now() + 2500;
        while (Date.now() < end && this.pane(id)) await sleep(150);
      }
      if (!reopen || !REOPENABLE.has(this.kind(p))) return;
      await sleep(attempt === 0 ? 800 : 1500);
      await this.actuator.run({ type: 'openResource', resource: this.kind(p), id });
      if (expect === undefined || expect === null) return;
      await sleep(700);
      const again = this.pane(id);
      const v = again ? this.paneVersion(again, id) : null;
      if (v === null || v >= expect) return;
    }
  }

  private async write(kind: string, def: any, ns: string): Promise<void> {
    if (kind === 'procedures') await this.platform.saveProcedure(String(def.script).replace(/\r\n/g, '\n'), ns);
    else await this.platform.upsert(kind, def, ns);
  }

  private audit(p: Proposal, status: AuditEntry['status'], error?: string, opPrefix = ''): void {
    this.record({ op: opPrefix + (p.action.op || ''), kind: this.kind(p), resourceId: this.id(p), summary: p.action.summary, status, error });
  }

  async apply(p: Proposal, scope: readonly string[]): Promise<void> {
    if (p.status !== 'pending') return;
    const kind = this.kind(p);
    const id = this.id(p);
    const op = p.action.op;
    const stop = this.preflight(p, scope);
    if (stop) {
      p.message = stop.reason;
      if (stop.status === 'blocked') {
        p.status = 'blocked';
        this.audit(p, 'blocked', stop.reason);
      }
      return;
    }
    p.status = 'applying';
    p.message = undefined;
    try {
      const cur = await this.platform.get(kind, id, p.ns);
      const curVersion = cur ? cur.ars_version ?? 0 : null;
      if (!p.prepared || curVersion !== p.baseVersion) throw new Error(`${id} changed since this was proposed. Ask the coach again so the change is based on the current version.`);
      if (op === 'create' && cur) throw new Error(`${id} already exists. Ask the coach for an update instead.`);
      if (op !== 'create' && !cur) throw new Error(`${id} does not exist.`);
      // A key written into code reaches the model as "(hidden)" (Inspect.resource): writing that back would break the code.
      if (op !== 'delete' && JSON.stringify(kind === 'procedures' ? p.action.definition : restoreHidden(p.action.definition, cur)).includes(HIDDEN)) throw new Error(`${id} has a key written in it, which the coach can neither see nor write. Put the key into a secret first.`);
      p.previous = cur ? (kind === 'procedures' ? { script: cur.script } : serverClean(cur)) : null;
      if (op === 'delete') await this.platform.remove(kind, id, p.ns);
      else await this.write(kind, kind === 'procedures' ? p.action.definition : restoreHidden(p.action.definition, cur), p.ns);
      invalidateResources();
      const after = op === 'delete' ? null : await this.platform.get(kind, id, p.ns);
      p.appliedVersion = after ? after.ars_version ?? 0 : null;
      p.compileErrors = after && COMPILED_KINDS.has(kind) ? errorsOf(after) : [];
      p.status = 'applied';
      p.message = op === 'delete' ? tr('Deleted {id}.', { id }) : p.compileErrors.length ? tr('Saved {id}, but it still has compile errors.', { id }) : (COMPILED_KINDS.has(kind) ? tr('Saved {id}. It compiles.', { id }) : tr('Saved {id}.', { id }));
      this.audit(p, 'applied', p.compileErrors.length ? p.compileErrors.join('; ') : undefined);
      // Show the result: a new resource opens in a pane (when a project is open); an open pane is refreshed.
      if (op === 'create' && REOPENABLE.has(kind)) await this.actuator.run({ type: 'openResource', resource: kind, id });
      else await this.refreshPane(p, op !== 'delete', p.appliedVersion);
    } catch (e) {
      p.status = 'failed';
      p.message = (e as Error).message;
      this.audit(p, 'failed', p.message);
    }
  }

  reject(p: Proposal): void {
    if (p.status !== 'pending') return;
    p.status = 'rejected';
    p.message = undefined;
    this.audit(p, 'rejected');
  }

  /** Put back what was there before an applied change, if nobody changed it since. */
  async undo(p: Proposal, scope: readonly string[]): Promise<void> {
    if (p.status !== 'applied') return;
    const kind = this.kind(p);
    const id = this.id(p);
    const stop = this.preflight(p, scope);
    if (stop) {
      p.message = stop.reason;
      return;
    }
    try {
      const cur = await this.platform.get(kind, id, p.ns);
      const curVersion = cur ? cur.ars_version ?? 0 : null;
      if (curVersion !== p.appliedVersion) throw new Error(`${id} changed again after this was applied, so it was not undone.`);
      if (p.action.op === 'create') await this.platform.remove(kind, id, p.ns);
      else if (p.previous) await this.write(kind, p.previous, p.ns);
      invalidateResources();
      p.status = 'undone';
      p.message = tr('Undone: {id} is back to how it was.', { id });
      this.audit(p, 'applied', undefined, 'undo-');
      const restored = p.action.op === 'create' ? null : await this.platform.get(kind, id, p.ns).catch(() => null);
      await this.refreshPane(p, p.action.op !== 'create', restored ? restored.ars_version ?? null : null);
    } catch (e) {
      p.message = (e as Error).message;
    }
  }
}
