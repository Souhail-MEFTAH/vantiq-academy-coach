/**
 * Solutions: the known-good end state of each section of a lab with a shared project, as data (content/labs/<lab>/solution.json).
 * Used for "Finish this section for me" and "Catch me up", and by tools/tutorial.mjs, which proves on a renamed copy
 * that every solution passes its lesson's own checks. No UI and no model calls: plain reads and writes as the learner.
 */
import type { Condition, Lesson, ResourceCheck, Solution, SolutionOp } from '../types';
import { expand, fromNamespace, getPath, satisfies } from './verify';

/** The few platform calls a solution needs (the shell's Platform, or the Node client in tools/). */
export interface SolutionApi {
  get(kind: string, id: string, ns?: string): Promise<any | null>; // ns: another namespace than the API's own
  upsert(kind: string, definition: unknown): Promise<any>;
  remove(kind: string, id: string): Promise<any>;
  records(type: string, limit: number): Promise<any[]>;
  addRecords(type: string, rows: any[]): Promise<any>;
  /** The entries of a semantic index, and adding some (`{ id, resource }`). Without them a solution skips its entries. */
  entries?(index: string): Promise<any[]>;
  addEntries?(index: string, rows: any[]): Promise<any>;
}

/** One resource a solution wrote: its definition before (null = it was created) and after, to undo it. */
export interface Written {
  kind: string;
  id: string;
  before: any | null;
  after?: string;
  rows?: any[]; // the records that went with a deleted type
}

/** Server-managed properties that must not be sent back. */
const MANAGED =
  /^(_id|links|vailErrors|compilerOCC|currentState|resourceBinding|boundEventType|boundService|isUnavailable|hasExplicitInterface|agentExtensionConfig|agentFrameworkVersion|ars_(namespace|version|createdAt|createdBy|modifiedAt|modifiedBy))$/;

export function editable(o: Record<string, any>, kind = ''): Record<string, any> {
  // A project's `links` is its own content; elsewhere it is server bookkeeping. Every service comes back with default
  // agent options, but an agent's are its own (its model).
  return Object.fromEntries(Object.entries(o).filter(([k]) => (kind === 'projects' && k === 'links') || (k === 'agentExtensionConfig' && o.isAgent === true) || !MANAGED.test(k)));
}

const isObject = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));

function deepMerge(a: any, b: any): any {
  if (!isObject(a) || !isObject(b)) return copy(b);
  const out: Record<string, any> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in out ? deepMerge(out[k], v) : copy(v);
  return out;
}

/** JSON with sorted keys, to compare content whatever order the server returns it in. */
const stable = (x: any): string => JSON.stringify(x, (_k, v) => (isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** Remove External System nodes from a Design Model by label, with their connectors and links (the IDE's Delete). */
function removeNodes(contents: any, labels: string[]): any {
  const gone: string[] = (contents.objects || []).filter((o: any) => labels.includes(o.label) && !o.resourceName).map((o: any) => o.uuid);
  const touches = (end: unknown) => gone.some((u) => String(end || '').includes(u));
  return {
    ...contents,
    objects: (contents.objects || []).filter((o: any) => !gone.includes(o.uuid)),
    connectors: (contents.connectors || []).filter((c: any) => !gone.includes(c.parent)),
    links: (contents.links || []).filter((l: any) => !touches(l.source) && !touches(l.target)),
  };
}

/** A GenAI procedure is called <service>:<name>; everything else goes by its full name. */
const nameOf = (op: { kind: string; id: string }) => (op.kind === 'genaiflows' && op.id.includes(':') ? { serviceName: op.id.split(':')[0], name: op.id.split(':')[1] } : { name: op.id });

/** The definition to write for one operation, or null when the resource is already as it should be. */
export function nextDefinition(op: SolutionOp, current: any | null): any | null {
  if (!current) {
    if (op.create) return { ...copy(op.create), ...nameOf(op) };
    if (op.put) return { ...copy(op.put), ...nameOf(op) };
    return null;
  }
  const was = editable(current, op.kind);
  let next: any = copy(was);
  for (const path of op.unset || []) {
    const i = path.lastIndexOf('.');
    const parent: any = i < 0 ? next : getPath(next, path.slice(0, i));
    if (parent) delete parent[path.slice(i + 1)];
  }
  if (op.put) next = { ...next, ...copy(op.put) };
  if (op.merge) next = deepMerge(next, op.merge);
  // A service's interface also lists what the server generated and what the learner added.
  if (op.kind === 'services' && op.put?.interface) next.interface = [...next.interface, ...(was.interface || []).filter((i: any) => !next.interface.some((x: any) => x.name === i.name))];
  if (op.removeNodes && next.contents) next.contents = removeNodes(next.contents, op.removeNodes);
  return op.resave || stable(next) !== stable(was) ? next : null;
}

/**
 * Apply a solution, and list its resources in the project. Several passes, because some resources only save once others
 * exist. Throws on a real failure; `written` then still holds what was done.
 */
export async function applySolution(api: SolutionApi, solution: Solution, written: Written[], project: string): Promise<void> {
  let todo = solution.ops;
  for (let pass = 1; todo.length; pass++) {
    const again: SolutionOp[] = [];
    let error: Error | null = null;
    for (const op of todo) {
      try {
        if (op.kind === 'records') {
          if (!(await api.records(op.id, 1)).length) await api.addRecords(op.id, copy(op.rows || []));
          continue;
        }
        if (op.kind === 'entries') {
          // A semantic index's entries (`id` is the index), added when it has none.
          if (api.entries && api.addEntries && !(await api.entries(op.id)).length) await api.addEntries(op.id, copy(op.rows || []));
          continue;
        }
        const before = await api.get(op.kind, op.id);
        const next = nextDefinition(op, before);
        if (!next) continue;
        await api.upsert(op.kind, next);
        if (!written.some((w) => w.kind === op.kind && w.id === op.id)) written.push({ kind: op.kind, id: op.id, before });
      } catch (e) {
        again.push(op);
        error = e as Error;
      }
    }
    if (again.length && pass >= 3) throw new Error(`${again.map((o) => o.id).join(', ')}: ${error?.message}`);
    todo = again;
  }
  await listInProject(api, project, solution.ops.filter((o) => o.kind !== 'projects' && o.kind !== 'records' && o.kind !== 'entries'));
}

/** The IDE's project entry types, and how it refers to each kind. */
const PROJECT_TYPE: Record<string, number> = { types: 1, rules: 2, procedures: 3, sources: 4, collaborationtypes: 12, clients: 15, documents: 19, tests: 56, services: 63, eventgenerators: 65, designmodels: 75, semanticindexes: 79, llms: 80, genaiflows: 81 };
const SYSTEM_REF = new Set(['clients', 'designmodels', 'tests', 'semanticindexes', 'llms', 'genaiflows']);
const projectRef = (kind: string, id: string) => `${SYSTEM_REF.has(kind) ? '/system.' : '/'}${kind}/${id}`;

/**
 * Add resources to a project's list. The IDE opens a Design Model or client that is not listed there as an empty,
 * unsaved canvas, so everything a solution writes must be listed. Returns whether the project was written.
 */
export async function listInProject(api: SolutionApi, project: string, items: { kind: string; id: string }[]): Promise<boolean> {
  const p = await api.get('projects', project);
  if (!p) return false;
  const plain = (ref: unknown) => String(ref || '').replace('/system.', '/');
  const have = new Set((p.resources || []).map((r: any) => plain(r.resourceReference)));
  const add = items
    .filter((x, i) => PROJECT_TYPE[x.kind] && !have.has(plain(projectRef(x.kind, x.id))) && items.findIndex((y) => y.kind === x.kind && y.id === x.id) === i)
    .map((x) => ({ name: x.id, resourceReference: projectRef(x.kind, x.id), timestamp: new Date().toISOString(), type: PROJECT_TYPE[x.kind] }));
  if (!add.length) return false;
  await api.upsert('projects', { ...editable(p, 'projects'), resources: [...(p.resources || []), ...add] });
  return true;
}

/**
 * The sections to apply when `missing` ones have to be repaired: a section that writes a resource as a whole also undoes
 * what later sections did to it, so those follow. `chain` is in order and ends before the section being prepared.
 */
export function withFollowers(chain: string[], missing: string[], solutions: Record<string, Solution | undefined>): string[] {
  const rewritten = new Set<string>();
  return chain.filter((id) => {
    const ops = solutions[id]?.ops || [];
    const run = missing.includes(id) || ops.some((o) => (o.put || o.merge || o.unset || o.removeNodes) && rewritten.has(`${o.kind}/${o.id}`));
    if (run) for (const o of ops) if (o.put) rewritten.add(`${o.kind}/${o.id}`);
    return run;
  });
}

/** What applying these solutions would do now: the resources created and changed, in order. */
export async function preview(api: Pick<SolutionApi, 'get'>, solutions: Solution[]): Promise<{ kind: string; id: string; create: boolean }[]> {
  const out: { kind: string; id: string; create: boolean }[] = [];
  for (const s of solutions)
    for (const op of s.ops) {
      if (op.kind === 'records' || op.kind === 'entries' || out.some((x) => x.kind === op.kind && x.id === op.id)) continue;
      const current = await api.get(op.kind, op.id);
      // A re-save alone changes nothing the learner made.
      if (nextDefinition({ ...op, resave: false }, current)) out.push({ kind: op.kind, id: op.id, create: !current });
    }
  return out;
}

/** Remember what was left behind, so an undo can tell whether someone changed it since. */
export async function sealWritten(api: Pick<SolutionApi, 'get'>, written: Written[]): Promise<void> {
  for (const w of written) {
    const now = await api.get(w.kind, w.id);
    w.after = now ? stable(editable(now, w.kind)) : '';
  }
}

/** Put back what was replaced and delete what was created, newest first. Returns the ids changed since, left alone. */
export async function undoSolution(api: SolutionApi, written: Written[]): Promise<string[]> {
  const left: string[] = [];
  for (const w of [...written].reverse()) {
    try {
      const now = await api.get(w.kind, w.id);
      if ((now ? stable(editable(now, w.kind)) : '') !== w.after) left.push(w.id);
      else if (w.before) {
        await api.upsert(w.kind, editable(w.before, w.kind));
        if (w.rows?.length) await api.addRecords(w.id, w.rows);
      }
      else if (now) await api.remove(w.kind, w.id);
    } catch {
      left.push(w.id);
    }
  }
  return left;
}

/**
 * Properties of a service that the server fills in from its event handlers when it is saved: the types of its state and
 * the schedules of cached data. The starting definitions have them empty; writing that would take away state that an
 * earlier section made. (The generated procedures are in `interface`, next to the declared ones.)
 */
const STATE = ['globalType', 'partitionedType'];
const GENERATED = [...STATE, 'scheduledProcedures'];

/**
 * A service's collaboration settings can be emptied but not removed. Without roles they are none: the server then takes back
 * the state and the procedures it made for them.
 */
const NO_ROLES = { collaboratorRoles: [], entityRoles: [] };
export const hasRoles = (c: any): boolean => !!(c?.collaboratorRoles?.length || c?.entityRoles?.length || c?.conversationNames?.length);

/** A definition as the solutions write it: without the interface entries and the type properties the server adds. */
const declared = (def: any): any => ({
  ...def,
  ...(Array.isArray(def.interface) ? { interface: def.interface.filter((x: any) => !x.isGenerated) } : {}),
  ...(isObject(def.properties) ? { properties: Object.fromEntries(Object.entries(def.properties).filter(([, p]) => !(p as any)?.system)) } : {}),
  ...('collaborationStateConfig' in def ? { collaborationStateConfig: hasRoles(def.collaborationStateConfig) ? def.collaborationStateConfig : null } : {}),
});

/** A resource as it was before a section; `def` null = it did not exist yet. */
export interface Target {
  kind: string;
  id: string;
  def: any | null;
  state?: boolean; // a service whose event handlers had made state by then: what the server generated for it stays
}

/**
 * The way back to the start of a section: every resource that section or a later one touches, as the sections before it
 * left it. Later sections go back too, because they build on this one. `solutions` are the lab's, in order, up to the end.
 */
export function startOf(solutions: (Solution | undefined)[], section: number): Target[] {
  const out: Target[] = [];
  for (const s of solutions.slice(section))
    for (const op of s?.ops || []) if (op.kind !== 'projects' && op.kind !== 'records' && op.kind !== 'entries' && !out.some((t) => t.kind === op.kind && t.id === op.id)) out.push({ kind: op.kind, id: op.id, def: null });
  for (const t of out)
    for (const s of solutions.slice(0, section))
      for (const op of s?.ops || [])
        if (op.kind === t.kind && op.id === t.id) {
          t.def = nextDefinition({ ...op, resave: false }, t.def) ?? t.def;
          if (op.resave && t.def) t.state = true;
        }
  for (const t of out) if (t.state) for (const k of GENERATED) delete t.def[k];
  // Roles that only a later section defines.
  for (const t of out)
    if (t.kind === 'services' && t.def && !t.def.collaborationStateConfig && solutions.slice(section).some((s) => s?.ops?.some((op) => op.id === t.id && (op.put as any)?.collaborationStateConfig))) t.def.collaborationStateConfig = copy(NO_ROLES);
  return out;
}

/** Is the resource as the target says? Only what the definition mentions counts: the server adds properties of its own, and drops empty ones. */
export const isAt = (t: Target, now: any | null): boolean => {
  if (!t.def || !now) return !t.def && !now;
  const [a, b] = [declared(t.def), declared(now)];
  return Object.keys(a).every((k) => stable(a[k] ?? null) === stable(b[k] ?? null));
};

/** Set resources back; `written` then says what was there, so that undoSolution can bring it back. */
export async function setBack(api: SolutionApi, targets: Target[], written: Written[], project: string): Promise<void> {
  // Definitions first, then deletions (a service may still name the type), then the services once more: saving one
  // generates the procedures of its state, and that depends on its event handlers.
  let todo = [...targets].sort((a, b) => Number(!a.def) - Number(!b.def));
  for (let pass = 1; todo.length; pass++) {
    const again: Target[] = [];
    let error: Error | null = null;
    for (const t of todo) {
      try {
        const before = await api.get(t.kind, t.id);
        if (isAt(t, before)) continue;
        const rows = t.kind === 'types' && !t.def && before?.role === 'standard' ? (await api.records(t.id, 2000)).map((x) => editable(x)) : undefined;
        if (t.def) {
          const def = { ...copy(t.def), name: t.id };
          if (t.state) def.interface = [...(def.interface || []), ...(before?.interface || []).filter((x: any) => x.isGenerated)];
          await api.upsert(t.kind, def);
        }
        if (!t.def) await api.remove(t.kind, t.id);
        if (!written.some((w) => w.kind === t.kind && w.id === t.id)) written.push({ kind: t.kind, id: t.id, before, rows });
        // A service that had no state yet: the types generated for it go too.
        if (t.kind === 'services' && t.def && !t.state)
          for (const k of STATE) if (String(before?.[k] || '').startsWith(`${t.id}.`) && !t.def[k]) again.push({ kind: 'types', id: before[k], def: null });
      } catch (e) {
        again.push(t);
        error = e as Error;
      }
    }
    if (error && pass >= 3) throw new Error(`${again.map((t) => t.id).join(', ')}: ${error.message}`);
    todo = again;
  }
  for (const t of targets.filter((x) => x.kind === 'services')) {
    const now = await api.get(t.kind, t.id);
    if (now) await api.upsert(t.kind, editable(now, t.kind));
  }
  const gone = new Set(targets.filter((t) => !t.def).map((t) => projectRef(t.kind, t.id)));
  const p = gone.size ? await api.get('projects', project) : null;
  const keep = (p?.resources || []).filter((x: any) => !gone.has(x.resourceReference));
  if (p && keep.length < p.resources.length) await api.upsert('projects', { ...editable(p, 'projects'), resources: keep });
}

/** The server checks of a lesson: what its finished work looks like. UI conditions are left out. */
export function outcomes(lesson: Lesson): { stepId: string; check: ResourceCheck; want: boolean }[] {
  const of = (c: Condition) => (c.resource ? [{ check: c.resource, want: true }] : c.not?.resource ? [{ check: c.not.resource, want: false }] : []);
  return lesson.steps.filter((s) => s.outcome !== false).flatMap((s) => (s.verify || []).flatMap(of).map((x) => ({ stepId: s.id, ...x })));
}

/** What is wrong with one server check for this object, or null when it holds. */
export function unmet(obj: any | null, check: ResourceCheck, want: boolean, vars: Record<string, string>): string | null {
  const bad = obj ? Object.entries(check.expect || {}).find(([p, w]) => !satisfies(getPath(obj, expand(p, vars)), w, vars)) : undefined;
  if (!want) return obj && !bad ? `${check.id} should not be there` : null;
  if (!obj) return `${check.id} is missing`;
  return bad ? `${check.id}: ${bad[0]} is ${JSON.stringify(getPath(obj, bad[0]))?.slice(0, 80) ?? 'missing'}` : null;
}

/** The lessons whose finished work is not on the server, in order, each with the first thing that is missing. */
export async function unfinished(api: Pick<SolutionApi, 'get'>, lessons: Lesson[], vars: Record<string, string>): Promise<{ lesson: Lesson; stepId: string; why: string }[]> {
  const cache = new Map<string, any>();
  const out: { lesson: Lesson; stepId: string; why: string }[] = [];
  for (const lesson of lessons)
    for (const { stepId, check: raw, want } of outcomes(lesson)) {
      const check = { ...raw, id: expand(raw.id, vars) }; // a lab in the learner's own package names it ${learnerPkg}
      const ns = check.ns ? expand(check.ns, vars) : undefined;
      const key = `${ns || ''}/${check.kind}/${check.id}`;
      if (!cache.has(key)) cache.set(key, fromNamespace(await api.get(check.kind, check.id, ns).catch((e) => (ns ? null : Promise.reject(e))), ns));
      const why = unmet(cache.get(key), check, want, vars);
      if (why) {
        out.push({ lesson, stepId, why });
        break;
      }
    }
  return out;
}
