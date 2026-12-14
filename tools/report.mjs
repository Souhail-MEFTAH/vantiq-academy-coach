#!/usr/bin/env node
/**
 * Cohort report: who started and finished each section of each lab, and the steps where learners get stuck.
 *
 *   node tools/report.mjs [--days 30] [--json]                                  the namespace in .mcp.json
 *   node tools/report.mjs --url https://server --namespace <ns> [--days 30]     with VANTIQ_INSTALL_TOKEN (env or tools/.env)
 *
 * Reads com.vantiq.academy.Progress.report, which the Coach Shell feeds as learners work. A step's stuck score
 * weighs skips (3), coach questions (2), hints (1), Show me (0.5) per learner who reached it, plus time on the step.
 */
import { loadContent } from './content.mjs';
import * as v from './vantiq.mjs';

const argv = process.argv.slice(2);
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const url = opt('url');
const ns = opt('namespace');
const days = Number(opt('days') || 30);
const token = url ? (argv.includes('--use-dev-token') ? v.VANTIQ_TOKEN : process.env.VANTIQ_INSTALL_TOKEN) : v.VANTIQ_TOKEN;
if (url && !token) {
  console.log('Set VANTIQ_INSTALL_TOKEN (environment or tools/.env) to a token for that namespace.');
  process.exit(2);
}
const c = v.createClient(url || v.VANTIQ_URL, token);

// Lesson (unit), section and step titles from the content, in course order: a unit's lectures, then each lab's walkthroughs and sections.
const content = loadContent();
const lessons = new Map(content.lessons.map((l) => [l.id, l]));
const labsById = new Map(content.labs.map((l) => [l.id, l]));
const groups = content.courses.flatMap((course) =>
  course.units.map((u) => ({ title: u.title === course.title ? u.title : `${course.title}: ${u.title}`, ids: u.topics.flatMap((t) => (t.kind === 'video' ? [t.section] : [...(labsById.get(t.lab)?.walkthrough || []), ...(labsById.get(t.lab)?.sections || [])])) })),
);
// Before 2026-12-14 a lab's videos were one section "<lab>-video" with a step "watch-<video id>" per video.
const title = (id) => lessons.get(id)?.title || (/-video$/.test(id) ? `Videos of ${id.replace(/-video$/, '')} (before lessons)` : id);
const stepTitle = (lessonId, stepId) => lessons.get(lessonId)?.steps.find((s) => s.id === stepId)?.title || lessons.get(`v-${stepId.replace(/^watch-/, '')}`)?.title || stepId;
const pad = (s, n) => String(s ?? '').slice(0, n).padEnd(n);
const num = (x, n = 4) => String(x ?? '–').padStart(n);
const secs = (x) => (x == null ? '   –' : x >= 60 ? `${Math.floor(x / 60)}m${String(x % 60).padStart(2, '0')}`.padStart(5) : `${x}s`.padStart(5));

const r = await c.execute('com.vantiq.academy.Progress.report', { days });
if (argv.includes('--json')) {
  console.log(JSON.stringify(r, null, 2));
  process.exit(0);
}

console.log(`\nVantiq Coach cohort report${ns ? ` for ${ns}` : ''}: last ${r.days} days, ${r.learners} learner(s), ${r.events} events\n`);
if (!r.lessons.length) {
  console.log('  No learner progress yet.');
  process.exit(0);
}
console.log(`  ${pad('Lesson and section', 52)} Started  Done`);
const byLesson = new Map(r.lessons.map((l) => [l.lessonId, l]));
const known = groups.flatMap((g) => g.ids);
for (const g of [...groups, { title: 'No longer in a lesson', ids: r.lessons.map((l) => l.lessonId).filter((id) => !known.includes(id)) }]) {
  const rows = g.ids.map((id) => byLesson.get(id)).filter(Boolean);
  if (rows.length) console.log(`  ${g.title}`);
  for (const l of rows) console.log(`    ${pad(title(l.lessonId), 50)} ${num(l.started, 7)} ${num(l.done, 5)}`);
}

console.log('\n  Where learners get stuck (highest score first)');
if (!r.stuck.length) console.log('  Nothing stands out yet.');
else {
  console.log(`  ${pad('Section', 34)} ${pad('Step', 30)} Reached Skips  Asks Hints ShowMe  Time Score`);
  for (const s of r.stuck) {
    console.log(`  ${pad(title(s.lessonId), 34)} ${pad(`${s.step}. ${stepTitle(s.lessonId, s.stepId)}`, 30)} ${num(s.reached, 7)} ${num(s.skipped, 5)} ${num(s.asks, 5)} ${num(s.hints, 5)} ${num(s.showMe, 6)} ${secs(s.avgSeconds)} ${num(s.score, 5)}`);
  }
}
console.log('\n  Full per-step numbers: add --json.');
