#!/usr/bin/env node
/**
 * Build the Coach Shell into one self-contained HTML file: dist/coach.html.
 *
 * 1. Compile content/ (UI map, courses, labs and their sections; YAML) into shell/src/generated/content.json and
 *    validate every reference (anchors, sections, condition keys).
 * 2. Bundle shell/src/main.ts with esbuild (IIFE, minified).
 * 3. Inline CSS and JS into shell/index.html with a strict CSP that allows exactly those two blocks (sha256).
 *
 *   node shell/build.mjs            build
 *   node shell/build.mjs --check    validate content only
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import * as esbuild from 'esbuild';
import { loadContent, loadUiMap } from '../tools/content.mjs';
import { LANGS, buildPack, uiSources } from '../tools/i18n.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CONTENT = path.join(ROOT, 'content');
const GEN = path.join(HERE, 'src', 'generated');
const DIST = path.join(ROOT, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const errors = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);
const readYaml = (p) => yaml.load(fs.readFileSync(p, 'utf8'));

// ---------- content ----------
const uiDoc = loadUiMap(err);
const uiMap = {};
for (const [id, a] of Object.entries(uiDoc.anchors || {})) {
  if (!Array.isArray(a.find) || !a.find.length) err(`ui-map ${id}`, 'needs at least one find strategy');
  for (const s of a.find || []) {
    const keys = Object.keys(s).filter((k) => !['within', 'inModal', 'named', 'last', 'fromEnd', 'rowOf', 'ofNode', 'linkOf'].includes(k));
    if (keys.length !== 1) err(`ui-map ${id}`, `each strategy needs exactly one of id/vnClick/ngClick/ngModel/css/modal/ctxKey, got ${JSON.stringify(s)}`);
    if (s.css && /:contains|text\(/.test(s.css)) err(`ui-map ${id}`, 'css strategies may not match on text');
    if (s.named && !s.css) err(`ui-map ${id}`, '"named" only works together with "css"');
    if (s.within && s.within.includes('FLEXGRID')) err(`ui-map ${id}`, 'use within: "@workspace" (the pane area differs per layout)');
  }
  uiMap[id] = { id, ...a };
}
for (const [id, a] of Object.entries(uiMap)) if (a.parent && !uiMap[a.parent]) err(`ui-map ${id}`, `unknown parent ${a.parent}`);
const takesArg = (base) => !!uiMap[base]?.find.some((s) => s.named === '$1' || s.rowOf === '$1' || s.ofNode === '$1' || s.linkOf === '$1' || s.id === '$1' || (s.css || '').includes('$1'));

const { start, paths, courses, labs, lessons, solutions, videoCodes } = loadContent(err);

const CONDITION_KEYS = new Set(['menuOpen', 'modalOpen', 'modalClosed', 'anchorVisible', 'filled', 'projectOpen', 'paneOpen', 'treeHas', 'namespace', 'clicked', 'resource', 'handler', 'active', 'saved', 'watched', 'records', 'not', 'any']);
const ACTION_TYPES = new Set(['highlight', 'callout', 'click', 'fill', 'openResource', 'proposeChange', 'drag', 'upload', 'pause']);
const anchorRef = (where, id) => {
  if (id === undefined) return;
  const i = id.indexOf(':');
  if (i >= 0) {
    if (!takesArg(id.slice(0, i))) err(where, `anchor "${id.slice(0, i)}" does not take an argument (in "${id}")`);
  } else if (!uiMap[id]) err(where, `unknown anchor "${id}"`);
  else if (takesArg(id)) err(where, `anchor "${id}" needs an argument, e.g. "${id}:Name"`);
};
function checkCondition(where, c) {
  for (const k of Object.keys(c)) if (!CONDITION_KEYS.has(k)) err(where, `unknown condition "${k}"`);
  anchorRef(where, c.menuOpen);
  anchorRef(where, c.anchorVisible);
  anchorRef(where, c.filled);
  anchorRef(where, c.clicked);
  if (c.menuOpen && !uiMap[c.menuOpen]?.menu) err(where, `menuOpen target ${c.menuOpen} has no menu`);
  if (c.resource && (!c.resource.kind || !c.resource.id)) err(where, 'resource needs kind and id');
  if (c.handler && !c.handler.id) err(where, 'handler needs an id');
  if (c.records && !(c.records.type && (c.records.min > 0 || c.records.max >= 0 || c.records.where))) err(where, 'records needs type, and min, max or where');
  for (const k of ['active', 'saved']) if (c[k] !== undefined && !/^[a-z]+\/[\w.${}]+$/.test(c[k])) err(where, `${k} must be "kind/id"`);
  if (c.not) checkCondition(where, c.not);
  for (const s of c.any || []) checkCondition(where, s);
}

/** Demo entries are actions, or { when, do, doOnly? } groups that only run while the condition holds. */
function checkDemo(where, list) {
  for (const a of list || []) {
    if (a.do) {
      const extra = Object.keys(a).filter((k) => !['when', 'do', 'doOnly'].includes(k));
      if (!a.when || extra.length || (a.doOnly !== undefined && a.doOnly !== true)) err(where, 'a demo group has "when" and "do", and may have "doOnly: true"');
      else checkCondition(where, a.when);
      checkDemo(where, a.do);
      continue;
    }
    if (!ACTION_TYPES.has(a.type)) err(where, `unknown demo action ${a.type}`);
    if (a.type === 'openResource' && (!a.resource || !a.id)) err(where, 'openResource needs resource and id');
    if (a.type === 'drag' && (!a.target || !a.to)) err(where, 'drag needs target and to');
    if (a.right && a.type !== 'click') err(where, 'right is for click');
    if (a.shift && a.type !== 'click') err(where, 'shift is for click');
    if (a.double && a.type !== 'click') err(where, 'double is for click');
    if (a.append && a.type !== 'fill') err(where, 'append is for fill');
    anchorRef(where, a.target);
    anchorRef(where, a.to);
  }
}

const ids = new Set();
for (const l of lessons) {
  const where = `section ${l.id}`;
  if (!l.id || !l.title || !l.summary || !Array.isArray(l.steps)) err(where, 'needs id, title, summary and steps');
  if (!l.minutes) err(where, 'needs minutes (a lab shows how long it takes)');
  if (ids.has(l.id)) err(where, `duplicate section id ${l.id}`);
  ids.add(l.id);
  const stepIds = new Set();
  for (const [i, s] of (l.steps || []).entries()) {
    const sw = `${where} step ${i + 1} (${s.id})`;
    if (!s.id || !(s.text || s.video)) err(sw, 'needs id and text');
    if (stepIds.has(s.id)) err(sw, 'duplicate step id');
    stepIds.add(s.id);
    for (const a of Array.isArray(s.anchor) ? s.anchor : [s.anchor]) anchorRef(sw, a);
    for (const c of s.verify || []) checkCondition(sw, c);
    if (s.when) checkCondition(sw, s.when);
    if (s.already) checkCondition(sw, s.already);
    checkDemo(sw, s.demo);
    if (s.file && !(s.file.name && Array.isArray(s.file.rows))) err(sw, 'file needs name and rows');
    // The coach writes this without a solution's preview, so only into the learner's own package (or the lab's shared
    // project's), and only new things.
    const shared = labs.find((x) => x.sections.includes(l.id))?.project?.package;
    for (const op of s.provide || []) {
      // Topics are called /package/name, documents package/name or public/package/name.
      const inShared = shared && [`${shared}.`, `${shared}/`].some((p) => String(op.id).startsWith(p));
      if (!inShared && !/^(\$\{learnerPkg\}\.|\/\$\{learnerPkg\}\/|(public\/)?\$\{learnerPkg\}\/)/.test(op.id || '')) err(sw, `provide: ${op.id} is not in \${learnerPkg}`);
      if (!(op.kind === 'records' || op.kind === 'entries' ? Array.isArray(op.rows) : op.create)) err(sw, `provide: ${op.id} needs create (or rows)`);
      if (['procedures', 'rules'].includes(op.kind) && typeof op.create?.script !== 'string') err(sw, `provide: ${op.id} needs create: { script } (its VAIL)`);
      for (const k of Object.keys(op)) if (!['kind', 'id', 'create', 'rows'].includes(k)) err(sw, `provide: unknown key "${k}"`);
    }
    if (s.provide && !(s.verify || []).length) err(sw, 'provide needs a verify that says when it is there');
    // Only for tools/own-labs.mjs: not part of the page.
    for (const p of s.proof || []) if (!(p.run && (p.gives || p.real)) && !(p.kind && p.id && p.set) && !(p.widget && p.of && p.set) && !(p.skill && p.of) && !(p.entries && p.data) && !(p.publish && p.with) && !(p.generator && ['run', 'stop', undefined].includes(p.op)) && !p.test && !(p.pause > 0)) err(sw, 'a proof is { run, with, answers, gives or real }, { publish, with, on, answers, hears or real }, { kind, id, set }, { widget, of, set }, { skill, of, examples }, { entries, data }, { generator, op: run|stop, wait }, { test } or { pause: seconds }');
    delete s.proof;
    for (const m of (s.text || '').matchAll(/\{\{label:([\w.-]+)\}\}/g)) anchorRef(sw, m[1]);
    for (const hnt of s.hints || []) {
      if (typeof hnt !== 'string') {
        err(sw, 'every hint must be text (quote a hint that starts with { or contains ": ")');
        continue;
      }
      for (const m of hnt.matchAll(/\{\{label:([\w.-]+)\}\}/g)) anchorRef(sw, m[1]);
    }
  }
}
for (const lab of labs) {
  for (const id of lab.needs || []) {
    const n = labs.find((x) => x.id === id);
    if (!n || n === lab || !n.sections.length) err(`lab ${lab.id}`, `needs ${id}: that must be another lab with sections`);
    if (n?.project && lab.project) err(`lab ${lab.id}`, `needs ${id}: a lab of a shared project builds on the earlier ones by itself`);
  }
  for (const ns of lab.namespaces || []) if (typeof ns !== 'string' || !/^[\w${}]+$/.test(ns) || !ns.includes('${learnerTag}')) err(`lab ${lab.id}`, `namespaces: "${ns}" must be a namespace name made with \${learnerTag}, so that learners do not collide`);
  if (!lab.project) continue;
  const where = `lab ${lab.id}`;
  // "Reset all labs" deletes everything in this package: it must be a specific one, and never the coach's own.
  if (!lab.project.name || !/^\w+(\.\w+){2,}$/.test(lab.project.package || '')) err(where, 'project needs a name and a package with at least three parts');
  if (/^com\.vantiq\.academy\b/.test(lab.project.package || '') || lab.project.name === 'VantiqAcademy') err(where, "project must not be the coach's own");
}

// Known-good end states per section (content/labs/<lab>/solution.json), for "Finish this section for me" and "Catch me up".
const OP_KEYS = new Set(['kind', 'id', 'create', 'put', 'merge', 'unset', 'removeNodes', 'resave', 'rows']);
for (const a of labs) for (const b of labs) if (a.project && b.project && a.project.name === b.project.name && a.project.package !== b.project.package) err(`lab ${a.id}`, `${a.project.name} has another package in lab ${b.id}`);
for (const [id, s] of Object.entries(solutions)) {
  const where = `solution ${id}`;
  const lab = labs.find((x) => x.sections.includes(id));
  if (!lab) err(where, 'unknown section');
  else if (!lab.project) err(where, 'its lab has no shared project');
  else for (const op of s.ops) if (!op.id.startsWith(`${lab.project.package}.`) && !op.id.startsWith(`${lab.project.package}/`) && !(op.kind === 'projects' && op.id === lab.project.name)) err(where, `${op.id} is outside the lab's project`);
  for (const op of s.ops) for (const k of Object.keys(op)) if (!OP_KEYS.has(k)) err(where, `unknown key "${k}"`);
}
// A section in a shared project that checks saved resources must be recoverable, or a learner can get stuck in it.
const hasResource = (c) => !!(c.resource || (c.not && hasResource(c.not)) || (c.any || []).some(hasResource));
for (const lab of labs)
  if (lab.project) for (const id of lab.sections) if (!solutions[id] && lessons.find((l) => l.id === id)?.steps.some((s) => s.outcome !== false && (s.verify || []).some(hasResource))) err(`section ${id}`, 'has server checks but no solution');

if (errors.length) {
  console.error(`Content has ${errors.length} problem(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
if (lessons.some((l) => JSON.stringify(l).match(new RegExp(Object.values(videoCodes).join('|') || '^$')))) {
  console.error('A private video code would end up in the public page.');
  process.exit(1);
}
const builtAt = new Date().toISOString();
const content = { version: `${pkg.version}+${builtAt.slice(0, 16).replace(/[-:T]/g, '')}`, builtAt, ide: uiDoc.ide || '', uiMap, start, paths, courses, labs, lessons, solutions };
fs.mkdirSync(GEN, { recursive: true });
fs.writeFileSync(path.join(GEN, 'content.json'), JSON.stringify(content, null, 1));
console.log(`  ✓ content: ${Object.keys(uiMap).length} anchors, ${labs.length} labs, ${lessons.length} sections, ${lessons.reduce((n, l) => n + l.steps.length, 0)} steps, ${Object.keys(solutions).length} solutions`);
if (process.argv.includes('--check')) process.exit(0);

// ---------- bundle ----------
const result = await esbuild.build({
  entryPoints: [path.join(HERE, 'src', 'main.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: true,
  write: false,
  legalComments: 'none',
  logLevel: 'warning',
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
// Browsers hash inline blocks after turning CRLF into LF, so hash (and inline) the LF form whatever the editor saved.
const css = fs.readFileSync(path.join(HERE, 'src', 'styles.css'), 'utf8').replace(/\r\n?/g, '\n');
// Two @keyframes with one name: the later one silently replaces the earlier (the spotlight once flashed this way).
const keyframes = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);
const repeated = keyframes.filter((k, i) => keyframes.indexOf(k) !== i);
if (repeated.length) {
  console.error(`styles.css defines @keyframes twice: ${repeated.join(', ')}`);
  process.exit(1);
}
const sha = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const tpl = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8');
const html = tpl
  .replace('__SCRIPT_HASH__', sha(js))
  .replace('__STYLE_HASH__', sha(css))
  .replace('<style>__STYLE__</style>', () => `<style>${css}</style>`)
  .replace('<script>__SCRIPT__</script>', () => `<script>${js}</script>`);
fs.mkdirSync(DIST, { recursive: true });
fs.writeFileSync(path.join(DIST, 'coach.html'), html);
// Not part of the page: it is public, and these codes are what keeps the unlisted videos unlisted.
fs.writeFileSync(path.join(DIST, 'video-codes.json'), JSON.stringify(videoCodes));
console.log(`  ✓ dist/coach.html ${(html.length / 1024).toFixed(1)} KB (version ${content.version})`);

// ---------- language packs ----------
// The page loads dist/lang-<lang>.json (deployed next to it) when the learner reads it in that language.
const { problems: trProblems } = uiSources();
if (trProblems.length) {
  console.error(`The page's text cannot all be translated:\n  ${trProblems.join('\n  ')}`);
  process.exit(1);
}
for (const lang of LANGS) {
  const r = await buildPack(lang, content, content.version);
  fs.writeFileSync(path.join(DIST, `lang-${lang}.json`), JSON.stringify(r.pack));
  const pct = (a) => `${Math.floor((a[0] / (a[1] || 1)) * 100)}%`;
  console.log(`  ✓ dist/lang-${lang}.json: page ${r.ui[0]} of ${r.ui[1]} (${pct(r.ui)}), training ${r.text[0]} of ${r.text[1]} texts (${pct(r.text)}) translated`);
}
