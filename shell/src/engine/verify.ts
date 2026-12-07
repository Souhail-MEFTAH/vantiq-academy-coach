/**
 * Condition evaluation for lesson steps. UI conditions are read from the sensor state (cheap, every tick);
 * resource conditions query the platform with the learner's session and are throttled.
 */
import type { Condition, ResourceCheck } from '../types';
import type { Locator } from '../bridge/locator';
import type { Sensor } from '../bridge/sensor';
import type { Platform } from '../bridge/platform';

export interface EvalContext {
  locator: Locator;
  sensor: Sensor;
  platform: Platform;
  vars: Record<string, string>;
  clicks: Set<string>; // anchors clicked since the step started
  watched: Set<string>; // videos finished since the step started
}

export function expand(text: string, vars: Record<string, string>): string {
  return text.replace(/\$\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `\${${k}}`));
}

/** Split a path on dots that are outside [ ] (filter values may contain dots, e.g. resource names). */
function segments(path: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (const ch of path) {
    if (ch === '[') depth++;
    if (ch === ']') depth--;
    if (ch === '.' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/** Dotted path; `list[key=value]` selects the first array element whose `key` (itself a path) equals `value`. */
export function getPath(obj: any, path: string): unknown {
  let cur = obj;
  for (const seg of segments(path)) {
    if (cur == null) return undefined;
    const m = seg.match(/^([^[]*)\[([^=\]]+)=([^\]]*)\]$/);
    if (m) {
      const list = m[1] ? cur[m[1]] : cur;
      if (!Array.isArray(list)) return undefined;
      cur = list.find((x) => x && String(getPath(x, m[2])) === m[3]);
    } else cur = cur[seg];
  }
  return cur;
}

function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase();
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Does `got` satisfy the authored expectation `want`? */
export function satisfies(got: unknown, want: unknown, vars: Record<string, string>): boolean {
  if (typeof want === 'string') {
    if (want === '*') return got !== undefined && got !== null;
    if (want === '!') return got === undefined || got === null;
    return same(got, expand(want, vars));
  }
  if (want && typeof want === 'object' && !Array.isArray(want)) {
    const w = want as Record<string, unknown>;
    if ('contains' in w) {
      const x = typeof w.contains === 'string' ? expand(w.contains, vars) : w.contains;
      if (Array.isArray(got)) return got.some((g) => same(g, x));
      if (typeof got === 'string') return typeof x === 'string' && got.toLowerCase().includes(x.toLowerCase());
      return false;
    }
    if ('matches' in w) {
      if (got === undefined) return false;
      const res = Array.isArray(w.matches) ? w.matches : [w.matches];
      const text = typeof got === 'string' ? got : JSON.stringify(got);
      return res.every((r) => new RegExp(expand(String(r), vars), 'i').test(text));
    }
    if ('minItems' in w) {
      const n = Array.isArray(got) ? got.length : got && typeof got === 'object' ? Object.keys(got).length : 0;
      return n >= Number(w.minItems);
    }
  }
  return same(got, want);
}

/** What the server returned for another namespace really is from there (a token can fall back to its own namespace). */
export function fromNamespace<T>(value: T, ns?: string): T | null {
  const own = (value as { ars_namespace?: string } | null)?.ars_namespace;
  return ns && value && own && own !== ns ? null : value;
}

/** Cache of platform lookups so several ticks do not each hit the server. */
const cache = new Map<string, { at: number; value: any }>();
const TTL = 1800;

async function fetchResource(ctx: EvalContext, check: ResourceCheck, fresh: boolean): Promise<any | null> {
  const id = expand(check.id, ctx.vars);
  const ns = check.ns ? expand(check.ns, ctx.vars) : undefined;
  const key = `${ns || ''}/${check.kind}/${id}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.value;
  // A namespace the learner has not made yet answers with an error: that is "not there".
  const value = fromNamespace(await ctx.platform.get(check.kind, id, ns).catch((e) => (ns ? null : Promise.reject(e))), ns);
  cache.set(key, { at: Date.now(), value });
  return value;
}

export function invalidateResources(): void {
  cache.clear();
}

async function resourceHolds(ctx: EvalContext, check: ResourceCheck, fresh: boolean): Promise<boolean> {
  const obj = await fetchResource(ctx, check, fresh);
  if (!obj) return false;
  for (const [path, want] of Object.entries(check.expect || {})) {
    if (!satisfies(getPath(obj, expand(path, ctx.vars)), want, ctx.vars)) return false;
  }
  return true;
}

export function hasResourceCheck(c: Condition): boolean {
  if (c.resource || c.records) return true;
  if (c.not) return hasResourceCheck(c.not);
  if (c.any) return c.any.some(hasResourceCheck);
  return false;
}

export async function holds(c: Condition, ctx: EvalContext, fresh = false): Promise<boolean> {
  const s = ctx.sensor.state;
  if (c.menuOpen !== undefined && !s.menus.includes(c.menuOpen)) return false;
  if (c.modalOpen !== undefined && !s.modals.includes(c.modalOpen)) return false;
  if (c.modalClosed !== undefined && s.modals.includes(c.modalClosed)) return false;
  if (c.anchorVisible !== undefined && !ctx.locator.visible(expand(c.anchorVisible, ctx.vars))) return false;
  if (c.filled !== undefined) {
    const el = ctx.locator.resolve(expand(c.filled, ctx.vars)) as HTMLInputElement | null;
    if (!el || !ctx.locator.visible(expand(c.filled, ctx.vars)) || !String(el.value ?? '').trim()) return false;
  }
  if (c.projectOpen !== undefined && (typeof c.projectOpen === 'string' ? s.project !== expand(c.projectOpen, ctx.vars) : !!s.project !== c.projectOpen)) return false;
  if (c.active !== undefined && s.active !== expand(c.active, ctx.vars)) return false;
  if (c.saved !== undefined && s.unsaved.includes(expand(c.saved, ctx.vars))) return false;
  if (c.handler !== undefined) {
    const h = ctx.sensor.handler(expand(c.handler.id, ctx.vars));
    if (!h) return false;
    for (const [path, want] of Object.entries(c.handler.expect || {})) if (!satisfies(getPath(h, path), want, ctx.vars)) return false;
  }
  if (c.namespace !== undefined && s.namespace !== expand(c.namespace, ctx.vars)) return false;
  if (c.paneOpen !== undefined) {
    const want = expand(c.paneOpen, ctx.vars).toLowerCase();
    if (!s.panes.some((p) => p.toLowerCase().includes(want))) return false;
  }
  if (c.treeHas !== undefined && !ctx.sensor.treeText().toLowerCase().includes(expand(c.treeHas, ctx.vars).toLowerCase())) return false;
  if (c.clicked !== undefined && !ctx.clicks.has(c.clicked)) return false;
  if (c.watched !== undefined && !ctx.watched.has(c.watched)) return false;
  if (c.any !== undefined) {
    let one = false;
    for (const sub of c.any) if (await holds(sub, ctx, fresh)) one = true;
    if (!one) return false;
  }
  if (c.not !== undefined && (await holds(c.not, ctx, fresh))) return false;
  if (c.resource !== undefined && !(await resourceHolds(ctx, c.resource, fresh))) return false;
  if (c.records !== undefined) {
    const { where, max, ns } = c.records;
    const min = c.records.min ?? (max === undefined ? 1 : 0);
    // A type that is not there yet has no records, and asking for them is an error: that never counts as "none left".
    const other = ns ? expand(ns, ctx.vars) : undefined;
    const n = await ctx.platform.records(expand(c.records.type, ctx.vars), Math.max(min, (max ?? -1) + 1), other, where && JSON.parse(expand(JSON.stringify(where), ctx.vars)), ['ars_namespace']).then((x) => x.filter((r) => fromNamespace(r, other)).length, () => -1);
    if (n < min || (max !== undefined && n > max)) return false;
  }
  return true;
}
