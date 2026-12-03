#!/usr/bin/env node
/**
 * Proves the labs that work in the learner's own package (${learnerPkg}): does a learner who follows the last hint of every
 * step pass its checks? Runs in the test namespace, in package my.coachtest, and removes everything again.
 *
 *   node tools/own-labs.mjs [lab ...] [--keep]
 *
 * Per step: `provide` is written as the coach writes it, then the code of the last hint is used: VAIL becomes a procedure
 * (and the "-run" step after it runs it), JavaScript is added to the client's On Client Start, bash is run, and JSON in a
 * text goes over a WebSocket. Then the step's `resource` and `records` checks must hold. A check that holds before the
 * learner has done anything is reported too. Steps done in the IDE only (dialogs, Run Test) are listed as skipped.
 *
 * Needs VANTIQ_INSTALL_TOKEN (env or tools/.env).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as esbuild from 'esbuild';
import { loadContent } from './content.mjs';
import * as v from './vantiq.mjs';

const SERVER = 'https://dev.vantiq.com';
const NAMESPACE = 'sm_Academy_Install';
const PKG = 'my.coachtest';
const args = process.argv.slice(2);
const wanted = args.filter((a) => !a.startsWith('--'));
const token = process.env.VANTIQ_INSTALL_TOKEN;
if (!token) throw new Error('Set VANTIQ_INSTALL_TOKEN to the test namespace (env or tools/.env)');
const who = await (await fetch(`${SERVER}/authenticate`, { headers: { Authorization: `Bearer ${token}` } })).json();
const ns = JSON.parse(Buffer.from(String(who.idToken).split('.')[1], 'base64url').toString()).namespace;
if (ns !== NAMESPACE) throw new Error(`VANTIQ_INSTALL_TOKEN is for namespace ${ns}; this tool only works in ${NAMESPACE}`);

const file = path.join(os.tmpdir(), `coach-own-${process.pid}.mjs`);
const src = (f) => JSON.stringify(path.join(v.REPO_ROOT, 'shell/src/engine', f).replaceAll('\\', '/'));
await esbuild.build({ stdin: { contents: `export * from ${src('solutions.ts')}; export { holds, expand } from ${src('verify.ts')};`, resolveDir: v.REPO_ROOT }, bundle: true, format: 'esm', platform: 'node', outfile: file, logLevel: 'error' });
const S = await import(`file://${file.replaceAll('\\', '/')}`);
fs.rmSync(file, { force: true });

const c = v.createClient(SERVER, token);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const vars = { learnerPkg: PKG, ns, user: 'coachtest', userId: 'coachtest', server: SERVER, wsServer: SERVER.replace(/^http/, 'ws'), coachNs: ns };
const x = (t) => S.expand(t, vars);
// The same paths as the coach's own client (shell/src/bridge/platform.ts).
const platform = {
  get: (k, id) => c.request('GET', `resources/${k}/${encodeURIComponent(id)}`).catch((e) => (/404|not be found|not found/i.test(e.message) ? null : Promise.reject(e))),
  records: (t, limit, _ns, where) => c.request('GET', `resources/${t.startsWith('system.') ? t.slice(7) : `custom/${t}`}`, { query: { limit: String(limit), ...(where ? { where: JSON.stringify(where) } : {}) } }),
};
const own = (id) => {
  if (![`${PKG}.`, `/${PKG}/`, `${PKG}/`, `public/${PKG}/`].some((p) => String(id).startsWith(p))) throw new Error(`Not touching ${id}: outside ${PKG}`);
  return id;
};
const saveProcedure = (script) => c.request('POST', 'resources/procedures', { body: script, query: { upsert: 'true' } });
const api = {
  get: platform.get,
  upsert: (k, d) => (k === 'procedures' ? saveProcedure(d.script) : c.request('POST', `resources/${k}`, { body: d, query: { upsert: 'true' } })),
  remove: (k, id) => c.request('DELETE', `resources/${k}/${encodeURIComponent(own(id))}`),
  records: (t, n) => platform.records(t, n),
  addRecords: (t, rows) => c.request('POST', `resources/custom/${own(t)}`, { body: rows }),
};
const KINDS = ['testsuites', 'tests', 'clients', 'collaborationtypes', 'services', 'eventgenerators', 'topics', 'procedures', 'types', 'rules', 'documents'];
async function left() {
  const out = [];
  for (const k of KINDS) {
    const where = k === 'procedures' ? { $or: [{ name: { $regex: `^${PKG.replace('.', '\\.')}\\.` } }, { serviceName: { $regex: `^${PKG.replace('.', '\\.')}\\.` } }] } : { name: { $regex: `^(/|public/)?${PKG.replace('.', '\\.')}[./]` } };
    for (const r of await c.request('GET', `resources/${k}`, { query: { where: JSON.stringify(where) } })) out.push([k, r.serviceName && !r.name.startsWith(PKG) ? `${r.serviceName}.${r.name}` : r.name]);
  }
  return out;
}
async function clean() {
  let rest = await left();
  for (let pass = 0; pass < 6 && rest.length; pass++) {
    for (const [k, id] of rest) await api.remove(k, id).catch(() => null);
    rest = await left();
  }
  return rest;
}

let good = 0;
let bad = 0;
const say = (ok, text) => {
  ok ? good++ : bad++;
  console.log(`  ${ok ? '✓' : '✗'} ${text}`);
};
/** The part of a condition that can be checked without the IDE; null when there is none. */
const serverPart = (k) => (k.resource || k.records ? k : k.not && serverPart(k.not) ? k : k.any ? (k.any.some(serverPart) ? k : null) : null);
const ctx = { platform, vars, sensor: { state: { menus: [], modals: [], panes: [], unsaved: [] } }, clicks: new Set(), watched: new Set() };
const passes = async (step) => {
  const checks = (step.verify || []).map(serverPart).filter(Boolean);
  for (const k of checks) if (!(await S.holds(k, ctx, true))) return { checks, missing: JSON.stringify(k).slice(0, 220) };
  return { checks };
};
const block = (text, lang) => text?.match(new RegExp('```' + lang + '\\n([\\s\\S]*?)```'))?.[1];

async function act(step, state) {
  const hint = (step.hints || []).at(-1) || '';
  if (step.provide) {
    await S.applySolution(api, { summary: '', ops: JSON.parse(x(JSON.stringify(step.provide))) }, [], 'no such project');
    const client = step.provide.find((o) => o.kind === 'clients');
    if (client) state.client = x(client.id);
    await wait(3000);
    return 'starting material';
  }
  if (block(hint, 'vail')) {
    const script = x(block(hint, 'vail'));
    if (!script.startsWith(`package ${PKG}`)) throw new Error('the procedure is not in the learner package');
    await saveProcedure(script);
    state.procedure = `${PKG}.${script.match(/PROCEDURE\s+([\w.]+)/i)[1]}`;
    return state.procedure.split('.').at(-1);
  }
  if (/-run$/.test(step.id) && state.procedure) {
    const r = JSON.stringify(await c.execute(state.procedure, {}));
    return `runs: ${String(r).slice(0, 70)}`;
  }
  if (block(hint, 'javascript') && state.client) {
    const now = S.editable(await platform.get('clients', state.client), 'clients');
    // "// On Click of NAME" in the first line: the code belongs to that widget.
    const widget = block(hint, 'javascript').match(/^\/\/ On Click of (\w+)/)?.[1];
    if (widget) {
      new Function('client', 'page', 'extra', x(block(hint, 'javascript')));
      const widgets = ((now.controllers.page ||= {}).Start ||= {}).widgets ||= {};
      (widgets[widget] ||= {}).onClick = x(block(hint, 'javascript'));
      await api.upsert('clients', now);
      return `code of ${widget}`;
    }
    const page = ((now.controllers.page ||= {}).Start ||= {});
    page.onClientStart = `${page.onClientStart || ''}\n${x(block(hint, 'javascript'))}`;
    new Function(page.onClientStart); // a syntax error shows here
    await api.upsert('clients', now);
    return 'code added';
  }
  const bash = block(hint, 'bash');
  if (bash) {
    const r = spawnSync('bash', ['-c', `${x(bash)} -s -o /dev/null -w "%{http_code}"`.replace(/\n( -s -o)/, '$1')], { env: { ...process.env, TOKEN: token }, encoding: 'utf8' });
    await wait(2500);
    if (!/^2/.test(r.stdout.trim())) throw new Error(`the call answered ${r.stdout.trim()} ${r.stderr.slice(0, 200)}`);
    return `HTTP ${r.stdout.trim()}`;
  }
  const json = block(step.text, 'json');
  if (json && /"op":/.test(json)) {
    if (!state.ws) {
      state.ws = new WebSocket(`${vars.wsServer}/api/v1/wsock/websocket`);
      state.ws.onmessage = async (m) => state.got.push(JSON.parse(typeof m.data === 'string' ? m.data : await m.data.text()));
      await new Promise((ok, no) => ((state.ws.onopen = ok), (state.ws.onerror = no)));
    }
    state.got = [];
    state.ws.send(x(json).trim().replace('…', token));
    for (let i = 0; i < 80 && !state.got.length; i++) await wait(100);
    if (state.got[0]?.status !== 200) throw new Error(`the WebSocket answered ${state.got[0]?.status}`);
    await wait(2500);
    return 'WebSocket 200';
  }
  return null;
}

const content = loadContent();
const labs = content.labs.filter((l) => !l.project && (wanted.length ? wanted.includes(l.id) : l.sections.some((id) => content.lessons.find((s) => s.id === id).steps.some((s) => s.provide))));
try {
  for (const lab of labs) {
    console.log(`\n${lab.title}`);
    await clean();
    const state = { got: [] };
    for (const id of lab.sections)
      for (const step of content.lessons.find((l) => l.id === id).steps) {
        const name = `${id} / ${step.id}`;
        const before = await passes(step);
        if (before.checks.length && !before.missing && !step.provide) say(false, `${name}: its checks hold before the learner has done anything`);
        let did = null;
        try {
          did = await act(step, state);
        } catch (e) {
          say(false, `${name}: ${e.message.slice(0, 400)}`);
          continue;
        }
        if (!before.checks.length) {
          if (did) say(true, `${name}: ${did}`);
          continue;
        }
        if (!did) {
          console.log(`  · ${name}: done in the IDE, not covered here`);
          continue;
        }
        const after = await passes(step);
        say(!after.missing, `${name}: ${did}${after.missing ? `, but not: ${after.missing}` : ''}`);
      }
    state.ws?.close();
  }
} finally {
  if (!args.includes('--keep')) {
    const rest = await clean();
    console.log(rest.length ? `\n  ✗ left over: ${rest.map((r) => r.join('/')).join(', ')}` : '\n  ✓ nothing left over');
    if (rest.length) bad++;
  }
}
console.log(bad ? `\n${bad} of ${good + bad} failed` : `\nAll ${good} passed`);
process.exitCode = bad ? 1 : 0;
