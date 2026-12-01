// Puts sm_Academy_Install back into the demo's starting state: no my.partner.DogSchema, and the broken
// my.partner.averageOf (the co-pilot repair fixture). With --page it also uploads dist/coach.html there.
// With --clean it deletes both demo resources instead (after recording).
// Token: VANTIQ_INSTALL_TOKEN (tools/.env).
import fs from 'node:fs';
import path from 'node:path';
import * as v from '../../../tools/vantiq.mjs';

const c = v.createClient('https://dev.vantiq.com', process.env.VANTIQ_INSTALL_TOKEN);
const PKG = 'my.partner';

try {
  await c.removeOne('types', `${PKG}.DogSchema`);
  console.log(`deleted ${PKG}.DogSchema`);
} catch (e) {
  console.log(`${PKG}.DogSchema: ${String(e.message || e).slice(0, 80)}`);
}

if (process.argv.includes('--clean')) {
  // After recording: remove the demo procedure too (the next recording's reset puts it back).
  await c.removeOne('procedures', `${PKG}.averageOf`).catch(() => null);
  console.log(`deleted ${PKG}.averageOf`);
  process.exit(0);
}

const fixture = fs.readFileSync(path.join(v.REPO_ROOT, 'evals', 'fixtures', 'averageOf.vail'), 'utf8').replace(/^package my\.souhail$/m, `package ${PKG}`);
await c.upsert('procedures', fixture).catch(() => null); // saving a procedure with errors still stores it
const p = await c.selectOne('procedures', `${PKG}.averageOf`);
console.log(`${PKG}.averageOf: ${(p.vailErrors || []).length} compile errors (expected > 0)`);

if (process.argv.includes('--page')) {
  await c.uploadDocument('public/academy/coach/index.html', fs.readFileSync(path.join(v.REPO_ROOT, 'dist', 'coach.html')), 'text/html');
  console.log('uploaded the coach page');
}
