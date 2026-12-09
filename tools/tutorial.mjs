#!/usr/bin/env node
/**
 * The Introductory tutorial's known-good states ("solutions"), and the regression test for its lessons.
 *
 *   node tools/tutorial.mjs build <starterDir> <finishedDir> <testDir>   regenerate content/labs/engine-monitor/solution.json
 *   node tools/tutorial.mjs test [project] [--keep]            prove every section's checks on a renamed copy (default: the tutorial)
 *   node tools/tutorial.mjs clean                              delete what the test created
 *
 * `build` reads Vantiq's published projects (Apache 2.0), unpacked:
 *   https://raw.githubusercontent.com/Vantiq/vantiq-contributions/master/1.44/IntroductoryStarter.zip
 *   https://raw.githubusercontent.com/Vantiq/vantiq-tutorials/master/1.44/Introductory.zip
 *   https://raw.githubusercontent.com/Vantiq/vantiq-tutorials/master/1.44/Test%20Introductory%20Tutorial.zip (its integration test)
 *
 * `test` needs VANTIQ_INSTALL_TOKEN (a test namespace) and works only in package com.vantiq.goldentest and project
 * GoldenTestProject, never on the real tutorial. It starts from the starter, and for each lesson checks that the work is
 * not there yet, applies the solution, and checks that the lesson passes and the earlier ones still do. Then it sets
 * every section back to its start and does them all again. Then it looks
 * for compile errors and live data, and repairs copies in the broken states learners have really ended up in.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as esbuild from 'esbuild';
import * as v from './vantiq.mjs';

const OUT = path.join(v.REPO_ROOT, 'content', 'labs', 'engine-monitor', 'solution.json');
const PKG = 'com.vantiq.engines';
const COPY = 'com.vantiq.goldentest';
const PROJECT = 'EngineMonitorProject';
const COPY_PROJECT = 'GoldenTestProject';
const [cmd, ...args] = process.argv.slice(2);
const TESTED = (cmd === 'test' && args.find((a) => !a.startsWith('--'))) || PROJECT;

// ---------- build ----------

/** The task versions this server writes when you drag a new task (the published finished project is older). */
const PATTERN_VERSION = { EventStream: 5, Filter: 5, AccumulateState: 5, Transformation: 5, PublishToService: 3 };

function build(starterDir, finishedDir, testDir) {
  const read = (root, rel) => JSON.parse(fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8'));
  const dir = 'com/vantiq/engines';
  const st = (rel) => read(starterDir, rel);
  const fi = (rel) => read(finishedDir, rel);
  const strip = (o) => {
    const { name, ars_relationships, ...rest } = o;
    return rest;
  };

  // Starter resources are only ever created, never written over something that exists.
  const starter = [
    ['services', `${PKG}.EngineMonitor`, st(`services/${dir}/EngineMonitor.json`)],
    ['services', `${PKG}.EngineMonitorSensors`, st(`services/${dir}/EngineMonitorSensors.json`)],
    ...['EngineMonitor/SensorReading0', 'EngineMonitor/SensorReading1', 'EngineMonitorSensors/IngestSensor0', 'EngineMonitorSensors/IngestSensor1'].map((h) => [
      'collaborationtypes',
      `${PKG}.${h.replace('/', '.')}`,
      st(`collaborationtypes/${dir}/${h}.json`),
    ]),
    ['clients', `${PKG}.EngineMonitor`, st(`clients/${dir}/EngineMonitor.json`)],
    ['designmodels', `${PKG}.EngineMonitor`, st(`designmodels/${dir}/EngineMonitor.json`)],
    ['projects', PROJECT, st(`projects/${PROJECT}.json`)],
  ].map(([kind, id, d]) => ({ kind, id, create: strip(d) }));

  /** A finished handler: its tasks and contexts, without the author's palette settings. */
  const handler = (h) => {
    const d = fi(`collaborationtypes/${dir}/${h}.json`);
    for (const t of Object.values(d.assembly)) {
      if (!(t.pattern in PATTERN_VERSION)) throw new Error(`${h}: no version for ${t.pattern}`);
      t.patternVersion = PATTERN_VERSION[t.pattern];
    }
    const contexts = Object.keys(d.contextualizedAssembly);
    const next = { Ingest: ['DetectSituation', 'React', 'Publish'], DetectSituation: ['React'] };
    for (const [n, c] of Object.entries(d.contextualizedAssembly)) c.children = (next[n] || []).filter((x) => contexts.includes(x)).slice(0, 1);
    return {
      kind: 'collaborationtypes',
      id: `${PKG}.${h.replace('/', '.')}`,
      put: { active: true, isEventHandler: true, isComponent: false, disableBadging: false, keyTypes: d.keyTypes, assembly: d.assembly, contextualizedAssembly: d.contextualizedAssembly, ars_properties: { isHidden: false } },
    };
  };
  const source = (n) => {
    const d = strip(fi(`sources/${dir}/${n}.json`));
    const create = { type: 'MQTT', active: true, config: d.config };
    return { kind: 'sources', id: `${PKG}.${n}`, create, merge: { active: true, config: { serverURIs: d.config.serverURIs, topics: d.config.topics } } };
  };
  const inbound = (h) => ({ direction: 'INBOUND', implementingResource: `/collaborationtypes/${PKG}.EngineMonitor.${h}/SensorReading`, isReliable: false });
  const outbound = { direction: 'OUTBOUND', isReliable: false };
  const route = (n) => ({ eventSource: { serviceName: `${PKG}.EngineMonitorSensors`, eventTypeName: n }, eventTarget: { serviceName: `${PKG}.EngineMonitor`, eventTypeName: n } });
  const schema = (props) => ({ role: 'schema', properties: Object.fromEntries(Object.entries(props).map(([n, type]) => [n, { type, required: false, multi: false, unique: false, encrypted: false }])) });

  // The published client keeps its page in a separate file, with widgets as {rootArray, widgets}; the server wants a list.
  const client = strip(fi(`clients/${dir}/EngineMonitor.json`));
  const page = fi(`clients/${dir}/EngineMonitor/views/Start.json`);
  const list = (c) => (c?.rootArray ? c.rootArray.map((u) => c.widgets.find((w) => w.uuid === u)) : c);
  client.views = { Start: { ...page, bodyChildren: list(page.bodyChildren), footerChildren: list(page.footerChildren) } };
  const { RELOCATE, ...options } = client.options;

  const lessons = {
    't1-1-import-project': {
      summary: 'Creates the starter project and any of its resources that are missing. Nothing that exists is changed.',
      open: { kind: 'designmodels', id: `${PKG}.EngineMonitor` },
      ops: starter,
    },
    't1-3-sources': {
      summary: 'Creates the SpeedSensor and TemperatureSensor sources and starts them.',
      open: { kind: 'sources', id: `${PKG}.SpeedSensor` },
      ops: [source('SpeedSensor'), source('TemperatureSensor')],
    },
    't1-4-rename-events': {
      summary: 'Renames the event types on both services and the client’s data streams, and reconnects them in the Design Model.',
      open: { kind: 'designmodels', id: `${PKG}.EngineMonitor` },
      ops: [
        { kind: 'services', id: `${PKG}.EngineMonitorSensors`, unset: ['eventTypes.Sensor0', 'eventTypes.Sensor1'], merge: { eventTypes: { SpeedEvent: outbound, TemperatureEvent: outbound } } },
        {
          kind: 'services',
          id: `${PKG}.EngineMonitor`,
          unset: ['SensorReading0', 'SensorReading1', 'AnomalyDetected0', 'AnomalyDetected1'].map((n) => `eventTypes.${n}`),
          merge: { eventTypes: { SpeedEvent: inbound('SensorReading0'), TemperatureEvent: inbound('SensorReading1'), EngineStatus: outbound, EngineSpeed: outbound } },
        },
        ...[['SensorReading0', 'SpeedEvent'], ['SensorReading1', 'TemperatureEvent']].map(([h, e]) => ({
          kind: 'collaborationtypes',
          id: `${PKG}.EngineMonitor.${h}`,
          merge: { assembly: { SensorReading: { configuration: { eventTypeName: e } } } },
        })),
        { kind: 'clients', id: `${PKG}.EngineMonitor`, merge: { models: { dataStreams: client.models.dataStreams } } },
        { kind: 'designmodels', id: `${PKG}.EngineMonitor`, put: { serviceEventRoutes: [route('SpeedEvent'), route('TemperatureEvent')] } },
      ],
    },
    't1-5-clean-model': {
      summary: 'Deletes the DataWarehouse and OutsideWorld nodes from the Design Model.',
      open: { kind: 'designmodels', id: `${PKG}.EngineMonitor` },
      ops: [{ kind: 'designmodels', id: `${PKG}.EngineMonitor`, removeNodes: ['DataWarehouse', 'OutsideWorld'] }],
    },
    't1-6a-speed-handler': {
      summary: 'Replaces the speed event handler (SensorReading0) with the finished one.',
      open: { kind: 'collaborationtypes', id: `${PKG}.EngineMonitor.SensorReading0` },
      ops: [handler('EngineMonitor/SensorReading0'), { kind: 'services', id: `${PKG}.EngineMonitor`, resave: true }],
    },
    't1-6b-temperature-handler': {
      summary: 'Replaces the temperature event handler (SensorReading1) with the finished one.',
      open: { kind: 'collaborationtypes', id: `${PKG}.EngineMonitor.SensorReading1` },
      ops: [handler('EngineMonitor/SensorReading1'), { kind: 'services', id: `${PKG}.EngineMonitor`, resave: true }],
    },
    't1-6c-ingest-handlers': {
      summary: 'Replaces the two handlers that read the sensors (IngestSensor0 and IngestSensor1) with the finished ones.',
      open: { kind: 'collaborationtypes', id: `${PKG}.EngineMonitorSensors.IngestSensor0` },
      ops: [handler('EngineMonitorSensors/IngestSensor0'), handler('EngineMonitorSensors/IngestSensor1'), { kind: 'services', id: `${PKG}.EngineMonitorSensors`, resave: true }],
    },
    't1-7-schema-types': {
      summary: 'Creates the StatusEvent and SpeedEvent schema types and attaches them to the outbound events.',
      open: { kind: 'services', id: `${PKG}.EngineMonitor` },
      ops: [
        // Vantiq's finished project types alertMsg as Integer; it holds text.
        ...[['StatusEvent', { alertMsg: 'String', systemId: 'Integer', temperature: 'Integer' }], ['SpeedEvent', { speed: 'Integer', systemId: 'Integer' }]].map(([n, p]) => ({
          kind: 'types',
          id: `${PKG}.${n}`,
          create: schema(p),
          merge: schema(p),
        })),
        { kind: 'services', id: `${PKG}.EngineMonitor`, merge: { eventTypes: { EngineSpeed: { eventSchema: `${PKG}.SpeedEvent` }, EngineStatus: { eventSchema: `${PKG}.StatusEvent` } } } },
      ],
    },
    't1-8-dashboard': {
      summary: 'Replaces the EngineMonitor client with the finished dashboard.',
      open: { kind: 'clients', id: `${PKG}.EngineMonitor` },
      ops: [{ kind: 'clients', id: `${PKG}.EngineMonitor`, put: { controllers: client.controllers, models: client.models, options, views: client.views, targetDevice: client.targetDevice } }],
    },
    // From the tutorial Testing the Introductory Tutorial.
    't1-9-integration-test': {
      summary: 'Creates the integration test EngineMonitorTest: five sensor events in, three EngineStatus events expected.',
      open: { kind: 'services', id: `${PKG}.EngineMonitor` },
      ops: [{ kind: 'tests', id: `${PKG}.EngineMonitorTest`, put: strip(read(testDir, `tests/${dir}/EngineMonitorTest.json`)) }],
    },
  };
  const doc = {
    about: 'Generated by tools/tutorial.mjs from the Introductory tutorial and Testing the Introductory Tutorial published by Vantiq (github.com/Vantiq/vantiq-tutorials and vantiq-contributions, Apache License 2.0), with small corrections. Do not edit by hand.',
    lessons,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify(doc, null, 1)}\n`);
  console.log(`  ✓ ${path.relative(v.REPO_ROOT, OUT)} ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB, ${Object.keys(lessons).length} lessons`);
}

// ---------- test ----------

const KINDS = ['clients', 'designmodels', 'collaborationtypes', 'genaiflows', 'services', 'sources', 'types', 'procedures', 'rules', 'semanticindexes', 'llms', 'documents', 'tests'];
/** The learner's package during the test, and their own LLM: a stand-in, made for the test and removed after it. */
const LEARNER = 'my.app';
const LEARNER_LLM = `${LEARNER}.Gpt`;
const FLOW_COMPILED = ['runtimeVersion', 'imports', 'script', 'referencedComponentVersions', 'computedTaskTypes'];

async function test() {
  const token = process.env.VANTIQ_INSTALL_TOKEN;
  if (!token) throw new Error('Set VANTIQ_INSTALL_TOKEN to a test namespace (env or tools/.env)');
  const c = v.createClient(v.VANTIQ_URL, token);
  const api = {
    get: (k, id) => c.selectOne(k === 'designmodels' || k === 'clients' ? `system.${k}` : k, id),
    upsert: (k, d) => (k === 'procedures' ? c.request('POST', 'resources/procedures', { body: d.script, query: { upsert: 'true' } }) : c.upsert(k, d)),
    remove: (k, id) => c.removeOne(k, id),
    records: (t, limit) => c.request('GET', `resources/custom/${t}`, { query: { limit: String(limit) } }),
    addRecords: (t, rows) => c.request('POST', `resources/custom/${t}`, { body: rows }),
    entries: (index) => c.request('GET', 'resources/custom/ArsSemanticIndexEntry', { query: { where: JSON.stringify({ indexName: index }) } }),
    addEntries: (index, rows) => c.request('POST', `resources/semanticindexes/${encodeURIComponent(index)}`, { body: { op: 'addEntries', data: rows } }),
  };
  // A GenAI procedure is <service>:<name>; documents of the copy are <package>/… as well as <package>.….
  // Only the names: on 1.45 a full listing of a namespace's procedures takes about two minutes (595 of them on dev).
  const OWN = { $regex: `^${COPY.replaceAll('.', '\\.')}[.:/]` };
  const inCopy = async (k) =>
    (await c.select(k, { props: k === 'genaiflows' ? ['name', 'serviceName'] : ['name'] }))
      .filter((r) => (k === 'genaiflows' ? String(r.serviceName) : r.name || r.id || '').startsWith(`${COPY}.`) || (k === 'documents' && String(r.name).startsWith(`${COPY}/`)))
      .map((r) => (k === 'genaiflows' ? `${r.serviceName}:${r.name}` : r.name));
  const clean = async () => {
    await c.removeOne('projects', COPY_PROJECT).catch(() => null);
    for (const k of ['collaborations', 'discussions'])
      for (const r of await c.select(k, { limit: 5000 }).catch(() => [])) if (String(r.owner).startsWith(`/services/${COPY}.`)) await c.remove(k, { id: r.id }).catch(() => null);
    await c.removeOne('llms', LEARNER_LLM).catch(() => null);
    for (let pass = 0; pass < 5; pass++) for (const k of KINDS) for (const n of await inCopy(k)) await c.removeOne(k, n).catch(() => null);
    const left = [];
    for (const k of KINDS) left.push(...(await inCopy(k)).map((n) => `${k}/${n}`));
    console.log(left.length ? `  ✗ left after cleaning: ${left.join(', ')}` : '  ✓ nothing left of the copy');
  };
  if (cmd === 'clean') return clean();

  // The shell's own code, and its content with the tutorial renamed.
  const out = path.join(os.tmpdir(), `academy-solutions-${process.pid}.mjs`);
  const entry = `export * from ${JSON.stringify(path.join(v.REPO_ROOT, 'shell/src/engine/solutions.ts').replaceAll('\\', '/'))};`;
  await esbuild.build({ stdin: { contents: entry, resolveDir: v.REPO_ROOT }, bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' });
  const S = await import(`file://${out.replaceAll('\\', '/')}`);
  const raw = fs.readFileSync(path.join(v.REPO_ROOT, 'shell', 'src', 'generated', 'content.json'), 'utf8');
  const pkg = JSON.parse(raw).labs.find((x) => x.project?.name === TESTED)?.project.package;
  if (!pkg) throw new Error(`No lab has the project ${TESTED}`);
  const rename = (text) => text.replaceAll(pkg, COPY).replaceAll(pkg.replaceAll('.', String.raw`\\.`), COPY.replaceAll('.', String.raw`\\.`)).replaceAll(TESTED, COPY_PROJECT).replaceAll('${userId}', 'coach-golden-test').replaceAll('${learnerPkg}', LEARNER);
  const content = JSON.parse(rename(raw));
  // Every section that works in the project, across labs: each builds on those before it.
  const chain = content.labs.filter((x) => x.project?.name === COPY_PROJECT).flatMap((x) => x.sections);
  const tutorial = TESTED === PROJECT;
  const M = `${COPY}.EngineMonitor`;
  const lessons = chain.map((id) => content.lessons.find((l) => l.id === id)).filter((l) => S.outcomes(l).length);
  const vars = { learnerPkg: LEARNER, ns: '', user: '' };
  let failed = 0;
  const check = (ok, text) => {
    if (!ok) failed++;
    console.log(`  ${ok ? '✓' : '✗'} ${text}`);
  };
  const missing = async (ls) => S.unfinished(api, ls, vars);
  const apply = async (id) => {
    const written = [];
    await S.applySolution(api, content.solutions[id], written, COPY_PROJECT);
    return written;
  };
  const errors = async () => {
    const bad = [];
    for (const k of ['services', 'collaborationtypes', 'procedures', 'rules', 'clients']) {
      // Clients have no vailErrors property; asking for one is an error.
      for (const r of (await c.select(k, { where: { name: OWN }, props: k === 'clients' ? ['name'] : ['name', 'vailErrors'] })).filter((x) => (x.name || '').startsWith(`${COPY}.`))) {
        const e = (r.vailErrors || []).filter((x) => (x.severity || 'ERROR') === 'ERROR');
        if (e.length) bad.push(`${r.name}: ${e[0].error?.message || e[0].message || ''}`.slice(0, 200));
      }
    }
    return bad;
  };

  const stable = (x) => JSON.stringify(x, (_k, o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))) : o));
  const snapshot = async () => {
    const all = new Map();
    for (const k of ['services', 'collaborationtypes', 'sources', 'types', 'clients', 'designmodels', 'llms', 'semanticindexes', 'genaiflows'])
      for (const id of (await inCopy(k)).filter((n) => !/:a2a_/.test(n))) {
        const r = { name: id };
        const def = Object.fromEntries(Object.entries(S.editable(await api.get(k, r.name), k)).filter(([p]) => k !== 'genaiflows' || !FLOW_COMPILED.includes(p)));
        if (Array.isArray(def.interface)) def.interface.sort((a, b) => (a.name < b.name ? -1 : 1)); // in no fixed order
        // Since 1.45 the server adds `routes` (eventTypeName, path /topics/…) to a service's event types by itself, some
        // time after a save: it came and went between two snapshots of the same state. Not part of a section's work.
        if (k === 'services' && def.eventTypes) for (const e of Object.values(def.eventTypes)) if (e && typeof e === 'object') delete e.routes;
        if (!S.hasRoles(def.collaborationStateConfig)) delete def.collaborationStateConfig; // settings without roles are none
        // Every changed save of an App Component raises its generatorVersion, and the tasks that use it take that number
        // as their patternVersion: counters of the server, not part of a section's work.
        if (k === 'collaborationtypes') {
          if (def.componentInterface?.ars_properties) delete def.componentInterface.ars_properties.generatorVersion;
          for (const t of Object.values(def.assembly || {})) if (t && typeof t === 'object' && t.isComponent) delete t.patternVersion;
        }
        all.set(`${k}/${r.name}`, stable(Object.fromEntries(Object.entries(def).filter(([, x]) => x !== null)))); // an empty property may be null or absent
      }
    for (const r of (await c.select('procedures', { where: { name: OWN }, props: ['name'] })).filter((x) => (x.name || '').startsWith(`${COPY}.`))) all.set(`procedures/${r.name}`, 'there');
    return all;
  };

  console.log('\nStart clean');
  await clean();
  // The AI sections name the learner's own LLM; here a stand-in that needs no key.
  if (raw.includes('${learnerPkg}.Gpt'))
    await c.upsert('llms', { name: LEARNER_LLM, type: 'generative', modelName: 'stand-in', config: { class_name: 'langchain_core.language_models.fake_chat_models.FakeListChatModel', responses: ['The stand-in answers.'] } });

  console.log('\nEvery lesson, in order');
  const starts = new Map(); // what every resource looked like when its section began
  for (const [i, l] of lessons.entries()) {
    starts.set(l.id, await snapshot());
    const before = await missing([l]);
    check(before.length === 1, `${l.id}: not done before its solution${before.length ? '' : ' (its checks already pass on the earlier state)'}`);
    if (!content.solutions[l.id]) {
      check(false, `${l.id}: has server checks but no solution`);
      continue;
    }
    let written = [];
    try {
      written = await apply(l.id);
    } catch (e) {
      check(false, `${l.id}: ${e.message.slice(0, 400)}`);
      break;
    }
    const after = await missing(lessons.slice(0, i + 1));
    check(!after.length, `${l.id}: done after its solution, and so is everything before it (${written.length} written)${after.map((a) => `\n      ${a.lesson.id}: ${a.why}`).join('')}`);
    const again = await apply(l.id);
    const resaves = new Set(content.solutions[l.id].ops.filter((o) => o.resave).map((o) => o.id));
    const changed = again.filter((w) => !resaves.has(w.id));
    check(!changed.length, `${l.id}: applying it twice changes nothing${changed.map((w) => `\n      ${w.kind}/${w.id}`).join('')}`);
  }

  console.log('\nThe finished copy');
  await new Promise((r) => setTimeout(r, 5000));
  const bad = await errors();
  check(!bad.length, `compiles${bad.map((b) => `\n      ${b}`).join('')}`);
  if (tutorial) {
    let speed = null;
    for (let i = 0; i < 12 && typeof speed !== 'number'; i++) {
      speed = await c.execute(`${COPY}.EngineMonitor.speedGet`, {}).catch((e) => e.message.slice(0, 200));
      if (typeof speed !== 'number') await new Promise((r) => setTimeout(r, 2500));
    }
    check(typeof speed === 'number', `live data reaches EngineMonitor through both services (speedGet() = ${JSON.stringify(speed)})`);

    console.log('\nStates learners have really ended up in');
      const dm = editable(S, await api.get('designmodels', M));
    await api.upsert('designmodels', { ...dm, serviceEventRoutes: dm.serviceEventRoutes.map((r) => (r.eventTarget.eventTypeName === 'SpeedEvent' ? { ...r, eventSource: { ...r.eventSource, eventTypeName: 'Sensor0' } } : r)) });
    const deadRoute = await missing(lessons);
    check(deadRoute.length === 1 && deadRoute[0].lesson.id === 't1-4-rename-events', `a dead Design Model connection is noticed (${deadRoute.map((b) => b.why.slice(0, 140)).join('; ') || 'nothing'})`);
    const svc = editable(S, await api.get('services', M));
    await api.upsert('services', { ...svc, eventTypes: { ...svc.eventTypes, SensorReading1: { ...svc.eventTypes.TemperatureEvent } } });
    const broken = await missing(lessons);
    check(broken.length === 1 && broken[0].lesson.id === 't1-4-rename-events', `a leftover event type is noticed (${broken.map((b) => b.why.slice(0, 90)).join('; ') || 'nothing'})`);
    for (const b of broken) await apply(b.lesson.id);
    const fixed = await missing(lessons);
    check(!fixed.length, `and repaired${fixed.map((a) => `\n      ${a.lesson.id}: ${a.why}`).join('')}`);

    // A Design Model that is not in the project's list opens as an empty canvas.
    const prj = await api.get('projects', COPY_PROJECT);
    await api.upsert('projects', { ...S.editable(prj, 'projects'), resources: prj.resources.filter((r) => r.type !== 75) });
    const unlisted = await missing(lessons);
    check(unlisted.length === 1 && unlisted[0].lesson.id === 't1-1-import-project', `a Design Model missing from the project is noticed (${unlisted.map((b) => b.why.slice(0, 90)).join('; ') || 'nothing'})`);
    const touched = await apply('t1-1-import-project');
    check(!touched.length && !(await missing(lessons)).length, 'and put back, with nothing else touched');
  }

  console.log('\nStart a section over');
  const inOrder = chain.map((id) => content.solutions[id]);
  const withWork = lessons.filter((l) => l.id !== chain[0]);
  for (const l of [...withWork].reverse()) {
    const at = chain.indexOf(l.id);
    const was = await snapshot();
    const written = [];
    await S.setBack(api, S.startOf(inOrder, at), written, COPY_PROJECT);
    const want = starts.get(l.id);
    const now = await snapshot();
    const odd = [...new Set([...want.keys(), ...now.keys()])].filter((k) => want.get(k) !== now.get(k));
    // Which properties differ, with the start of each value, so a change on the server's side (a new release) shows.
    const how = (k) => {
      const [a, b] = [JSON.parse(want.get(k)), JSON.parse(now.get(k))];
      return [...new Set([...Object.keys(a), ...Object.keys(b)])]
        .filter((p) => stable(a[p]) !== stable(b[p]))
        .map((p) => `\n        ${p}: was ${String(stable(a[p])).slice(0, 1500)}\n        ${' '.repeat(p.length)}  now ${String(stable(b[p])).slice(0, 1500)}`)
        .join('');
    };
    check(!odd.length, `${l.id}: back to where it started (${written.length} set back)${odd.map((k) => `\n      ${k} ${!now.has(k) ? 'is missing' : !want.has(k) ? 'should not be there' : `differs:${how(k)}`}`).join('')}`);
    const gone = await missing([l]);
    const earlier = await missing(lessons.filter((x) => chain.indexOf(x.id) < at));
    check(gone.length === 1 && !earlier.length, `${l.id}: there to do again, and the sections before it still done${earlier.map((a) => `\n      ${a.lesson.id}: ${a.why}`).join('')}`);
    if (l === withWork[0] || ['t1-7-schema-types', 'f42-details'].includes(l.id)) {
      await S.sealWritten(api, written);
      const stuck = await S.undoSolution(api, written);
      await S.listInProject(api, COPY_PROJECT, written.filter((w) => w.before));
      const again = await snapshot();
      const lost = [...was.keys()].filter((k) => was.get(k) !== again.get(k));
      check(!stuck.length && !lost.length, `${l.id}: and undone, as it was${[...stuck, ...lost].map((k) => `\n      ${k}`).join('')}`);
      await S.setBack(api, S.startOf(inOrder, at), [], COPY_PROJECT);
    }
  }
  for (const l of withWork) await apply(l.id);
  const redone = await missing(lessons);
  check(!redone.length, `every section can be done again after that${redone.map((a) => `\n      ${a.lesson.id}: ${a.why}`).join('')}`);
  await new Promise((r) => setTimeout(r, 5000));
  const badAgain = await errors();
  check(!badAgain.length, `and the result compiles${badAgain.map((b) => `\n      ${b}`).join('')}`);

  if (tutorial) {
    console.log('\nUndo');
    const beforeUndo = await api.get('collaborationtypes', `${M}.SensorReading0`);
    await api.upsert('collaborationtypes', { ...editable(S, beforeUndo), description: 'edited by a learner', assembly: { SensorReading: { ...beforeUndo.assembly.SensorReading, configuration: { ...beforeUndo.assembly.SensorReading.configuration, childStreams: [] } } } });
    const w = await apply('t1-6a-speed-handler');
    await S.sealWritten(api, w);
    const left = await S.undoSolution(api, w);
    const restored = await api.get('collaborationtypes', `${M}.SensorReading0`);
    check(!left.length && restored.description === 'edited by a learner' && Object.keys(restored.assembly).length === 1, `a replaced handler comes back as the learner had it${left.length ? ` (left alone: ${left.join(', ')})` : ''}`);
  }

  fs.rmSync(out, { force: true });
  if (!args.includes('--keep')) {
    console.log('\nClean up');
    await clean();
  }
  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
  process.exitCode = failed ? 1 : 0;
}

const editable = (S, o) => S.editable(o);

if (cmd === 'build' && args.length === 3) build(args[0], args[1], args[2]);
else if (cmd === 'test' || cmd === 'clean') await test();
else {
  console.error('Usage: node tools/tutorial.mjs build <starterDir> <finishedDir> <testDir> | test [project] [--keep] | clean');
  process.exit(1);
}
