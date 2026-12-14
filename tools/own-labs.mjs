#!/usr/bin/env node
/**
 * Proves the labs that work in the learner's own package (${learnerPkg}): does a learner who follows the last hint of every
 * step pass its checks? Runs in the test namespace, in package my.coachtest, and removes everything again.
 *
 *   node tools/own-labs.mjs [lab ...] [--keep] [--real] [--main] [--pkg my.<name>]
 *
 * --one-ns reads every check in the test namespace, whatever namespace it names (labs across namespaces: the learner
 * makes the others in the IDE, which own-labs cannot).
 *
 * Proofs also: { kind: rules, id, set: { script } } and a ```vail hint that is a RULE save a rule; { test } runs a test and
 * waits for its report; { pause: seconds } waits (a timeout to pass).
 *
 * --pkg proves in another package than my.coachtest, so that runs for different labs can go on at the same time. No package
 * may begin with another's (cleaning one would remove the other's resources): my.ctclient and my.ctfloor, not my.coachtest.x.
 *
 * A step's `proof` says what the learner does in dialogs, as writes ({ kind, id, set }, { widget, of, set }: a widget that is
 * not there yet is added, { skill, of, examples }: a procedure of an agent becomes a skill, { entries, data }),
 * and what comes out when a procedure runs ({ run, with, gives }, `gives` is a regular expression over the JSON) or an event
 * is published ({ publish, with, on, hears }: `on` is the outbound event to listen to). No key is
 * needed: while a procedure runs, the OpenAI models of the package are replaced by a stand-in that says `answers`. It cannot
 * call tools, so procedures that offer some are only compiled.
 *
 * --real also runs the proofs with `real` (a regular expression for what a real model should say): the answers come from
 * OpenAI and cost a little. It uses the key in the secret CoachTestOpenAIKey of the test namespace, which a person sets in the
 * IDE (Administer ▸ Advanced ▸ Secrets). This tool never sees the value.
 *
 * Per step: `provide` is written as the coach writes it, then the code of the last hint is used: VAIL becomes a procedure
 * (and the "-run" step after it runs it), JavaScript is added to the client's On Client Start, bash is run, and JSON in a
 * text goes over a WebSocket. Then the step's `resource` and `records` checks must hold. A check that holds before the
 * learner has done anything is reported too. Steps done in the IDE only (dialogs, Run Test) are listed as skipped.
 *
 * Needs VANTIQ_INSTALL_TOKEN (env or tools/.env). --main runs in the maintainers' namespace instead, with the token of
 * .mcp.json (the same package, removed again afterwards).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as esbuild from 'esbuild';
import { loadContent } from './content.mjs';
import * as v from './vantiq.mjs';

const SERVER = 'https://dev.vantiq.com';
const args = process.argv.slice(2);
const MAIN = args.includes('--main');
const NAMESPACE = MAIN ? 'sm_Training_Playground' : 'sm_Academy_Install';
const PKG_ARG = args.indexOf('--pkg');
const PKG = PKG_ARG >= 0 ? args[PKG_ARG + 1] : 'my.coachtest';
if (!/^my\.[a-z][a-z0-9]*$/.test(PKG || '')) throw new Error('--pkg takes a package like my.ctclient (lower case, two parts)');
const wanted = args.filter((a, i) => !a.startsWith('--') && !(PKG_ARG >= 0 && i === PKG_ARG + 1));
const token = MAIN ? v.VANTIQ_TOKEN : process.env.VANTIQ_INSTALL_TOKEN;
if (!token) throw new Error(MAIN ? 'No token in .mcp.json' : 'Set VANTIQ_INSTALL_TOKEN to the test namespace (env or tools/.env)');
const who = await (await fetch(`${SERVER}/authenticate`, { headers: { Authorization: `Bearer ${token}` } })).json();
const ns = JSON.parse(Buffer.from(String(who.idToken).split('.')[1], 'base64url').toString()).namespace;
if (ns !== NAMESPACE) throw new Error(`The token is for namespace ${ns}; this run works in ${NAMESPACE}`);

const file = path.join(os.tmpdir(), `coach-own-${process.pid}.mjs`);
const src = (f) => JSON.stringify(path.join(v.REPO_ROOT, 'shell/src/engine', f).replaceAll('\\', '/'));
await esbuild.build({ stdin: { contents: `export * from ${src('solutions.ts')}; export { holds, expand } from ${src('verify.ts')};`, resolveDir: v.REPO_ROOT }, bundle: true, format: 'esm', platform: 'node', outfile: file, logLevel: 'error' });
const S = await import(`file://${file.replaceAll('\\', '/')}`);
fs.rmSync(file, { force: true });

const c = v.createClient(SERVER, token);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const vars = { learnerPkg: PKG, learnerTag: PKG.slice(3), ns, user: 'coachtest', userId: 'coachtest', server: SERVER, wsServer: SERVER.replace(/^http/, 'ws'), coachNs: ns };
const x = (t) => S.expand(t, vars);
// The same paths as the coach's own client (shell/src/bridge/platform.ts).
const platform = {
  get: (k, id) => c.request('GET', `resources/${k}/${encodeURIComponent(id)}`).catch((e) => (/404|not be found|not found/i.test(e.message) ? null : Promise.reject(e))),
  records: (t, limit, _ns, where, props) => c.request('GET', `resources/${t.startsWith('system.') ? t.slice(7) : `custom/${t}`}`, { query: { limit: String(limit), ...(where ? { where: JSON.stringify(where) } : {}), ...(props ? { props: JSON.stringify(props) } : {}) } }),
};
const own = (id) => {
  if (![`${PKG}.`, `/${PKG}/`, `${PKG}/`, `public/${PKG}/`].some((p) => String(id).startsWith(p))) throw new Error(`Not touching ${id}: outside ${PKG}`);
  return id;
};
/** Save VAIL as the IDE does: a new public procedure of a service also goes into the service's interface. */
async function saveProcedure(script) {
  const p = await c.request('POST', 'resources/procedures', { body: script, query: { upsert: 'true' } });
  const s = p.serviceName && !p.isPrivate && (await platform.get('services', own(p.serviceName)));
  if (s && !(s.interface || []).some((i) => i.name === p.name)) {
    const op = { name: p.name, parameters: p.parameters, returnType: p.returnType };
    await c.request('POST', 'resources/services', { body: { ...S.editable(s, 'services'), interface: [...(s.interface || []).map(({ isAgentSkill, ...i }) => (isAgentSkill ? { ...i, isAgentSkill } : i)), op] }, query: { upsert: 'true' } });
  }
  return p;
}
const saveRule = (script) => c.request('POST', 'resources/rules', { body: script, query: { upsert: 'true' } });
const api = {
  get: platform.get,
  upsert: (k, d) => (k === 'procedures' ? saveProcedure(d.script) : k === 'rules' ? saveRule(d.script) : c.request('POST', `resources/${k}`, { body: d, query: { upsert: 'true' } })),
  entries: (index) => c.request('GET', 'resources/custom/ArsSemanticIndexEntry', { query: { where: JSON.stringify({ indexName: own(index) }) } }),
  addEntries: (index, rows) => c.request('POST', `resources/semanticindexes/${encodeURIComponent(own(index))}`, { body: { op: 'addEntries', data: rows } }),
  remove: (k, id) => c.request('DELETE', `resources/${k}/${encodeURIComponent(own(id))}`),
  records: (t, n) => platform.records(t, n),
  addRecords: (t, rows) => c.request('POST', `resources/custom/${own(t)}`, { body: rows }),
};
const REAL = args.includes('--real');
const REAL_KEY = 'CoachTestOpenAIKey';
if (REAL && !(await platform.get('secrets', REAL_KEY))) throw new Error(`--real needs the secret ${REAL_KEY} with an OpenAI key in ${NAMESPACE}. A person sets it in the IDE: Administer ▸ Advanced ▸ Secrets`);
const KINDS = ['semanticindexes', 'llms', 'secrets', 'testsuites', 'tests', 'clients', 'designmodels', 'systemmodels', 'scheduledevents', 'collaborationtypes', 'genaiflows', 'services', 'eventgenerators', 'sources', 'topics', 'procedures', 'types', 'rules', 'documents'];
async function left() {
  const out = [];
  for (const k of KINDS) {
    const where = k === 'procedures' || k === 'genaiflows' ? { $or: [{ name: { $regex: `^${PKG.replace('.', '\\.')}\\.` } }, { serviceName: { $regex: `^${PKG.replace('.', '\\.')}\\.` } }] } : { name: { $regex: `^(/|public/)?${PKG.replace('.', '\\.')}[./]` } };
    for (const r of await c.request('GET', `resources/${k}`, { query: { where: JSON.stringify(where) } })) out.push([k, r.serviceName && !r.name.startsWith(PKG) ? `${r.serviceName}${k === 'genaiflows' ? ':' : '.'}${r.name}` : r.name]);
  }
  // Collaborations outlive the service that started them. (A $regex on owner finds nothing, so they are filtered here.)
  for (const r of await c.request('GET', 'resources/collaborations', { query: { limit: '5000' } })) if (String(r.owner).startsWith(`/services/${PKG}.`)) out.push(['collaborations', r.id]);
  return out;
}
async function clean() {
  let rest = await left();
  for (let pass = 0; pass < 6 && rest.length; pass++) {
    for (const [k, id] of rest) await (k === 'collaborations' ? c.request('DELETE', 'resources/collaborations', { query: { where: JSON.stringify({ id }) } }) : api.remove(k, id)).catch(() => null);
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
const ONE_NS = args.includes('--one-ns');
const passes = async (step) => {
  const checks = (step.verify || []).map(serverPart).filter(Boolean).map((k) => (ONE_NS ? JSON.parse(JSON.stringify(k).replace(/"ns":"[^"]*",?/g, '').replace(/,}/g, '}')) : k));
  for (const k of checks) if (!(await S.holds(k, ctx, true))) return { checks, missing: JSON.stringify(k).slice(0, 220) };
  return { checks };
};
const block = (text, lang) => text?.match(new RegExp('```' + lang + '\\n([\\s\\S]*?)```'))?.[1];

/** Run something while a stand-in answers for the OpenAI models of the package. */
async function withStandIn(answers, run) {
  const mine = await c.request('GET', 'resources/llms', { query: { where: JSON.stringify({ name: { $regex: `^${PKG.replace('.', '\\.')}\\.` }, type: 'generative' }) } });
  const put = (d) => c.request('POST', 'resources/llms', { body: d, query: { upsert: 'true' } });
  for (const l of mine) await put({ name: own(l.name), type: 'generative', modelName: 'stand-in', config: { class_name: 'langchain_core.language_models.fake_chat_models.FakeListChatModel', responses: answers || ['The stand-in answers.'] } });
  try {
    return await run();
  } finally {
    for (const l of mine) await put({ name: l.name, type: l.type, modelName: l.modelName, config: l.config, systemPrompt: l.systemPrompt });
  }
}

const kept = {}; // what a run returned, for later ones ({ keep: name } … {{name}})
/** Run something while the models of the package use the real key instead of the pretended one. */
async function withRealKey(run) {
  const mine = await c.request('GET', 'resources/llms', { query: { where: JSON.stringify({ name: { $regex: `^${PKG.replace('.', '\\.')}\\.` }, type: 'generative' }) } });
  const put = (l, config) => c.request('POST', 'resources/llms', { body: { name: own(l.name), type: l.type, modelName: l.modelName, config, systemPrompt: l.systemPrompt }, query: { upsert: 'true' } });
  for (const l of mine) await put(l, { ...l.config, apiKeySecret: REAL_KEY });
  try {
    return await run();
  } finally {
    for (const l of mine) await put(l, l.config);
  }
}

/** Publish an event to a service and wait for another one that matches. */
async function publishAndHear(p) {
  const ws = new WebSocket(`${vars.wsServer}/api/v1/wsock/websocket`);
  const got = [];
  const send = (m) => new Promise((ok) => ((ws.onmessage = async (e) => {
    const msg = JSON.parse(typeof e.data === 'string' ? e.data : await e.data.text());
    msg.status === 100 ? got.push(JSON.stringify(msg.body?.value ?? msg.body)) : ok(msg);
  }), ws.send(JSON.stringify(m))));
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
  try {
    await send({ op: 'validate', resourceName: 'system.credentials', object: token });
    if (p.on) {
      const r = await send({ op: 'subscribe', resourceName: 'events', resourceId: `/services/${own(p.on)}`, accessToken: token, parameters: { requestId: 'r' } });
      if (r.status !== 200) throw new Error(`cannot listen to ${p.on}: ${JSON.stringify(r.body).slice(0, 200)}`);
    }
    await c.request('POST', `resources/services/${own(p.publish)}`, { body: p.with });
    for (let i = 0; i < 100 && p.hears; i++) {
      if (got.some((g) => new RegExp(p.hears, 's').test(g))) return `${p.on.split('/')[1]} says ${got.at(-1).slice(0, 60)}`;
      await wait(300);
    }
    if (p.hears) throw new Error(`${p.on} said ${got.join(' ').slice(0, 300) || 'nothing'}, not ${p.hears}`);
    await wait(5000);
    return `published ${p.publish.split('/')[1]}`;
  } finally {
    ws.close();
  }
}

const running = new Map(); // event generator -> the _id of its run
async function prove(p0) {
  const p = JSON.parse(x(JSON.stringify(p0)).replace(/\{\{(\w+)\}\}/g, (_, k) => kept[k] ?? `{{${k}}}`));
  if (p.kind === 'procedures') {
    await saveProcedure(p.set.script);
    return `wrote ${p.id.split('.').at(-1)}`;
  }
  if (p.kind === 'rules') {
    await saveRule(p.set.script);
    return `wrote the rule ${p.id.split('.').at(-1)}`;
  }
  if (p.pause) {
    await wait(p.pause * 1000);
    return `waited ${p.pause} s`;
  }
  if (p.test) {
    // What Run Test does: a report appears when the run has ended (a unit test in seconds, an integration test in minutes).
    const name = own(p.test);
    const before = (await platform.records('system.testreports', 500, ns, { name })).length;
    await c.request('POST', 'resources/testreports', { body: { name } });
    for (let i = 0; i < 120; i++) {
      if ((await platform.records('system.testreports', 500, ns, { name })).length > before) return `ran the test ${name.split('.').at(-1)}`;
      await wait(2000);
    }
    throw new Error(`the test ${name} has no report after 4 minutes`);
  }
  if (p.kind) {
    const now = p.kind === 'documents' ? null : await platform.get(p.kind, own(p.id));
    // A GenAI procedure is called <service>:<name>.
    const id = p.kind === 'genaiflows' && p.id.includes(':') ? { serviceName: p.id.split(':')[0], name: p.id.split(':')[1] } : { name: p.id };
    await c.request('POST', `resources/${p.kind}`, { body: { ...(now && S.editable(now, p.kind)), ...p.set, ...id }, query: { upsert: 'true' } });
    return `made ${p.id.slice(PKG.length + 1)}`;
  }
  if (p.generator) {
    // What Run Generator and Stop do in the IDE.
    // A run answers with the _id of the running generator, which stopping it needs.
    if (p.op === 'stop') await c.request('POST', `resources/eventgenerators/${running.get(own(p.generator)) || own(p.generator)}`, { body: { op: 'stopGenerator' } });
    else running.set(own(p.generator), (await c.request('POST', `resources/eventgenerators/${own(p.generator)}`, { body: { op: 'runGenerator' } }))?._id);
    if (p.wait) await wait(p.wait);
    return `${p.op === 'stop' ? 'stopped' : 'ran'} ${p.generator.split('.').at(-1)}`;
  }
  if (p.widget) {
    const now = S.editable(await platform.get('clients', own(p.of)), 'clients');
    const w = now.views.Start.bodyChildren.find((k) => k.name === p.widget);
    if (w) Object.assign(w, p.set);
    else if (p.set.type) now.views.Start.bodyChildren.push({ ...p.set, name: p.widget });
    else throw new Error(`no widget ${p.widget} in ${p.of}`);
    await api.upsert('clients', now);
    return `set ${p.widget}`;
  }
  if (p.skill) {
    const s = await platform.get('services', own(p.of));
    const op = (s.interface || []).find((i) => i.name === p.skill);
    if (!op) throw new Error(`${p.of} has no procedure ${p.skill}`);
    Object.assign(op, { isAgentSkill: true }, p.examples ? { examples: p.examples } : {});
    await c.request('POST', 'resources/services', { body: S.editable(s, 'services'), query: { upsert: 'true' } });
    return `${p.skill} is a skill`;
  }
  if (p.entries) {
    // With a namespace-limited access token some entries stay "loading" for ever ("Cannot create new personal tokens…" in the
    // IDE's errors). Not so for a signed-in user. Under another id it usually works.
    for (let round = 0; round < 8; round++) {
      await c.request('POST', `resources/semanticindexes/${own(p.entries)}`, { body: { op: 'addEntries', data: p.data.map((d) => ({ ...d, id: round ? `${d.id}-${round}` : d.id })) } });
      for (let i = 0; i < 5; i++) {
        const rows = await platform.records('ArsSemanticIndexEntry', 50, ns, { indexName: p.entries });
        if (rows.some((r) => r.status === 'loaded')) return `entry loaded${round ? ` in round ${round + 1}` : ''}`;
        if (rows.some((r) => r.status === 'failed')) throw new Error(`entry failed: ${rows.map((r) => r.error).join()}`);
        await wait(3000);
      }
    }
    throw new Error('the index entries did not load');
  }
  if (p.real) {
    if (!REAL) return null;
    if (p.publish) return `real: ${await withRealKey(() => publishAndHear({ ...p, hears: p.real }))}`;
    const said = JSON.stringify(await withRealKey(() => c.execute(p.run, p.with || {}))) ?? 'null';
    if (!new RegExp(p.real, 'is').test(said.replace(/^"|"$/g, ''))) throw new Error(`with the real model, ${p.run.split('.').at(-1)} said ${said.slice(0, 300)}, not ${p.real}`);
    return `real: ${said.slice(0, 80)}`;
  }
  if (p.publish) return withStandIn(p.answers, () => publishAndHear(p));
  const got = JSON.stringify(await withStandIn(p.answers, () => c.execute(p.run, p.with || {}))) ?? 'null';
  const plain = got.startsWith('"') ? got.slice(1, -1) : got;
  if (!new RegExp(p.gives, 's').test(plain)) throw new Error(`${p.run.split('.').at(-1)} gave ${plain.slice(0, 300)}, not ${p.gives}`);
  if (p.keep) kept[p.keep] = plain;
  return `${p.run.split('.').at(-1)} gives ${plain.slice(0, 50)}`;
}

/** Everything a learner does in this step: what the last hint says, then what the proof adds. */
async function act(step, state) {
  const did = [await fromHint(step, state)];
  for (const p of step.proof || []) {
    did.push(await prove(p));
    // A client the learner makes in the IDE: later JavaScript hints go into it.
    if (p.kind === 'clients') state.client = x(p.id);
  }
  return did.filter(Boolean).join('; ') || null;
}

async function fromHint(step, state) {
  const hint = (step.hints || []).at(-1) || '';
  if (step.provide) {
    await S.applySolution(api, { summary: '', ops: JSON.parse(x(JSON.stringify(step.provide))) }, [], 'no such project');
    const client = step.provide.find((o) => o.kind === 'clients');
    if (client) state.client = x(client.id);
    await wait(3000);
    return 'starting material';
  }
  if (block(hint, 'vail') && /^\s*(\/\/.*\n\s*)*(package\s+[\w.]+\s*\n\s*)?RULE\b/i.test(block(hint, 'vail'))) {
    const script = x(block(hint, 'vail'));
    const r = await saveRule(script);
    return `the rule ${String(r?.name || '').split('.').at(-1)}`;
  }
  if (block(hint, 'vail')) {
    const script = x(block(hint, 'vail'));
    if (!script.split('\n').find((l) => l && !l.startsWith('//'))?.startsWith(`package ${PKG}`)) throw new Error('the procedure is not in the learner package');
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
    if (/^\/\/ Client On End\b/.test(block(hint, 'javascript'))) {
      new Function('client', x(block(hint, 'javascript')));
      (now.controllers.client ||= {}).onEnd = x(block(hint, 'javascript'));
      await api.upsert('clients', now);
      return 'code of the client On End';
    }
    if (/^\/\/ On Start\b/.test(block(hint, 'javascript'))) {
      new Function('client', 'page', 'parameters', x(block(hint, 'javascript')));
      page.onStart = x(block(hint, 'javascript'));
      await api.upsert('clients', now);
      return 'code of On Start';
    }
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
const labs = content.labs.filter((l) => !l.project && (wanted.length ? wanted.includes(l.id) : l.sections.some((id) => content.lessons.find((s) => s.id === id).steps.some((s) => s.provide || s.proof))));
try {
  for (const lab of labs) {
    console.log(`\n${lab.title}`);
    await clean();
    const state = { got: [] };
    // What the lab needs from another one is there before it starts, as the learner leaves it: the learner's own
    // OpenAI key, or the whole of a lab it continues (Integration Lab 2.2 works on what Lab 2.1 set up, the callback lab
    // on the client of VAIL AI Lab 3.1). Its steps are done quietly.
    for (const id of lab.needs || [])
      for (const s of content.labs.find((l) => l.id === id).sections)
        for (const step of content.lessons.find((l) => l.id === s).steps) await act(step, state);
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
