#!/usr/bin/env node
/**
 * Install (or upgrade) the Vantiq Coach kit into a namespace on any Vantiq server.
 *
 *   node tools/install.mjs --url https://server --namespace <ns> [options]
 *
 * The access token comes from VANTIQ_INSTALL_TOKEN (environment or tools/.env, both git-ignored);
 * create it in the target namespace (Administer > Advanced > Access Tokens). It is never printed.
 * The install stops unless the token belongs to --namespace.
 *
 * Options
 *   --dry-run            preflight and plan only; writes nothing
 *   --model <id>         LLM model for TutorLLM (default anthropic/claude-opus-5-5; kept on upgrade unless given)
 *   --kb-url <url>       KB MCP server (default https://dev.vantiq.com/mcp/com.vantiq.KB.KB; kept on upgrade unless given)
 *   --smoke              after installing, run one real coach turn (needs AcademyAnthropicKey; costs one model call)
 *   --no-build           upload the existing dist/coach.html instead of rebuilding it
 *   --skip-drift         do not check the UI map against the server's IDE build
 *   --use-dev-token      use the token in .mcp.json instead of VANTIQ_INSTALL_TOKEN (maintainers only)
 *
 *   node tools/install.mjs --uninstall --url https://server --namespace <ns> --yes [--include-secrets]
 *     Deletes the kit: project, page, flow, procedures, services, source, LLM and types (the audit log and
 *     usage records go with their types). Secrets are kept unless --include-secrets. Not allowed with
 *     --use-dev-token.
 *
 * What it never does: set secret values (the administrator sets them in the IDE), touch resources
 * outside com.vantiq.academy, or change anything when the token's namespace is not --namespace.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as v from './vantiq.mjs';

const KIT = 'com.vantiq.academy';
const ROOT = path.join(v.REPO_ROOT, 'VantiqAcademy');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(v.REPO_ROOT, 'tools', 'project-manifest.json'), 'utf8'));
const PKG = JSON.parse(fs.readFileSync(path.join(v.REPO_ROOT, 'package.json'), 'utf8'));
const PAGE_DOC = 'public/coach/index.html';
const OLD_PAGE_DOC = 'public/academy/coach/index.html'; // the first address: redirects, so old links keep working
const PAGE_FILE = path.join(v.REPO_ROOT, 'dist', 'coach.html');
const CODES_DOC = 'coach/video-codes.json'; // not public: only signed-in users of the namespace can read it
// The page in Japanese and Korean: language packs next to the page (public, like it), loaded by learners who read it so.
const LANG_DOCS = ['ja', 'ko'].map((l) => ({ doc: `public/coach/lang-${l}.json`, file: path.join(v.REPO_ROOT, 'dist', `lang-${l}.json`) }));
const REDIRECT_FILE = path.join(v.REPO_ROOT, 'shell', 'redirect.html');
const DEFAULT_MODEL = 'anthropic/claude-opus-5-5';
const DEFAULT_KB = 'https://dev.vantiq.com/mcp/com.vantiq.KB.KB';

// ----- arguments -----
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const URL_ARG = (opt('url') || '').replace(/\/$/, '');
const NS = opt('namespace') || '';
const DRY = flag('dry-run');
const UNINSTALL = flag('uninstall');
const DEV_TOKEN = flag('use-dev-token');
const TOKEN = DEV_TOKEN ? v.VANTIQ_TOKEN : process.env.VANTIQ_INSTALL_TOKEN || '';

const ok = (m) => console.log(`  ✓ ${m}`);
const warn = (m) => console.log(`  ! ${m}`);
const info = (m) => console.log(`  · ${m}`);
class Stop extends Error {}
const stop = (m) => {
  throw new Stop(m);
};

if (!URL_ARG || !NS) {
  console.log('usage: node tools/install.mjs --url https://server --namespace <ns> [--dry-run] [--model id] [--kb-url url] [--smoke]');
  console.log('       node tools/install.mjs --uninstall --url https://server --namespace <ns> --yes [--include-secrets]');
  process.exit(2);
}
if (!TOKEN) {
  console.log('Set VANTIQ_INSTALL_TOKEN (environment or tools/.env) to an access token created in the target namespace.');
  process.exit(2);
}
const c = v.createClient(URL_ARG, TOKEN);

// ----- kit files -----
/** Server bookkeeping is not part of a definition: the target assigns its own. */
function portable(def) {
  const out = {};
  for (const [k, val] of Object.entries(def)) if (k === 'ars_properties' || (!k.startsWith('ars_') && k !== '_id')) out[k] = val;
  return out;
}
const readJson = (...p) => portable(JSON.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8')));
const kitDir = (kind) => path.join(ROOT, kind, ...KIT.split('.'));
const listKit = (kind, ext) => (fs.existsSync(kitDir(kind)) ? fs.readdirSync(kitDir(kind)).filter((f) => f.endsWith(ext)).sort() : []);

const kit = {
  secrets: fs.readdirSync(path.join(ROOT, 'secrets')).map((f) => readJson('secrets', f)),
  types: listKit('types', '.json').map((f) => readJson('types', ...KIT.split('.'), f)),
  llms: listKit('llms', '.json').map((f) => readJson('llms', ...KIT.split('.'), f)),
  sources: listKit('sources', '.json').map((f) => readJson('sources', ...KIT.split('.'), f)),
  services: listKit('services', '.json').map((f) => readJson('services', ...KIT.split('.'), f)),
  flows: listKit('genaiflows', '.json').map((f) => readJson('genaiflows', ...KIT.split('.'), f)),
  // Coach.turn calls the Coach.reason flow, so it is saved after the flow; everything else before it.
  procedures: listKit('procedures', '.vail').map((f) => ({ file: f, script: fs.readFileSync(path.join(kitDir('procedures'), f), 'utf8').replace(/\r\n/g, '\n') })),
};
const flowId = (f) => `${f.serviceName}:${f.name}`;
const procName = (file) => `${KIT}.${file.replace(/\.vail$/, '').replace('_', '.')}`;

// ----- preflight -----
async function tokenInfo() {
  const r = await fetch(`${URL_ARG}/authenticate`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!r.ok) stop(`The token was not accepted by ${URL_ARG} (HTTP ${r.status}).`);
  const body = await r.json();
  const parts = String(body.idToken || '').split('.');
  if (parts.length !== 3) stop('Could not read the token details (no ID token from /authenticate).');
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  return { namespace: claims.namespace, user: claims.preferredUsername || claims.username, profiles: claims.profiles || [] };
}

async function preflight() {
  console.log(`\nPreflight: ${URL_ARG}, namespace ${NS}`);
  const status = await (await fetch(`${URL_ARG}/api/v1/_status`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json().catch(() => null);
  const version = status?.buildInfo?.version || '?';
  const supported = new Set((status?.peers || []).flatMap((p) => p.supportedResources || []));
  ok(`server ${version}`);
  if (supported.size && (!supported.has('genaiflows') || !supported.has('llms'))) stop('This server has no GenAI procedures or LLM resources; the coach needs both (Vantiq 1.40 or later with GenAI enabled).');

  const t = await tokenInfo();
  if (t.namespace !== NS) stop(`The token belongs to namespace ${t.namespace}, not ${NS}. Nothing was changed.`);
  ok(`token for ${t.user} in ${NS}`);
  const admin = t.profiles.some((p) => p === `${NS}.admin` || p.startsWith(`${NS}.admin`));
  if (admin) ok('namespace administrator');
  else warn('the token user is not an administrator of this namespace; creating secrets or the project may be refused');

  if (!flag('skip-drift')) {
    const d = spawnSync(process.execPath, [path.join(v.REPO_ROOT, 'tools', 'drift.mjs'), URL_ARG], { encoding: 'utf8' });
    const summary = (d.stdout || '').trim().split('\n').filter((l) => /anchors|missing/.test(l)).map((l) => l.trim());
    if (d.status === 0) ok(`UI map matches this IDE build (${summary.slice(-1)[0] || 'drift check passed'})`);
    else warn(`UI map drift on this IDE build; some lesson steps may not find their controls:\n      ${(d.stdout || d.stderr || '').trim().split('\n').slice(-12).join('\n      ')}`);
  }

  const project = await c.selectOne('projects', v.PROJECT_NAME);
  const turn = await c.selectOne('procedures', `${KIT}.Coach.turn`);
  const upgrade = !!(project || turn);
  info(upgrade ? `kit already present (project ${project ? 'yes' : 'no'}): this is an upgrade` : 'fresh install');
  return { version, upgrade, user: t.user };
}

// ----- plan -----
async function exists(kind, id) {
  return !!(await c.selectOne(kind, id));
}

async function plan() {
  console.log('\nPlan');
  const rows = [];
  for (const s of kit.secrets) rows.push(['secrets', s.name, (await exists('secrets', s.name)) ? 'keep (value untouched)' : 'create empty']);
  for (const x of kit.types) rows.push(['types', x.name, (await exists('types', x.name)) ? 'update' : 'create']);
  for (const x of kit.llms) rows.push(['llms', x.name, (await exists('llms', x.name)) ? 'update (model kept)' : 'create']);
  for (const x of kit.sources) rows.push(['sources', x.name, (await exists('sources', x.name)) ? 'update (KB url kept)' : 'create']);
  for (const x of kit.services) rows.push(['services', x.name, (await exists('services', x.name)) ? 'update' : 'create']);
  for (const p of kit.procedures) rows.push(['procedures', procName(p.file), (await exists('procedures', procName(p.file))) ? 'update' : 'create']);
  for (const f of kit.flows) rows.push(['genaiflows', flowId(f), (await exists('genaiflows', flowId(f))) ? 'update' : 'create']);
  for (const doc of [PAGE_DOC, OLD_PAGE_DOC, CODES_DOC, ...LANG_DOCS.map((x) => x.doc)]) rows.push(['documents', doc, (await exists('documents', doc)) ? 'replace' : 'create']);
  rows.push(['projects', v.PROJECT_NAME, (await exists('projects', v.PROJECT_NAME)) ? 'update' : 'create']);
  for (const [k, id, what] of rows) info(`${what.padEnd(24)} ${k} ${id}`);
  return rows;
}

// ----- install -----
const errorsOf = (def) => (Array.isArray(def?.vailErrors) ? def.vailErrors.filter((e) => (e.severity || 'ERROR') === 'ERROR') : []);
const msgOf = (e) => {
  const m = typeof e.error === 'object' && e.error ? e.error.message : e.error || e.message || JSON.stringify(e);
  const line = e.location?.startPosition?.line;
  return typeof line === 'number' ? `line ${line + 1}: ${m}` : m;
};

async function saveProcedure(p) {
  await c.request('POST', 'resources/procedures', { body: p.script, query: { upsert: 'true' } });
  return errorsOf(await c.selectOne('procedures', procName(p.file)));
}

async function install(pre) {
  console.log('\nInstall');
  // Secrets: created empty, never overwritten. The administrator sets the values in the IDE.
  for (const s of kit.secrets) {
    if (await exists('secrets', s.name)) continue;
    await c.insert('secrets', { name: s.name, description: s.description });
    ok(`secret ${s.name} created (empty)`);
  }
  for (const x of kit.types) await c.upsert('types', x);
  ok(`${kit.types.length} types`);

  // LLM and source: keep an administrator's model and KB url on upgrade unless a flag says otherwise.
  for (const x of kit.llms) {
    const cur = await c.selectOne('llms', x.name);
    const modelName = opt('model') || cur?.modelName || DEFAULT_MODEL;
    await c.upsert('llms', { ...x, modelName, config: { ...x.config, ...(cur?.config || {}), apiKeySecret: x.config.apiKeySecret } });
    ok(`LLM ${x.name} (${modelName})`);
  }
  for (const x of kit.sources) {
    const cur = await c.selectOne('sources', x.name);
    const uri = opt('kb-url') || cur?.config?.uri || DEFAULT_KB;
    await c.upsert('sources', { ...x, config: { ...x.config, uri } });
    ok(`source ${x.name} (${uri})`);
  }

  // Services first without an interface (their procedures do not exist yet on a fresh install).
  for (const s of kit.services) if (!(await exists('services', s.name))) await c.insert('services', { name: s.name, active: true, interface: [] });

  const turnFile = 'Coach_turn.vail';
  const before = kit.procedures.filter((p) => p.file !== turnFile);
  const after = kit.procedures.filter((p) => p.file === turnFile);
  const failed = new Map();
  for (const p of before) failed.set(p.file, await saveProcedure(p));
  for (const f of kit.flows) await c.upsert('genaiflows', f);
  ok(`${kit.flows.length} GenAI flow`);
  for (const p of after) failed.set(p.file, await saveProcedure(p));
  // A second pass resolves references between procedures saved in the wrong order.
  for (const [file, errs] of [...failed]) if (errs.length) failed.set(file, await saveProcedure(kit.procedures.find((p) => p.file === file)));
  const bad = [...failed].filter(([, e]) => e.length);
  if (bad.length) for (const [file, errs] of bad) warn(`${procName(file)}: ${errs.map(msgOf).slice(0, 3).join(' | ')}`);
  else ok(`${kit.procedures.length} procedures compile`);

  for (const s of kit.services) await c.upsert('services', s);
  ok(`${kit.services.length} services with their interfaces`);

  if (!flag('no-build')) {
    const b = spawnSync(process.execPath, [path.join(v.REPO_ROOT, 'shell', 'build.mjs')], { encoding: 'utf8' });
    if (b.status !== 0) stop(`The coach page did not build:\n${b.stdout}\n${b.stderr}`);
  }
  if (!fs.existsSync(PAGE_FILE)) stop('dist/coach.html is missing: run npm run build.');
  await c.uploadDocument(PAGE_DOC, fs.readFileSync(PAGE_FILE), 'text/html');
  await c.uploadDocument(OLD_PAGE_DOC, fs.readFileSync(REDIRECT_FILE), 'text/html');
  await c.uploadDocument(CODES_DOC, fs.readFileSync(path.join(v.REPO_ROOT, 'dist', 'video-codes.json')), 'application/json');
  for (const x of LANG_DOCS) if (fs.existsSync(x.file)) await c.uploadDocument(x.doc, fs.readFileSync(x.file), 'application/json');
  ok(`coach page ${PAGE_DOC} (${OLD_PAGE_DOC} redirects to it), in English, Japanese and Korean`);

  // Project: the manifest's resource list; entries the IDE added (positions, folders) are kept.
  const existing = await c.selectOne('projects', v.PROJECT_NAME);
  const prior = new Map((existing?.resources || []).map((e) => [e.resourceReference, e]));
  const stamp = `\n\nKit ${PKG.version}, installed ${new Date().toISOString().slice(0, 10)} by ${pre.user}.`;
  await c.upsert('projects', {
    name: v.PROJECT_NAME,
    type: 'dev',
    options: { ...(existing?.options || {}), description: MANIFEST.description + stamp },
    resources: MANIFEST.resources.map((ref) => prior.get(ref) || { resourceReference: ref }),
    ars_properties: { ...(existing?.ars_properties || {}), importedProject: true },
  });
  ok(`project ${v.PROJECT_NAME} (${MANIFEST.resources.length} resources)`);
}

// ----- verify -----
async function verify() {
  console.log('\nVerify');
  let problems = 0;
  for (const s of kit.services) {
    const e = errorsOf(await c.selectOne('services', s.name));
    if (e.length) {
      problems++;
      warn(`service ${s.name}: ${e.map(msgOf).join(' | ')}`);
    }
  }
  for (const f of kit.flows) {
    const e = errorsOf(await c.selectOne('genaiflows', flowId(f)));
    if (e.length) {
      problems++;
      warn(`flow ${flowId(f)}: ${e.map(msgOf).join(' | ')}`);
    }
  }
  for (const p of kit.procedures) {
    const e = errorsOf(await c.selectOne('procedures', procName(p.file)));
    if (e.length) {
      problems++;
      warn(`${procName(p.file)}: ${e.map(msgOf).join(' | ')}`);
    }
  }
  if (!problems) ok('every procedure, flow and service compiles');

  try {
    const cfg = await c.execute(`${KIT}.Coach.config`, {});
    ok(`Coach.config: coach ${cfg.llmEnabled ? 'on' : 'off'}, co-pilot ${cfg.copilotEnabled ? 'on' : 'off'}, ${cfg.dailyTurnLimit} turns a day`);
    const pol = await c.execute(`${KIT}.Coach.policy`, {
      actions: [{ type: 'highlight', target: 'nav.add' }, { type: 'proposeChange', op: 'update', resource: 'procedures', id: `${KIT}.Coach.turn`, definition: { script: 'x' } }],
      mode: 'copilot',
      lesson: null,
      scope: ['com.vantiq.*'],
    });
    if (pol.kept.length === 1 && pol.dropped.length === 1) ok('Coach.policy keeps a highlight and blocks a change to the kit');
    else {
      problems++;
      warn(`Coach.policy returned ${JSON.stringify(pol).slice(0, 200)}`);
    }
  } catch (e) {
    problems++;
    warn(`running the coach procedures failed: ${e.message.slice(0, 300)}`);
  }

  let kbReady = false;
  try {
    const subjects = await c.execute(`${KIT}.Kb.subjects`, {});
    kbReady = Array.isArray(subjects) && subjects.length > 0;
    if (kbReady) ok(`knowledge base reachable (${subjects.length} subjects)`);
    else warn('knowledge base returned no subjects');
  } catch (e) {
    if (/Unauthorized|401/.test(e.message)) warn('the KB server rejected AcademyKbToken (401). Its value must be the whole header value, "Bearer <token>", with the word Bearer and a space. Reactivate KbSource after changing it.');
    else info(`knowledge base not reachable yet (${e.message.slice(0, 120)}). Expected until AcademyKbToken is set and KbSource reactivated.`);
  }

  const pageUrl = `${URL_ARG}/ui/docs/NS/${encodeURIComponent(NS)}/coach/index.html`;
  const page = await fetch(pageUrl);
  const framable = !page.headers.get('x-frame-options');
  if (page.ok && /text\/html/.test(page.headers.get('content-type') || '') && framable) ok('coach page is served as HTML, anonymously, and may frame the IDE');
  else {
    problems++;
    warn(`coach page: HTTP ${page.status}, ${page.headers.get('content-type')}, X-Frame-Options ${page.headers.get('x-frame-options') || 'none'}`);
  }

  let coachReady = null; // null = not tried (no --smoke)
  if (flag('smoke')) {
    try {
      const r = await c.execute(`${KIT}.Coach.turn`, { request: { message: 'Where do I create a new type?', mode: 'guide', sessionId: 'eval', history: [], snapshot: { ns: NS, anchors: ['nav.add'] }, lesson: null, scope: [] } });
      coachReady = !r.refused && !!r.say;
      if (!coachReady) warn(`coach turn returned no answer: ${JSON.stringify(r).slice(0, 200)}`);
      else ok(`coach turn answered in ${Math.round((r.latencyMs || 0) / 100) / 10}s: "${r.say.slice(0, 90).replace(/\n/g, ' ')}…"`);
    } catch (e) {
      coachReady = false;
      warn(`coach turn failed (is AcademyAnthropicKey set?): ${e.message.slice(0, 300)}`);
    }
  }
  return { problems, kbReady, coachReady, pageUrl };
}

// ----- uninstall -----
async function uninstall() {
  if (DEV_TOKEN) stop('Uninstall is not allowed with --use-dev-token (it would remove the working kit).');
  const t = await tokenInfo();
  if (t.namespace !== NS) stop(`The token belongs to namespace ${t.namespace}, not ${NS}. Nothing was changed.`);
  const targets = [
    ['projects', v.PROJECT_NAME],
    ['documents', PAGE_DOC],
    ['documents', OLD_PAGE_DOC],
    ['documents', CODES_DOC],
    ...LANG_DOCS.map((x) => ['documents', x.doc]),
    ...kit.flows.map((f) => ['genaiflows', flowId(f)]),
    ...kit.procedures.map((p) => ['procedures', procName(p.file)]),
    ...kit.services.map((s) => ['services', s.name]),
    ...kit.sources.map((s) => ['sources', s.name]),
    ...kit.llms.map((s) => ['llms', s.name]),
    ...kit.types.map((s) => ['types', s.name]),
    ...(flag('include-secrets') ? kit.secrets.map((s) => ['secrets', s.name]) : []),
  ];
  const present = [];
  for (const [k, id] of targets) if (await exists(k, id)) present.push([k, id]);
  console.log(`\nUninstall from ${NS}: ${present.length} resources${flag('include-secrets') ? ' (secrets included)' : ' (secrets kept)'}`);
  for (const [k, id] of present) info(`${k} ${id}`);
  if (!flag('yes')) {
    console.log('\nNothing deleted. Add --yes to delete these resources; the CoachAction audit log and CoachUsage records are deleted with their types.');
    return;
  }
  for (const [k, id] of present) {
    try {
      await c.removeOne(k, id);
    } catch (e) {
      if (e.status !== 404) warn(`${k} ${id}: ${e.message.slice(0, 160)}`);
    }
  }
  ok(`deleted ${present.length} resources`);
}

// ----- main -----
try {
  if (UNINSTALL) await uninstall();
  else {
    const pre = await preflight();
    await plan();
    if (DRY) console.log('\nDry run: nothing was changed.');
    else {
      await install(pre);
      const res = await verify();
      console.log(`\n${res.problems ? '✗ Installed with problems (see above).' : '✓ Installed.'} Coach page: ${res.pageUrl}`);
      const steps = [];
      if (res.coachReady !== true) steps.push(`Set the secret AcademyAnthropicKey to an Anthropic API key${res.coachReady === null ? ' (if not set yet; --smoke checks it)' : ''}.`);
      if (!res.kbReady) {
        steps.push('Set the secret AcademyKbToken to the KB server Authorization value, "Bearer <token>".');
        steps.push('Reactivate the source com.vantiq.academy.KbSource (deactivate, save, activate, save).');
      }
      if (steps.length) {
        console.log('\nNext steps for the administrator (secrets are under Administer > Advanced > Secrets in the IDE):');
        steps.forEach((s, i) => console.log(`  ${i + 1}. ${s}`));
        console.log(`  ${steps.length + 1}. Run the install again with --smoke to confirm the knowledge base and the coach answer.`);
      } else console.log('\nThe coach is ready: learners sign in to the IDE and open the coach page.');
      console.log('Optional: insert an AcademyConfig record with id "default" to turn the coach or co-pilot off or change the daily limit (docs/ADMIN.md).');
      process.exitCode = res.problems ? 1 : 0;
    }
  }
} catch (e) {
  console.log(`\n✗ ${e instanceof Stop ? e.message : `Install failed: ${e.message}`}`);
  process.exitCode = 1;
}
