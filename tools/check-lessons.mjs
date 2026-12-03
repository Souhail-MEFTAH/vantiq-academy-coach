#!/usr/bin/env node
/**
 * Evaluate every lesson step's server-side checks against the namespace, with the exact verify.ts
 * code the Coach Shell runs (bundled on the fly). Shows which steps the current namespace already
 * satisfies; useful after authoring a lesson, after doing a lesson by hand, and before a release.
 *
 *   node tools/check-lessons.mjs [lessonId ...]     (needs `npm run build` first for content.json)
 *
 * UI-only conditions (menus, dialogs, canvas nodes) are reported as "ui" and not evaluated here.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as esbuild from 'esbuild';
import * as v from './vantiq.mjs';

// TUTORIAL_PKG=<package> checks a renamed copy of the tutorial instead of com.vantiq.engines (see tools/tutorial.mjs).
const raw = fs.readFileSync(path.join(v.REPO_ROOT, 'shell', 'src', 'generated', 'content.json'), 'utf8');
const copy = process.env.TUTORIAL_PKG;
const regexInJson = (pkg) => pkg.replaceAll('.', String.raw`\\.`); // a regex inside JSON text: two backslashes before each dot
const content = JSON.parse(copy ? raw.replaceAll('com.vantiq.engines', copy).replaceAll(regexInJson('com.vantiq.engines'), regexInJson(copy)) : raw);
const out = path.join(os.tmpdir(), `academy-verify-${process.pid}.mjs`);
await esbuild.build({ entryPoints: [path.join(v.REPO_ROOT, 'shell', 'src', 'engine', 'verify.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
const { getPath, satisfies, expand } = await import(`file://${out.replace(/\\/g, '/')}`);

const vars = { learnerPkg: process.env.LEARNER_PKG || 'my.app', ns: '', user: '' };
const only = process.argv.slice(2);
const cache = new Map();
async function get(kind, id) {
  const key = `${kind}/${id}`;
  if (!cache.has(key)) cache.set(key, await v.selectOne(kind, id));
  return cache.get(key);
}

async function evalResource(rc) {
  const obj = await get(rc.kind, expand(rc.id, vars));
  if (!obj) return { ok: false, why: `${rc.kind}/${expand(rc.id, vars)} missing` };
  for (const [p, want] of Object.entries(rc.expect || {})) {
    const got = getPath(obj, expand(p, vars));
    if (!satisfies(got, want, vars)) return { ok: false, why: `${p}: got ${JSON.stringify(got)?.slice(0, 80)}` };
  }
  return { ok: true };
}

async function evalCond(c) {
  if (c.resource) return evalResource(c.resource);
  if (c.not && c.not.resource) {
    const r = await evalResource(c.not.resource);
    return { ok: !r.ok, why: r.ok ? 'present' : undefined };
  }
  return { ok: null, why: 'ui' };
}

let satisfied = 0;
let pending = 0;
for (const l of content.lessons) {
  if (only.length && !only.includes(l.id)) continue;
  const lines = [];
  for (const s of l.steps) {
    const checks = (s.verify || []).filter((c) => c.resource || c.not?.resource);
    if (!checks.length) continue;
    const results = [];
    for (const c of checks) results.push(await evalCond(c));
    const ok = results.every((r) => r.ok);
    ok ? satisfied++ : pending++;
    lines.push(`    ${ok ? '✓' : '·'} ${s.id}${ok ? '' : `  (${results.filter((r) => !r.ok).map((r) => r.why).join('; ')})`}`);
  }
  if (lines.length) console.log(`  ${l.id}\n${lines.join('\n')}`);
}
console.log(`\n  ${satisfied} server checks already satisfied, ${pending} not yet (learner pkg ${vars.learnerPkg})`);
fs.rmSync(out, { force: true });
