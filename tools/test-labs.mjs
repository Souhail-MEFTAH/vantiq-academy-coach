#!/usr/bin/env node
/**
 * Which section a lab goes to next, and when it counts as done (shell/src/engine/labs.ts). Run after changing it.
 *
 *   node tools/test-labs.mjs
 */
import path from 'node:path';
import * as esbuild from 'esbuild';
import { REPO_ROOT } from './vantiq.mjs';

const { outputFiles } = await esbuild.build({ entryPoints: [path.join(REPO_ROOT, 'shell', 'src', 'engine', 'labs.ts')], bundle: true, format: 'esm', write: false, logLevel: 'error' });
const L = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const lesson = (id, minutes = 5) => ({ id, title: id, minutes, steps: [] });
const A = { id: 'A', video: 'A-video', sections: ['a1', 'a2', 'a3'] };
const B = { id: 'B', sections: ['b1'] };
const V = { id: 'V', video: 'V-video', sections: [] };
const c = { labs: [A, B], lessons: ['A-video', 'a1', 'a2', 'a3', 'b1', 'V-video'].map((id) => lesson(id)) };
const done = (updatedAt = 1) => ({ done: true, updatedAt });
const open = (updatedAt = 1) => ({ done: false, step: 2, completed: ['x'], updatedAt });
const reset = (updatedAt = 9) => ({ done: false, step: 0, completed: [], updatedAt });

let failed = 0;
const is = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

is('a new lab starts with its video', L.nextIn(A, {}), 'A-video');
is('a lab without a video starts with its first section', L.nextIn(B, {}), 'b1');
is('after the video, the first section', L.nextIn(A, { 'A-video': done() }), 'a1');
is('a section in progress is resumed', L.nextIn(A, { 'A-video': done(), a1: done(), a2: open() }), 'a2');
is('the one touched last, when several are open', L.nextIn(A, { a1: open(1), a3: open(9) }), 'a3');
is('on from the last finished one', L.nextIn(A, { a2: done() }), 'a3');
is('back to what was left out', L.nextIn(A, { a2: done(), a3: done() }), 'a1');
is('someone who began before the video existed is not sent back to it', L.nextIn(A, { a1: done() }), 'a2');
is('a section put back to its start comes in its turn', L.nextIn(A, { a1: done(), a2: reset(5), a3: reset(9) }), 'a2');
is('a lab put back to its start starts again', L.nextIn(A, { a1: reset(), a2: reset() }), 'A-video');
is('nothing left', L.nextIn(A, { a1: done(), a2: done(), a3: done() }), null);
is('the video does not count towards done', L.labState(c, A, { a1: done(), a2: done(), a3: done() }).finished, true);
is('watching alone is not progress in sections', (({ done: d, started, finished }) => [d, started, finished])(L.labState(c, A, { 'A-video': done() })), [0, true, false]);
is('minutes include the video', L.labState(c, A, {}).minutes, 20);
is('the current lab is the unfinished one touched last', L.currentLab(c, { a1: done(1), b1: open(5) })?.id, 'B');
is('a finished lab is not current', L.currentLab(c, { b1: done(5) }), null);
is('the lab after', [L.labAfter(c, A, {})?.id, L.labAfter(c, A, { b1: done() }), L.labAfter(c, B, {})], ['B', null, null]);
const C3 = { id: 'C', sections: ['c1'] };
const pc = { labs: [A, B, C3], lessons: c.lessons.concat([lesson('c1')]), courses: [{ id: 'one', labs: ['A', 'B'] }, { id: 'two', labs: ['C'] }, { id: 'tut', labs: ['B'] }] };
const route = { id: 'p', title: 'P', summary: 's', courses: ['two', 'one'] };
is('a path is its courses in its order', L.pathLabs(pc, route).map((x) => x.id), ['C', 'A', 'B']);
is('each lab once', L.pathLabs(pc, { ...route, courses: ['two', 'tut', 'one'] }).map((x) => x.id), ['C', 'B', 'A']);
is('on a path, Continue starts with its first lab', L.pathNext(pc, route, {})?.id, 'C');
is('then the first unfinished one', L.pathNext(pc, route, { c1: done() })?.id, 'A');
is('a lab in progress comes first, in the path or not', L.pathNext(pc, { ...route, courses: ['two'] }, { c1: done(), b1: open(3) })?.id, 'B');
is('a finished path has nothing next', L.pathNext(pc, route, { c1: done(), a1: done(), a2: done(), a3: done(), b1: done() }), null);
is('the lab after follows the path', [L.labAfter(pc, C3, {}, L.pathLabs(pc, route))?.id, L.labAfter(pc, C3, {})?.id], ['A', null]);
is('a lab outside the path goes on in course order', L.labAfter(pc, A, {}, L.pathLabs(pc, { ...route, courses: ['two'] }))?.id, 'B');
is('a video lesson is its videos', [L.nextIn(V, {}), L.nextIn(V, { 'V-video': open() }), L.nextIn(V, { 'V-video': done() }), L.labState(c, V, { 'V-video': done() }).finished], ['V-video', 'V-video', null, true]);
const P = (id, name, sections) => ({ id, sections, project: { name, package: 'a.b.c' } });
const shared = { labs: [P('p1', 'X', ['x1', 'x2']), P('q', 'Y', ['y1']), P('p2', 'X', ['x3'])], lessons: [] };
is('labs that share a project build on each other', [L.chainOf(shared, shared.labs[2]), L.chainOf(shared, shared.labs[1]), L.chainOf(c, A)], [['x1', 'x2', 'x3'], ['y1'], ['a1', 'a2', 'a3']]);
is('names', [L.sectionName(c, 'a3'), L.sectionName(c, 'A-video')], ['section 3', 'the video']);

const steps = [
  { verify: [{ resource: { kind: 'types', id: 'a.T' } }] },
  { demo: [{ when: {}, do: [{ type: 'click', target: 'x' }, { type: 'openResource', resource: 'clients', id: 'a.C' }] }] },
  { verify: [{ anchorVisible: 'x' }] },
  { verify: [{ any: [{ modalOpen: 'm' }, { active: 'designmodels/a.DM' }] }] },
  { verify: [{ saved: 'services/a.S' }, { handler: { id: 'a.S.H' } }] },
];
is('what a step works on', [0, 1, 2, 3, 4].map((i) => L.resourceOf({ steps }, i)?.id || null), [null, 'a.C', 'a.C', 'a.DM', 'a.S']);
is('a handler opens as one', L.resourceOf({ steps: [{ verify: [{ handler: { id: 'a.S.H' } }] }] }, 0), { resource: 'collaborationtypes', id: 'a.S.H' });

console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
