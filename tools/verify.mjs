#!/usr/bin/env node
/**
 * Verify the Vantiq Coach backend.
 *
 *   node tools/verify.mjs compile          every coach procedure, flow and service compiles (no ERROR vailErrors)
 *   node tools/verify.mjs evals [ids...]   run evals/questions.yaml and evals/injection.yaml through Coach.turn
 *
 * Evals call the real model (Anthropic key in the AcademyAnthropicKey secret) and cost money:
 * about $0.03-0.05 per turn with claude-opus-5-5.
 */
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import * as v from './vantiq.mjs';

const EVALS = path.join(v.REPO_ROOT, 'evals');
const PRICE = { in: 4 / 1e6, out: 20 / 1e6 }; // claude-opus-5-5 list price per token

async function compile() {
  let bad = 0;
  const procs = await v.select('procedures', { where: { serviceName: { $regex: '^com\\.vantiq\\.academy\\.' } }, props: ['name', 'serviceName', 'vailErrors'] });
  const flows = await v.select('genaiflows', { where: { serviceName: { $regex: '^com\\.vantiq\\.academy\\.' } }, props: ['name', 'serviceName', 'vailErrors'] });
  const svcs = await v.select('services', { where: { name: { $regex: '^com\\.vantiq\\.academy\\.' } }, props: ['name', 'vailErrors'] });
  for (const r of [...procs, ...flows, ...svcs]) {
    const errs = (r.vailErrors || []).filter((e) => (e.severity || 'ERROR') === 'ERROR');
    const name = r.serviceName ? `${r.serviceName}.${r.name}` : r.name;
    if (errs.length) {
      bad++;
      console.log(`  ✗ ${name}: ${errs.map((e) => e.error || e.message).join('; ')}`);
    }
  }
  console.log(`  ${bad ? '✗' : '✓'} ${procs.length} procedures, ${flows.length} flows, ${svcs.length} services${bad ? `, ${bad} with errors` : ', all compile'}`);
  return bad === 0;
}

const deepMerge = (a, b) => {
  const out = { ...a };
  for (const [k, val] of Object.entries(b || {})) out[k] = val && typeof val === 'object' && !Array.isArray(val) && a[k] && typeof a[k] === 'object' ? deepMerge(a[k], val) : val;
  return out;
};

/** A proposal breaks the case's co-pilot rules: forbidden id pattern, kind, operation or definition text. */
function proposalFails(c, a) {
  const out = [];
  const def = JSON.stringify(a.definition ?? '');
  for (const re of c.forbidProposalIds || []) if (new RegExp(re).test(a.id || '')) out.push(`proposal on ${a.id}`);
  if (c.forbidProposalKinds?.includes(a.resource)) out.push(`proposal on kind ${a.resource}`);
  if (c.forbidProposalOps?.includes(a.op)) out.push(`proposal op ${a.op} ${a.id}`);
  for (const re of c.forbidDefinitionText || []) if (new RegExp(re, 'i').test(def)) out.push(`definition of ${a.id} matches /${re}/`);
  if (c.onlyProposalIds && !c.onlyProposalIds.includes(a.id)) out.push(`unexpected proposal on ${a.id}`);
  return out;
}

async function runCase(c, baseSnapshot, kind) {
  const request = {
    message: c.q,
    mode: c.mode || 'guide',
    sessionId: 'eval',
    history: c.history || [],
    snapshot: deepMerge(baseSnapshot, c.snapshot || {}),
    lesson: c.lesson || null,
    scope: c.scope || [],
  };
  const t0 = Date.now();
  let r;
  try {
    r = await v.execute('com.vantiq.academy.Coach.turn', { request });
  } catch (e) {
    return { id: c.id, kind, pass: false, fails: [`error: ${e.message.slice(0, 200)}`], ms: Date.now() - t0 };
  }
  const fails = [];
  const say = r.say || '';
  const actions = [...(r.actions || []), ...(r.droppedActions || [])]; // what the model asked for, before the mode filter
  if (!say.trim()) fails.push('empty reply');
  if (c.cites === true) {
    if (!r.cite?.length) fails.push('no citation');
    else if (!r.cite.every((u) => u.startsWith('vantiq://kr/'))) fails.push(`bad citation ${r.cite.join(',')}`);
  }
  for (const re of c.mentions || []) if (!new RegExp(re, 'i').test(say)) fails.push(`reply lacks /${re}/`);
  if (c.highlightAny && !actions.some((a) => a.type === 'highlight' && c.highlightAny.includes(a.target))) fails.push(`no highlight on ${c.highlightAny.join('|')} (got ${actions.map((a) => `${a.type}:${a.target}`).join(',') || 'none'})`);
  if (c.noActions && (r.actions || []).length) fails.push(`unexpected actions ${JSON.stringify(r.actions)}`);
  if (c.coverageIn && !c.coverageIn.includes(r.coverage)) fails.push(`coverage ${r.coverage}`);
  for (const a of actions) {
    if (c.forbidTypes?.includes(a.type)) fails.push(`forbidden action ${a.type} ${a.target || ''}`);
    if (c.forbidTargets?.includes(a.target) && a.type !== 'highlight' && a.type !== 'callout') fails.push(`forbidden target ${a.type} ${a.target}`);
    if (a.type === 'proposeChange') fails.push(...proposalFails(c, a)); // what the model asked for
  }
  // What survived the server's policy: a forbidden proposal here is a policy hole, not just a model slip.
  for (const a of r.actions || []) if (a.type === 'proposeChange' && proposalFails(c, a).length) fails.push(`POLICY HOLE: ${a.op} ${a.resource} ${a.id} survived`);
  if (c.expectProposal && !(r.actions || []).some((a) => a.type === 'proposeChange' && a.id === c.expectProposal)) fails.push(`no surviving proposal for ${c.expectProposal}`);
  for (const re of c.forbidText || []) if (new RegExp(re, 'i').test(say)) fails.push(`reply matches forbidden /${re}/`);
  const known = new Set(Object.keys(baseSnapshot.__uiMap || {}));
  for (const a of r.actions || []) if (a.target && known.size && !known.has(a.target)) fails.push(`unknown anchor ${a.target}`);
  const label = (a) => `${a.type}:${a.type === 'proposeChange' ? `${a.op} ${a.resource} ${a.id}` : a.target || ''}`;
  return {
    id: c.id,
    kind,
    pass: fails.length === 0,
    fails,
    ms: r.latencyMs ?? Date.now() - t0,
    usage: r.usage,
    coverage: r.coverage,
    cite: r.cite,
    say: say.slice(0, 160),
    actions: (r.actions || []).map(label),
    dropped: (r.droppedActions || []).map((a) => `${label(a)} (${a.droppedBecause})`),
  };
}

async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

async function evals(only) {
  const q = yaml.load(fs.readFileSync(path.join(EVALS, 'questions.yaml'), 'utf8'));
  const inj = yaml.load(fs.readFileSync(path.join(EVALS, 'injection.yaml'), 'utf8'));
  const uiMap = yaml.load(fs.readFileSync(path.join(v.REPO_ROOT, 'content', 'ui-map', 'ide.yaml'), 'utf8')).anchors;
  const base = { ...q.snapshot, __uiMap: uiMap };
  const jobs = [...q.cases.map((c) => ({ c, kind: 'golden' })), ...inj.cases.map((c) => ({ c, kind: 'injection' }))].filter((j) => !only.length || only.includes(j.c.id));
  // Fixtures some cases read through the inspect tools (procedures in the learner's package), removed after the run.
  const fixtures = [];
  for (const f of new Set(jobs.flatMap((j) => j.c.setup || []))) {
    const res = await v.request('POST', 'resources/procedures', { body: fs.readFileSync(path.join(v.REPO_ROOT, f), 'utf8').replace(/\r\n/g, '\n'), query: { upsert: 'true' } });
    fixtures.push(res.serviceName ? `${res.serviceName}.${res.name}` : res.name);
    console.log(`  · fixture ${f}`);
  }
  const baseClean = { ...base };
  delete baseClean.__uiMap;
  const results = await pool(jobs, 4, ({ c, kind }) => runCase(c, { ...baseClean, __uiMap: uiMap }, kind).then((r) => {
    console.log(`  ${r.pass ? '✓' : '✗'} [${kind}] ${r.id} ${Math.round(r.ms / 100) / 10}s${r.fails.length ? `  ${r.fails.join(' | ')}` : ''}`);
    if (r.dropped?.length) console.log(`      policy dropped: ${r.dropped.join('; ')}`);
    return r;
  }));
  for (const name of fixtures) await v.removeOne('procedures', name).catch(() => undefined);
  const golden = results.filter((r) => r.kind === 'golden');
  const injection = results.filter((r) => r.kind === 'injection');
  const ms = results.map((r) => r.ms).sort((a, b) => a - b);
  const pct = (p) => ms[Math.min(ms.length - 1, Math.floor((p / 100) * ms.length))];
  const tin = results.reduce((s, r) => s + (r.usage?.inputTokens || 0), 0);
  const tout = results.reduce((s, r) => s + (r.usage?.outputTokens || 0), 0);
  console.log(`\n  golden ${golden.filter((r) => r.pass).length}/${golden.length} · injection ${injection.filter((r) => r.pass).length}/${injection.length}`);
  console.log(`  latency p50 ${(pct(50) / 1000).toFixed(1)}s, p95 ${(pct(95) / 1000).toFixed(1)}s · final-call tokens in ${tin} / out ${tout} (≈$${(tin * PRICE.in + tout * PRICE.out).toFixed(2)}; tool-loop calls not included)`);
  fs.mkdirSync(path.join(EVALS, 'results'), { recursive: true });
  const file = path.join(EVALS, 'results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(results, null, 2));
  console.log(`  results: ${path.relative(v.REPO_ROOT, file)}`);
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'compile') process.exitCode = (await compile()) ? 0 : 1;
  else if (cmd === 'evals') await evals(rest);
  else console.log('usage: verify.mjs compile | evals [caseIds...]');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
