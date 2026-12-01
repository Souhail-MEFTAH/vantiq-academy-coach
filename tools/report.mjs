#!/usr/bin/env node
/**
 * Cohort report: who started and finished each lesson, and the steps where learners get stuck.
 *
 *   node tools/report.mjs [--days 30] [--json]                                  the namespace in .mcp.json
 *   node tools/report.mjs --url https://server --namespace <ns> [--days 30]     with VANTIQ_INSTALL_TOKEN (env or tools/.env)
 *
 * Reads com.vantiq.academy.Progress.report, which the Coach Shell feeds as learners work. A step's stuck score
 * weighs skips (3), coach questions (2), hints (1), Show me (0.5) per learner who reached it, plus time on the step.
 */
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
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

// Lesson and step titles from the content, in track order.
const lessons = new Map();
const lessonDir = path.join(v.REPO_ROOT, 'content', 'lessons');
for (const dir of fs.readdirSync(lessonDir)) {
  for (const f of fs.readdirSync(path.join(lessonDir, dir)).filter((x) => x.endsWith('.yaml'))) {
    const l = yaml.load(fs.readFileSync(path.join(lessonDir, dir, f), 'utf8'));
    lessons.set(l.id, l);
  }
}
const tracks = yaml.load(fs.readFileSync(path.join(v.REPO_ROOT, 'content', 'tracks.yaml'), 'utf8')).tracks;
const order = tracks.flatMap((t) => t.lessons);
const title = (id) => lessons.get(id)?.title || id;
const stepTitle = (lessonId, stepId) => lessons.get(lessonId)?.steps.find((s) => s.id === stepId)?.title || stepId;
const pad = (s, n) => String(s ?? '').slice(0, n).padEnd(n);
const num = (x, n = 4) => String(x ?? '–').padStart(n);
const secs = (x) => (x == null ? '   –' : x >= 60 ? `${Math.floor(x / 60)}m${String(x % 60).padStart(2, '0')}`.padStart(5) : `${x}s`.padStart(5));

const r = await c.execute('com.vantiq.academy.Progress.report', { days });
if (argv.includes('--json')) {
  console.log(JSON.stringify(r, null, 2));
  process.exit(0);
}

console.log(`\nVantiq Academy cohort report${ns ? ` for ${ns}` : ''}: last ${r.days} days, ${r.learners} learner(s), ${r.events} events\n`);
if (!r.lessons.length) {
  console.log('  No learner progress yet.');
  process.exit(0);
}
console.log(`  ${pad('Lesson', 52)} Started  Done`);
const byLesson = new Map(r.lessons.map((l) => [l.lessonId, l]));
for (const id of [...order, ...r.lessons.map((l) => l.lessonId).filter((x) => !order.includes(x))]) {
  const l = byLesson.get(id);
  if (l) console.log(`  ${pad(title(id), 52)} ${num(l.started, 7)} ${num(l.done, 5)}`);
}

console.log('\n  Where learners get stuck (highest score first)');
if (!r.stuck.length) console.log('  Nothing stands out yet.');
else {
  console.log(`  ${pad('Lesson', 34)} ${pad('Step', 30)} Reached Skips  Asks Hints ShowMe  Time Score`);
  for (const s of r.stuck) {
    console.log(`  ${pad(title(s.lessonId), 34)} ${pad(`${s.step}. ${stepTitle(s.lessonId, s.stepId)}`, 30)} ${num(s.reached, 7)} ${num(s.skipped, 5)} ${num(s.asks, 5)} ${num(s.hints, 5)} ${num(s.showMe, 6)} ${secs(s.avgSeconds)} ${num(s.score, 5)}`);
  }
}
console.log('\n  Full per-step numbers: add --json.');
