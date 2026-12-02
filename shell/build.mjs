#!/usr/bin/env node
/**
 * Build the Coach Shell into one self-contained HTML file: dist/coach.html.
 *
 * 1. Compile content/ (UI map, tracks, lessons; YAML) into shell/src/generated/content.json and
 *    validate every reference (anchors, lessons, condition keys).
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
const uiDoc = readYaml(path.join(CONTENT, 'ui-map', 'ide.yaml'));
const uiMap = {};
for (const [id, a] of Object.entries(uiDoc.anchors || {})) {
  if (!Array.isArray(a.find) || !a.find.length) err(`ui-map ${id}`, 'needs at least one find strategy');
  for (const s of a.find || []) {
    const keys = Object.keys(s).filter((k) => !['within', 'inModal', 'named'].includes(k));
    if (keys.length !== 1) err(`ui-map ${id}`, `each strategy needs exactly one of id/vnClick/ngClick/ngModel/css/modal/ctxKey, got ${JSON.stringify(s)}`);
    if (s.css && /:contains|text\(/.test(s.css)) err(`ui-map ${id}`, 'css strategies may not match on text');
    if (s.named && !s.css) err(`ui-map ${id}`, '"named" only works together with "css"');
    if (s.within && s.within.includes('FLEXGRID')) err(`ui-map ${id}`, 'use within: "@workspace" (the pane area differs per layout)');
  }
  uiMap[id] = { id, ...a };
}
for (const [id, a] of Object.entries(uiMap)) if (a.parent && !uiMap[a.parent]) err(`ui-map ${id}`, `unknown parent ${a.parent}`);
const takesArg = (base) => !!uiMap[base]?.find.some((s) => s.named === '$1');

const tracksDoc = readYaml(path.join(CONTENT, 'tracks.yaml'));
const lessons = [];
const lessonDir = path.join(CONTENT, 'lessons');
for (const dir of fs.readdirSync(lessonDir)) {
  const full = path.join(lessonDir, dir);
  if (!fs.statSync(full).isDirectory()) continue;
  for (const f of fs.readdirSync(full).filter((x) => x.endsWith('.yaml')).sort()) lessons.push({ ...readYaml(path.join(full, f)), _file: `${dir}/${f}` });
}

const CONDITION_KEYS = new Set(['menuOpen', 'modalOpen', 'modalClosed', 'anchorVisible', 'projectOpen', 'paneOpen', 'treeHas', 'namespace', 'clicked', 'resource', 'not', 'any']);
const ACTION_TYPES = new Set(['highlight', 'callout', 'click', 'fill', 'openResource', 'proposeChange']);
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
  anchorRef(where, c.clicked);
  if (c.menuOpen && !uiMap[c.menuOpen]?.menu) err(where, `menuOpen target ${c.menuOpen} has no menu`);
  if (c.resource && (!c.resource.kind || !c.resource.id)) err(where, 'resource needs kind and id');
  if (c.not) checkCondition(where, c.not);
  for (const s of c.any || []) checkCondition(where, s);
}

const ids = new Set();
for (const l of lessons) {
  const where = `lesson ${l._file}`;
  if (!l.id || !l.title || !l.summary || !Array.isArray(l.steps)) err(where, 'needs id, title, summary and steps');
  if (ids.has(l.id)) err(where, `duplicate lesson id ${l.id}`);
  ids.add(l.id);
  const stepIds = new Set();
  for (const [i, s] of (l.steps || []).entries()) {
    const sw = `${where} step ${i + 1} (${s.id})`;
    if (!s.id || !s.text) err(sw, 'needs id and text');
    if (stepIds.has(s.id)) err(sw, 'duplicate step id');
    stepIds.add(s.id);
    anchorRef(sw, s.anchor);
    for (const c of s.verify || []) checkCondition(sw, c);
    if (s.when) checkCondition(sw, s.when);
    for (const a of s.demo || []) {
      if (!ACTION_TYPES.has(a.type)) err(sw, `unknown demo action ${a.type}`);
      if (a.type === 'openResource' && (!a.resource || !a.id)) err(sw, 'openResource needs resource and id');
      anchorRef(sw, a.target);
    }
    for (const m of (s.text || '').matchAll(/\{\{label:([\w.-]+)\}\}/g)) anchorRef(sw, m[1]);
    for (const hnt of s.hints || []) for (const m of hnt.matchAll(/\{\{label:([\w.-]+)\}\}/g)) anchorRef(sw, m[1]);
  }
  delete l._file;
}
for (const t of tracksDoc.tracks || []) for (const id of t.lessons) if (!ids.has(id)) err(`track ${t.id}`, `unknown lesson ${id}`);

if (errors.length) {
  console.error(`Content has ${errors.length} problem(s):\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
const builtAt = new Date().toISOString();
const content = { version: `${pkg.version}+${builtAt.slice(0, 16).replace(/[-:T]/g, '')}`, builtAt, ide: uiDoc.ide || '', uiMap, tracks: tracksDoc.tracks, lessons };
fs.mkdirSync(GEN, { recursive: true });
fs.writeFileSync(path.join(GEN, 'content.json'), JSON.stringify(content, null, 1));
console.log(`  ✓ content: ${Object.keys(uiMap).length} anchors, ${lessons.length} lessons, ${lessons.reduce((n, l) => n + l.steps.length, 0)} steps`);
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
const sha = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const tpl = fs.readFileSync(path.join(HERE, 'index.html'), 'utf8');
const html = tpl
  .replace('__SCRIPT_HASH__', sha(js))
  .replace('__STYLE_HASH__', sha(css))
  .replace('<style>__STYLE__</style>', () => `<style>${css}</style>`)
  .replace('<script>__SCRIPT__</script>', () => `<script>${js}</script>`);
fs.mkdirSync(DIST, { recursive: true });
fs.writeFileSync(path.join(DIST, 'coach.html'), html);
console.log(`  ✓ dist/coach.html ${(html.length / 1024).toFixed(1)} KB (version ${content.version})`);
