#!/usr/bin/env node
/**
 * What learners thought of the AI coach's answers: the thumbs up and down under each answer (com.vantiq.academy.CoachFeedback),
 * and for each thumbs down the question, the answer and the learner's comment.
 *
 *   node tools/feedback.mjs [--days 30] [--down] [--yaml]                              the namespace in .mcp.json
 *   node tools/feedback.mjs --url https://server --namespace <ns> [--days 30] [...]    with VANTIQ_INSTALL_TOKEN (env or tools/.env)
 *
 * --down   only thumbs down
 * --yaml   print each thumbs down as a draft case for evals/questions.yaml: the question and its lab step, with the learner's
 *          comment as a rubric line to rewrite into what a correct answer says. Check every draft before adding it.
 */
import yaml from 'js-yaml';
import * as v from './vantiq.mjs';

const argv = process.argv.slice(2);
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const url = opt('url');
const days = Number(opt('days') || 30);
const token = url ? (argv.includes('--use-dev-token') ? v.VANTIQ_TOKEN : process.env.VANTIQ_INSTALL_TOKEN) : v.VANTIQ_TOKEN;
if (url && !token) {
  console.log('Set VANTIQ_INSTALL_TOKEN (environment or tools/.env) to a token for that namespace.');
  process.exit(2);
}
const c = v.createClient(url || v.VANTIQ_URL, token);
const since = new Date(Date.now() - days * 86400000).toISOString();
let rows = [];
try {
  rows = await c.select('com.vantiq.academy.CoachFeedback', { where: { at: { $gte: since } }, sort: { at: -1 } });
} catch (e) {
  console.log(`No feedback to read (${e.message.slice(0, 160)}). The kit may predate Coach.feedback: upgrade it with tools/install.mjs.`);
  process.exit(1);
}
const up = rows.filter((r) => r.rating === 'up').length;
const down = rows.filter((r) => r.rating === 'down');
if (argv.includes('--yaml')) {
  const cases = down.map((r, i) => ({
    id: `feedback-${String(r.at).slice(0, 10)}-${i + 1}`,
    cat: r.lessonId ? 'lab' : 'ide',
    ...(r.lessonId ? { lab: { section: r.lessonId, step: 'CHECK: the step id' } } : {}),
    q: r.question,
    rubric: [`CHECK: rewrite as what a correct answer says. The learner wrote: ${r.comment || '(no comment)'}`],
  }));
  console.log(cases.length ? yaml.dump(cases, { lineWidth: 140 }) : '# No thumbs down in this period.');
  process.exit(0);
}
console.log(`\nCoach feedback, last ${days} days: ${up} up, ${down.length} down${rows.length ? ` (${Math.round((up / rows.length) * 100)}% helpful)` : ''}\n`);
for (const r of argv.includes('--down') ? down : rows) {
  console.log(`${r.rating === 'up' ? '👍' : '👎'} ${String(r.at).slice(0, 16).replace('T', ' ')}  ${r.mode || ''}${r.lessonId ? `  on ${r.lessonId}` : ''}`);
  console.log(`   Q: ${(r.question || '').replace(/\s+/g, ' ').slice(0, 200)}`);
  if (r.rating === 'down') {
    console.log(`   A: ${(r.answer || '').replace(/\s+/g, ' ').slice(0, 300)}`);
    if (r.comment) console.log(`   Learner: ${r.comment.replace(/\s+/g, ' ')}`);
    if (r.cite?.length) console.log(`   Sources: ${r.cite.join(', ')}`);
  }
}
if (!rows.length) console.log('  No ratings yet.');
