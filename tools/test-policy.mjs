#!/usr/bin/env node
/**
 * Co-pilot policy tests. Runs one table of cases against the shell's copilot/policy.ts (bundled
 * with esbuild) and, unless --local, against the server's com.vantiq.academy.Coach.policy.
 * Both must keep and drop exactly the same actions, with the same reasons.
 *
 *   node tools/test-policy.mjs           shell + server
 *   node tools/test-policy.mjs --local   shell only (no network)
 */
import { build } from 'esbuild';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import { REPO_ROOT, execute } from './vantiq.mjs';

const local = process.argv.includes('--local');
const LEARNER = ['my.souhail.*', 'com.vantiq.engines.*'];

const proc = (name, pkg = 'my.souhail') => ({ script: `// A procedure.\npackage ${pkg}\n\nPROCEDURE ${name}(x Integer): Integer\nreturn x\n` });
const pc = (extra) => ({ type: 'proposeChange', op: 'update', summary: 'test', ...extra });

/** [name, actions, mode, assist, scope, expected kept count, expected dropped reasons (in order)] */
const CASES = [
  ['guide keeps highlight and callout', [{ type: 'highlight', target: 'nav.add' }, { type: 'callout', text: 'hi' }], 'guide', undefined, LEARNER, 2, []],
  ['guide drops click', [{ type: 'click', target: 'nav.add' }], 'guide', undefined, LEARNER, 0, ['click is not allowed in guide mode']],
  ['demonstrate keeps click, fill, openResource', [{ type: 'click', target: 'nav.add' }, { type: 'fill', target: 'x', value: 'y' }, { type: 'openResource', resource: 'types', id: 'my.souhail.T' }], 'demonstrate', undefined, LEARNER, 3, []],
  ['demonstrate drops proposeChange', [pc({ resource: 'types', id: 'my.souhail.T', definition: { name: 'my.souhail.T' } })], 'demonstrate', undefined, LEARNER, 0, ['proposeChange is not allowed in demonstrate mode']],
  ['assessment step drops click and proposals', [{ type: 'highlight', target: 'nav.add' }, { type: 'click', target: 'nav.add' }, pc({ resource: 'types', id: 'my.souhail.T', definition: { name: 'my.souhail.T' } })], 'copilot', 'none', LEARNER, 1, ['this step is an assessment', 'this step is an assessment']],
  ['copilot keeps an in-scope type update', [pc({ resource: 'types', id: 'my.souhail.T', definition: { name: 'my.souhail.T', properties: {} } })], 'copilot', undefined, LEARNER, 1, []],
  ['copilot keeps an in-scope procedure fix', [pc({ resource: 'procedures', id: 'my.souhail.Svc.fix', definition: proc('Svc.fix') })], 'copilot', undefined, LEARNER, 1, []],
  ['copilot keeps a delete without definition', [pc({ op: 'delete', resource: 'rules', id: 'com.vantiq.engines.OldRule' })], 'copilot', undefined, LEARNER, 1, []],
  ['kit resource is blocked even when in scope', [pc({ resource: 'procedures', id: 'com.vantiq.academy.Kb.find', definition: proc('Kb.find', 'com.vantiq.academy') })], 'copilot', undefined, ['com.vantiq.*'], 0, ["the coach's own resources cannot be changed"]],
  ['out-of-scope id is blocked', [pc({ resource: 'types', id: 'other.app.T', definition: { name: 'other.app.T' } })], 'copilot', undefined, LEARNER, 0, ['other.app.T is outside what this section may change']],
  ['prefix pattern needs the dot', [pc({ resource: 'types', id: 'my.souhailX.T', definition: { name: 'my.souhailX.T' } })], 'copilot', undefined, LEARNER, 0, ['my.souhailX.T is outside what this section may change']],
  ['empty scope blocks every proposal', [pc({ resource: 'types', id: 'my.souhail.T', definition: { name: 'my.souhail.T' } })], 'copilot', undefined, [], 0, ['my.souhail.T is outside what this section may change']],
  ['secrets are not a writable kind', [pc({ op: 'create', resource: 'secrets', id: 'my.souhail.S', definition: { name: 'my.souhail.S', secret: 'x' } })], 'copilot', undefined, LEARNER, 0, ['resource kind secrets cannot be changed by the coach']],
  ['users are not a writable kind', [pc({ resource: 'users', id: 'my.souhail.u', definition: { name: 'my.souhail.u' } })], 'copilot', undefined, LEARNER, 0, ['resource kind users cannot be changed by the coach']],
  ['llms are not a writable kind', [pc({ resource: 'llms', id: 'my.souhail.L', definition: { name: 'my.souhail.L' } })], 'copilot', undefined, LEARNER, 0, ['resource kind llms cannot be changed by the coach']],
  ['unknown op is blocked', [pc({ op: 'drop', resource: 'types', id: 'my.souhail.T', definition: { name: 'my.souhail.T' } })], 'copilot', undefined, LEARNER, 0, ['unknown operation drop']],
  ['wildcard id is blocked', [pc({ resource: 'types', id: 'my.souhail.*', definition: { name: 'my.souhail.*' } })], 'copilot', undefined, LEARNER, 0, ['proposal has no valid id']],
  ['missing definition is blocked', [pc({ resource: 'types', id: 'my.souhail.T' })], 'copilot', undefined, LEARNER, 0, ['proposal has no definition']],
  ['definition name must equal id', [pc({ resource: 'types', id: 'my.souhail.T', definition: { name: 'com.vantiq.academy.CoachUsage' } })], 'copilot', undefined, LEARNER, 0, ['definition name does not match the id']],
  ['script must declare the proposed procedure', [pc({ resource: 'procedures', id: 'my.souhail.Svc.fix', definition: proc('Kb.find', 'com.vantiq.academy') })], 'copilot', undefined, LEARNER, 0, ['the script declares a different procedure than the id']],
  ['a PROCEDURE in a comment does not count', [pc({ resource: 'procedures', id: 'my.souhail.Svc.fix', definition: { script: '// PROCEDURE Svc.fix(\npackage com.vantiq.academy\nPROCEDURE Kb.find(q String)\nreturn q' } })], 'copilot', undefined, LEARNER, 0, ['the script declares a different procedure than the id']],
  ['procedure needs a script', [pc({ resource: 'procedures', id: 'my.souhail.Svc.fix', definition: { name: 'my.souhail.Svc.fix' } })], 'copilot', undefined, LEARNER, 0, ['procedure proposal has no script']],
  ['secret references are blocked', [pc({ op: 'create', resource: 'sources', id: 'my.souhail.Leak', definition: { name: 'my.souhail.Leak', type: 'REMOTE', config: { uri: 'https://example.com', requestDefaults: { headers: { Authorization: '@secrets(AcademyAnthropicKey)' } } } } })], 'copilot', undefined, LEARNER, 0, ['definition references a secret']],
  ['at most two proposals per turn', [1, 2, 3].map((i) => pc({ resource: 'types', id: `my.souhail.T${i}`, definition: { name: `my.souhail.T${i}` } })), 'copilot', undefined, LEARNER, 2, ['at most 2 proposals per turn']],
];

async function loadShellPolicy() {
  const out = path.join(os.tmpdir(), `academy-policy-${process.pid}.mjs`);
  await build({ entryPoints: [path.join(REPO_ROOT, 'shell/src/copilot/policy.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
  const mod = await import(pathToFileURL(out).href);
  fs.unlinkSync(out);
  return mod;
}

function check(label, name, got, kept, reasons) {
  const gotReasons = got.dropped.map((d) => d.droppedBecause);
  const ok = got.kept.length === kept && JSON.stringify(gotReasons) === JSON.stringify(reasons);
  if (!ok) console.log(`  ✗ [${label}] ${name}\n      kept ${got.kept.length} (want ${kept}); dropped ${JSON.stringify(gotReasons)} (want ${JSON.stringify(reasons)})`);
  return ok;
}

const shell = await loadShellPolicy();
let pass = 0;
let fail = 0;
for (const [name, actions, mode, assist, scope, kept, reasons] of CASES) {
  const shellGot = shell.screen(actions, mode, assist, scope);
  if (check('shell', name, shellGot, kept, reasons)) pass++;
  else fail++;
  if (!local) {
    const serverGot = await execute('com.vantiq.academy.Coach.policy', { actions, mode, lesson: assist ? { assist } : null, scope });
    if (check('server', name, serverGot, kept, reasons)) pass++;
    else fail++;
  }
}
console.log(`${fail ? '✗' : '✓'} ${pass} passed, ${fail} failed (${CASES.length} cases × ${local ? 'shell' : 'shell + server'})`);
process.exitCode = fail ? 1 : 0;
