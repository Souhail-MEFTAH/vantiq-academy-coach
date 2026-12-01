#!/usr/bin/env node
/**
 * Drift check: do the UI map's anchors still exist in a Vantiq server's IDE build?
 *
 *   node tools/drift.mjs [https://server]      (default: the server in .mcp.json)
 *
 * Reads only public, unauthenticated IDE files: /ui/ide/index.html, /ui/ide/main-min.js and every
 * template main-min.js references. Each find strategy is reduced to the literal tokens it relies on
 * (an id, a vn-click/ng-model expression, a dialog template, a context-menu key, the ids and
 * attribute values inside a CSS selector) and each token is searched for in those files.
 *
 * A miss means the anchor probably broke in that build. Anchors marked optional are reported but do
 * not fail the run. Exit code 1 when a required anchor is missing.
 */
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import * as v from './vantiq.mjs';

const base = (process.argv[2] || v.VANTIQ_URL || 'https://dev.vantiq.com').replace(/\/$/, '');
const uiMap = yaml.load(fs.readFileSync(path.join(v.REPO_ROOT, 'content', 'ui-map', 'ide.yaml'), 'utf8'));

async function text(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return { body: await r.text(), version: r.headers.get('x-server-version') };
}

const index = await text(`${base}/ui/ide/index.html`);
const main = await text(`${base}/ui/ide/main-min.js`);
// Dialog templates live under ide/templates and cmn/templates; bootbox (alerts, confirms) is a library.
const tplPaths = [
  ...new Set([...main.body.matchAll(/["'](\.\.\/(?:ide|cmn)\/templates\/[^"'?]+\.html)/g)].map((m) => m[1].replace('../', '/ui/'))),
  '/ui/lib/bootbox/bootbox.min.js',
];
const templates = [];
let next = 0;
await Promise.all(
  Array.from({ length: 8 }, async () => {
    while (next < tplPaths.length) {
      const p = tplPaths[next++];
      try {
        templates.push((await text(`${base}${p}`)).body);
      } catch {
        /* a template that 404s simply contributes nothing */
      }
    }
  }),
);
const markup = [index.body, ...templates].join('\n');
const js = main.body;
const corpus = `${markup}\n${js}`;

/**
 * Some ids are assembled at runtime, e.g. id="{{ieh.prefix}}ImplementHeader" with prefix
 * "sourceEventHandlers". Accept a token when it splits at a camelCase boundary into two parts that both
 * occur. Weaker than an exact match, so such anchors are worth a live look after an IDE upgrade.
 */
function present(token) {
  if (corpus.includes(token)) return true;
  for (let i = 1; i < token.length; i++) {
    if (/[A-Z]/.test(token[i]) && corpus.includes(token.slice(0, i)) && corpus.includes(token.slice(i))) return true;
  }
  return false;
}

/** The literal tokens a strategy depends on, each with where it must appear. */
function tokens(s) {
  const t = [];
  if (s.id) t.push({ what: `id ${s.id}`, test: () => corpus.includes(`"${s.id}"`) || corpus.includes(`'${s.id}'`) || corpus.includes(`id=${s.id}`) });
  if (s.vnClick) t.push({ what: `vn-click ${s.vnClick}`, test: () => corpus.includes(s.vnClick) });
  if (s.ngClick) t.push({ what: `ng-click ${s.ngClick}`, test: () => corpus.includes(s.ngClick) });
  if (s.ngModel) t.push({ what: `ng-model ${s.ngModel}`, test: () => corpus.includes(`ng-model="${s.ngModel}"`) || js.includes(s.ngModel) });
  if (s.modal && s.modal !== 'bootbox') t.push({ what: `dialog ${s.modal}`, test: () => new RegExp(`<!--\\s*${s.modal.replace(/\./g, '\\.')}\\s*-->`).test(markup) });
  if (s.inModal && s.inModal !== 'bootbox') t.push({ what: `dialog ${s.inModal}`, test: () => new RegExp(`<!--\\s*${s.inModal.replace(/\./g, '\\.')}\\s*-->`).test(markup) });
  if (s.ctxKey) t.push({ what: `context-menu key ${s.ctxKey}`, test: () => js.includes(`${s.ctxKey}:{`) || js.includes(`"${s.ctxKey}"`) });
  if (s.css) {
    for (const m of s.css.matchAll(/#([\w-]+)/g)) t.push({ what: `css id ${m[1]}`, test: () => corpus.includes(m[1]) });
    for (const m of s.css.matchAll(/\[([\w-]+)[\^*$]?=['"]?([^'"\]]+)['"]?\]/g)) t.push({ what: `css ${m[1]}=${m[2]}`, test: () => present(m[2]) });
    for (const m of s.css.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)) t.push({ what: `css class ${m[1]}`, test: () => corpus.includes(m[1]) });
  }
  return t;
}

let missingRequired = 0;
let missingOptional = 0;
let checked = 0;
for (const [id, a] of Object.entries(uiMap.anchors)) {
  // An anchor survives if any of its strategies still has all its tokens.
  const results = a.find.map((s) => tokens(s).filter((t) => !t.test()).map((t) => t.what));
  const ok = results.some((miss) => miss.length === 0);
  checked++;
  if (!ok) {
    if (a.optional) missingOptional++;
    else missingRequired++;
    console.log(`  ${a.optional ? '○' : '✗'} ${id}: missing ${[...new Set(results.flat())].join(', ')}`);
  }
}
console.log(`\n  ${base} (IDE ${index.version || '?'}, map authored for ${uiMap.ide}): ${templates.length} templates scanned, ${checked} anchors checked`);
console.log(`  ${missingRequired ? '✗' : '✓'} ${missingRequired} required anchors missing, ${missingOptional} optional`);
process.exitCode = missingRequired ? 1 : 0;
