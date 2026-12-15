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
import { loadUiMap } from './content.mjs';

const base = (process.argv[2] || v.VANTIQ_URL || 'https://dev.vantiq.com').replace(/\/$/, '');
const uiMap = loadUiMap((where, msg) => console.error(`${where}: ${msg}`));

/**
 * A public IDE file. A busy server, a dropped connection or a timeout is retried twice; a file that still cannot be read
 * is listed in `unreadable`, because the anchors in it would otherwise look missing. Only a 404 means "no such file".
 */
const unreadable = [];
async function text(url) {
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(45000) }); // a connection left hanging used to stall the check
      status = r.status;
      if (r.ok) return { body: await r.text(), version: r.headers.get('x-server-version') };
    } catch {
      /* no answer */
    }
    if (status === 404 || attempt >= 2) {
      const e = new Error(`${url} -> ${status || 'no answer'}`);
      e.status = status;
      throw e;
    }
    await new Promise((s) => setTimeout(s, 2000 * (attempt + 1)));
  }
}
/** The file's text, '' when it does not exist (404), and '' plus an entry in `unreadable` when it could not be read. */
const textOrNothing = (url) =>
  text(url).then(
    (r) => r.body,
    (e) => {
      if (e.status !== 404) unreadable.push(`${url.replace(base, '')} (${e.status || 'no answer'})`);
      return '';
    },
  );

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
      const body = await textOrNothing(`${base}${tplPaths[next++]}`);
      if (body) templates.push(body); // a template that 404s simply contributes nothing
    }
  }),
);
const markup = [index.body, ...templates].join('\n');
const js = main.body;
const corpus = `${markup}\n${js}`;
// Each dialog's own template, by the controller named in its leading comment ("AddTypePopupController.js").
const dialogs = new Map();
for (const t of templates) {
  const m = t.match(/^\s*<!--\s*([\w./-]+\.js)\s*-->/);
  if (m) dialogs.set(m[1].split('/').pop(), t);
}
/** A field that an anchor finds inside a dialog must be in that dialog's template (when the IDE has one for it). */
const inDialog = (dialog, test) => {
  const t = dialog && dialog !== 'bootbox' ? dialogs.get(dialog.split('/').pop()) : null;
  return t ? test(t) : null;
};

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
  // In a dialog, the field must be in that dialog's template: the same model name elsewhere in the IDE proves nothing
  // (1.45 replaced the New Type dialog's description field by a Markdown box, and model.description lives on in others).
  if (s.ngModel) t.push({ what: `ng-model ${s.ngModel}`, test: () => inDialog(s.inModal, (tpl) => tpl.includes(`ng-model="${s.ngModel}"`)) ?? (corpus.includes(`ng-model="${s.ngModel}"`) || js.includes(s.ngModel)) });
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

/**
 * IDE internals the shell reaches into at run time (bridge/, copilot/, panel.ts), beyond the UI map. Only names a text
 * search can confirm are here: property names survive minification, generic ones (name, key, project) prove nothing and
 * need a live look. Libraries (jQuery contextMenu, fancytree, bootbox) ship apart from main-min.js, under /ui/lib.
 */
const libPaths = [...new Set([...index.body.matchAll(/src=["']([^"']*lib\/[^"']+\.js)[^"']*["']/g)].map((m) => new URL(m[1], `${base}/ui/ide/`).pathname))];
const libs = (await Promise.all(libPaths.map((p) => textOrNothing(`${base}${p}`)))).join('\n');
const INTERNALS = [
  // Session
  ['MODELOSCOPE', 'projects, panes, opening resources'],
  ['AuthenticationService', 'the session token and namespace'],
  ['getAccessToken', 'the session token'],
  ['getNamespace', 'the namespace after a switch'],
  ['loginNamespace', 'the fallback namespace'],
  ['IDECredentials', 'the session in storage'],
  ['hasDevInOrgProfile', 'developer-only lessons'],
  // Projects and panes
  ['controllerScope', 'opening resources, the unsaved list'],
  ['newPaneFromKey', 'openResource, Show me, co-pilot pane refresh'],
  ['getKeyForProjectResource', 'pane keys of every kind'],
  ['getResourceByKey', 'the guard against opening an empty canvas over a resource'],
  ['activeDashboardPane', '@activePane anchors'],
  ['projectToolKey', 'the active condition'],
  ['projectTools', 'the unsaved list'],
  ['iconMask', 'the unsaved list'],
  ['SAVE_PANE_ICON', 'the unsaved list'],
  ['onSaveClicked', 'the unsaved list'],
  ['_hasBeenModified', 'a project save still pending'],
  ['isBlocked', 'waiting for saves'],
  ['blockList', 'waiting for saves'],
  [/\bclass Project\b/, 'pane keys (a top-level class read by name)'],
  [/\bclass DashboardPane\b/, 'the unsaved list (a top-level class read by name)'],
  // Pane keys are <tool name>/<resource>; the names come from Project.toolTypeToNameHash.
  [/ToolType\.DESIGNMODEL\]="designmodel"/, 'Design Model pane keys'],
  [/ToolType\.APP\]="app"/, 'event handler pane keys'],
  [/ToolType\.CLIENT\]="client"/, 'client pane keys'],
  [/ToolType\.SERVICE\]="services"/, 'service pane keys'],
  // Canvases and editors
  ['aiComponent', 'GenAI Builder handler checks'],
  ['initialConfigurationProperties', 'GenAI Builder handler checks'],
  ['arsCollaborationType', 'event handler checks'],
  ['contextualizedAssembly', 'event handler checks'],
  ['nodeGroup', 'canvas anchors and callout placement'],
  ['nodeLabel', 'named canvas anchors'],
  ['gePaletteObject', 'the ring without dimming on palettes'],
  // Pane DOM
  ['titleBarTextCell', 'pane titles (paneOpen, co-pilot pane lookup)'],
  ['FLEXGRID', '@workspace anchors'],
  ['TILEGRID', '@workspace anchors'],
  ['LEFTDOCK', 'docks are not panes'],
  ['BOTTOMDOCK', 'docks are not panes'],
  ['projectContentsTree', 'treeHas checks, the resource list'],
  ['paneBtnSave', 'the co-pilot unsaved-edits guard'],
  ['paneBtnClose', 'co-pilot pane refresh'],
  ['NewProjectWizardController.js', 'dismissing the first-run wizard'],
  ['btn-dangerRight', 'never clicking destructive buttons'],
  // Address and page
  ['targetNS', 'Open it for me, Switch for me'],
  ['targetProject', 'Open it for me'],
  ['onbeforeunload', 'the leave-page prompt on project switches'],
  // Libraries
  ['contextMenuKey', 'right-click menu anchors', libs],
  ['context-menu-list', 'right-click menus', libs],
  ['fancytree-title', 'named tree anchors', libs],
];
// The labels of the buttons that throw unsaved work away come from the IDE's message table (actuator.ts LOSES_WORK).
const localized = await textOrNothing(`${base}/ui/ide/localized.js`);
const losesWork = (fs.readFileSync(new URL('../shell/src/bridge/actuator.ts', import.meta.url), 'utf8').match(/const LOSES_WORK = \[([^\]]*)\]/)?.[1] || '')
  .match(/'[^']+'/g)?.map((k) => k.slice(1, -1)) || [];
INTERNALS.push(['LOCALE_MSG_HASH', 'labels of the buttons that lose unsaved work', localized]);
for (const k of losesWork) INTERNALS.push([`"${k}"`, 'a button that loses unsaved work, which the coach never clicks', localized]);
let missingInternals = 0;
for (const [token, use, where = `${corpus}\n${libs}`] of INTERNALS) {
  if (token instanceof RegExp ? token.test(where) : where.includes(token)) continue;
  missingInternals++;
  console.log(`  ✗ internal ${token}: ${use}`);
}
// Angular scopes (handler checks, the co-pilot's pane version) need debug info, which a production build may turn off.
const noDebug = /debugInfoEnabled\(\s*(!1|false)\s*\)/.test(js);
if (noDebug) console.log('  ✗ Angular debug info is off: .scope() returns nothing (handler checks, co-pilot pane versions)');
console.log(`  ${missingInternals || noDebug ? '✗' : '✓'} ${missingInternals} of ${INTERNALS.length} IDE internals missing (${libPaths.length} library files scanned)`);
// Anchors and internals in files that could not be read look missing: say so, and fail, rather than pass on less.
if (unreadable.length) console.log(`  ✗ ${unreadable.length} IDE files could not be read after retries, so what they hold may show as missing: ${unreadable.slice(0, 8).join(', ')}`);
process.exitCode = missingRequired || missingInternals || noDebug || unreadable.length ? 1 : 0;
