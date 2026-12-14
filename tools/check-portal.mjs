#!/usr/bin/env node
/**
 * Does the coach have exactly the structure of the Vantiq Academy courses in LearnDash (community.vantiq.com)?
 *
 *   node tools/check-portal.mjs [--file content/portal/learndash.txt]
 *
 * The ground truth is an export of LearnDash's published courses (tools/learndash-export.js, run in the browser by someone
 * signed in to the portal with a role that may read LearnDash's REST API): per course its lessons and topics in builder
 * order, their titles and their embedded videos; quizzes left out. Every course of content/courses/ with `portal: <slug>`
 * is compared with that course:
 *   - the course's title;
 *   - its units against LearnDash's lessons: same titles, same order;
 *   - each unit's topics against the lesson's: a lecture is a video topic with the topic's title and video; a lab topic
 *     ("Lab 2.1: …", "… Class Labs", "1.4.1 Deployment Lab") is a lab with that title whose walkthrough is the topic's
 *     videos; a lesson's own video is a video topic titled like the lesson.
 * Exit 1 on any difference. Courses LearnDash has that the coach does not mirror are listed too.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './vantiq.mjs';
import { loadContent } from './content.mjs';

const argv = process.argv.slice(2);
const file = argv.includes('--file') ? argv[argv.indexOf('--file') + 1] : path.join(REPO_ROOT, 'content', 'portal', 'learndash.txt');
const LAB = /\bLabs?\b/; // "Lab 2.1: …", "GenAI Builder Class Labs", "1.4.1 Deployment Lab" (not "Collaborations")

// ---- LearnDash's courses: "# slug | title | category", then "L | lesson title [| refs]" and "T | topic title [| refs]".
const ld = [];
for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
  if (!line.trim() || line.startsWith('//')) continue;
  if (line.startsWith('# ')) {
    const [slug, title] = line.slice(2).split(' | ');
    ld.push({ slug, title, lessons: [] });
    continue;
  }
  const [kind, title, refs] = line.split(' | ');
  const ids = refs ? refs.split(' ; ').map((r) => r.slice(1).split('~')[0]) : [];
  const course = ld.at(-1);
  if (kind === 'L') {
    course.lessons.push({ title, tokens: ids.map((id) => `video | ${title} | ${id}`) });
    continue;
  }
  if (!course.lessons.length) course.lessons.push({ title: course.title, tokens: [] });
  const lesson = course.lessons.at(-1);
  if (!ids.length || LAB.test(title)) lesson.tokens.push(`lab | ${title} | ${ids.join(', ')}`);
  else for (const id of ids) lesson.tokens.push(`video | ${title} | ${id}`);
}

// ---- the coach's mirrored courses, in the same tokens
const errs = [];
const c = loadContent((w, m) => errs.push(`${w}: ${m}`));
if (errs.length) {
  console.log(`The content has problems (npm run build shows them):\n  ${errs.slice(0, 10).join('\n  ')}`);
  process.exit(1);
}
const videoId = (section) => (section || '').replace(/^v-/, '');
const tokensOf = (unit) =>
  unit.topics.map((t) => {
    if (t.kind === 'video') return `video | ${t.title} | ${videoId(t.section)}`;
    const lab = c.labs.find((l) => l.id === t.lab);
    return `lab | ${lab.title} | ${(lab.walkthrough || []).map(videoId).join(', ')}`;
  });

let differences = 0;
let checked = 0;
const report = (where, what) => {
  differences++;
  console.log(`  ✗ ${where}: ${what}`);
};
for (const course of ld) {
  const mine = c.courses.filter((x) => x.portal === course.slug);
  if (!mine.length) {
    console.log(`  - ${course.slug} "${course.title}": not mirrored by any course (no portal: ${course.slug})`);
    continue;
  }
  if (mine.length > 1) report(course.slug, `mirrored by ${mine.length} courses: ${mine.map((x) => x.id).join(', ')}`);
  const co = mine[0];
  checked++;
  const before = differences;
  if (co.title !== course.title) report(co.id, `title "${co.title}", LearnDash "${course.title}"`);
  const n = Math.max(co.units.length, course.lessons.length);
  for (let i = 0; i < n; i++) {
    const unit = co.units[i];
    const lesson = course.lessons[i];
    if (!unit || !lesson) {
      report(co.id, unit ? `unit ${i + 1} "${unit.title}" is not in LearnDash` : `LearnDash's lesson ${i + 1} "${lesson.title}" is missing`);
      continue;
    }
    if (unit.title !== lesson.title) report(`${co.id} unit ${i + 1}`, `title "${unit.title}", LearnDash "${lesson.title}"`);
    const a = tokensOf(unit);
    const b = lesson.tokens;
    for (let k = 0; k < Math.max(a.length, b.length); k++)
      if (a[k] !== b[k]) report(`${co.id} unit ${i + 1} topic ${k + 1}`, `coach "${a[k] ?? '(none)'}", LearnDash "${b[k] ?? '(none)'}"`);
  }
  if (differences === before) console.log(`  ✓ ${co.id}: ${co.units.length} lessons, ${co.units.reduce((m, u) => m + u.topics.length, 0)} topics as in LearnDash`);
}
for (const co of c.courses.filter((x) => x.portal && !ld.some((l) => l.slug === x.portal))) report(co.id, `portal: ${co.portal} is not in the export`);
console.log(`\n${checked} courses checked against ${path.relative(REPO_ROOT, file)}: ${differences ? `${differences} difference${differences === 1 ? '' : 's'}` : 'no differences'}`);
process.exitCode = differences ? 1 : 0;
