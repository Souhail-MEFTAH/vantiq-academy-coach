/**
 * Co-pilot policy: which coach actions may run, and which resource changes may be proposed.
 * Mirrors com.vantiq.academy.Coach.policy on the server (tools/test-policy.mjs runs the same cases
 * against both). Pure functions: no DOM, no network.
 */
import type { UiAction } from '../types';

export type CoachMode = 'guide' | 'demonstrate' | 'copilot';

export const WRITE_KINDS = ['procedures', 'services', 'types', 'sources', 'collaborationtypes', 'clients', 'designmodels', 'rules'] as const;
export const OPS = ['create', 'update', 'delete'] as const;
const KIT_PREFIX = 'com.vantiq.academy.';
const MAX_PROPOSALS = 2;

export interface Dropped extends UiAction {
  droppedBecause: string;
}

export function allowedTypes(mode: CoachMode, assist?: string): string[] {
  if (assist === 'none') return ['highlight', 'callout'];
  if (mode === 'demonstrate') return ['highlight', 'callout', 'click', 'fill', 'openResource'];
  if (mode === 'copilot') return ['highlight', 'callout', 'click', 'fill', 'openResource', 'proposeChange'];
  return ['highlight', 'callout'];
}

/** True when `id` matches one of the scope patterns: an exact name, or `prefix.*`. */
export function inScope(id: string, scope: readonly string[]): boolean {
  return scope.some((p) => typeof p === 'string' && (p.endsWith('.*') ? id.startsWith(p.slice(0, -1)) : id === p));
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 200 && !id.includes('*') && !id.includes('/');
}

/** Why a single proposal is not allowed, or null when it is (ignoring the per-turn count). */
export function proposalProblem(a: UiAction, scope: readonly string[]): string | null {
  const id = a.id;
  const def = a.definition;
  const isObj = def !== null && typeof def === 'object' && !Array.isArray(def);
  if (!OPS.includes(a.op as any)) return `unknown operation ${a.op}`;
  if (!WRITE_KINDS.includes(a.resource as any)) return `resource kind ${a.resource} cannot be changed by the coach`;
  if (!validId(id)) return 'proposal has no valid id';
  if (id.startsWith(KIT_PREFIX)) return "the Academy's own resources cannot be changed";
  if (!inScope(id, scope)) return `${id} is outside what this lesson may change`;
  if (a.op === 'delete') return null;
  if (!isObj) return 'proposal has no definition';
  if (JSON.stringify(def).toLowerCase().includes('@secrets(')) return 'definition references a secret';
  if (a.resource === 'procedures') {
    const script = (def as any).script;
    if (typeof script !== 'string') return 'procedure proposal has no script';
    if (procedureNameFromScript(script) !== id) return 'the script declares a different procedure than the id';
  } else if ((def as any).name !== id) return 'definition name does not match the id';
  return null;
}

/** Screen a reply's actions. Same rules and messages as Coach.policy. */
export function screen(actions: UiAction[] | null | undefined, mode: CoachMode, assist: string | undefined, scope: readonly string[]): { kept: UiAction[]; dropped: Dropped[] } {
  const allowed = allowedTypes(mode, assist);
  const kept: UiAction[] = [];
  const dropped: Dropped[] = [];
  let proposals = 0;
  for (const a of actions || []) {
    let why: string | null = null;
    if (!a) why = 'empty action';
    else if (!allowed.includes(a.type)) why = assist === 'none' ? 'this step is an assessment' : `${a.type} is not allowed in ${mode} mode`;
    else if (a.type === 'proposeChange') {
      why = proposalProblem(a, scope);
      if (!why && proposals >= MAX_PROPOSALS) why = `at most ${MAX_PROPOSALS} proposals per turn`;
      if (!why) proposals++;
    }
    if (why) dropped.push({ ...(a || ({} as UiAction)), droppedBecause: why });
    else kept.push(a);
  }
  return { kept, dropped };
}

/**
 * The procedure's full name from its VAIL source: the first `PROCEDURE Svc.name(` outside a `//` line,
 * qualified by the `package` line. Line-based, exactly like Coach.policy on the server.
 */
export function procedureNameFromScript(script: string): string | null {
  let pkg: string | null = null;
  let declared: string | null = null;
  for (const raw of script.split('\n')) {
    const t = raw.trim();
    if (pkg === null && t.startsWith('package ')) pkg = t.substring(8).trim();
    if (declared === null && !t.startsWith('//')) {
      const p = t.indexOf('PROCEDURE ');
      if (p >= 0) {
        const rest = t.substring(p + 10);
        const paren = rest.indexOf('(');
        if (paren > 0) declared = rest.substring(0, paren).trim();
      }
    }
  }
  if (declared === null) return null;
  return pkg !== null && !declared.startsWith(`${pkg}.`) ? `${pkg}.${declared}` : declared;
}
