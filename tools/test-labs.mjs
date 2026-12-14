#!/usr/bin/env node
/**
 * Courses, units and labs (shell/src/engine/labs.ts): which section Start, Resume and Continue open, when a unit counts as
 * done, and the order of units along a path. Run after changing it.
 *
 *   node tools/test-labs.mjs
 */
import path from 'node:path';
import * as esbuild from 'esbuild';
import { REPO_ROOT } from './vantiq.mjs';

const { outputFiles } = await esbuild.build({ entryPoints: [path.join(REPO_ROOT, 'shell', 'src', 'engine', 'labs.ts')], bundle: true, format: 'esm', write: false, logLevel: 'error' });
const L = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const lesson = (id, minutes = 5, kind) => ({ id, kind, title: id, minutes, steps: [] });
// A LearnDash lesson: a lecture, a lab with a recording of it being done, a lecture, another lab, and a lecture after the labs.
const L1 = { id: 'L1', title: 'Lab 1', walkthrough: ['w1'], sections: ['a1', 'a2'] };
const L2 = { id: 'L2', title: 'Lab 2', sections: ['b1'] };
const L3 = { id: 'L3', title: 'Lab 3', sections: ['c1'], project: { name: 'X', package: 'x' } };
const L4 = { id: 'L4', title: 'Lab 4', sections: ['d1'], project: { name: 'X', package: 'x' } };
const U1 = { id: 'one-u1', title: 'Lesson 1', topics: [{ kind: 'video', title: '1.1', section: 'v1' }, { kind: 'lab', title: 'Lab 1', lab: 'L1' }, { kind: 'video', title: '1.2', section: 'v2' }, { kind: 'lab', title: 'Lab 2', lab: 'L2' }, { kind: 'video', title: '1.3', section: 'v3' }] };
const U2 = { id: 'one-u2', title: 'Lesson 2', topics: [{ kind: 'video', title: '2.1', section: 'v4' }, { kind: 'video', title: '2.2', section: 'v5' }] };
const U3 = { id: 'two-u1', title: 'Lesson 3', topics: [{ kind: 'video', title: 'again', section: 'v1' }, { kind: 'lab', title: 'Lab 3', lab: 'L3' }] };
const U4 = { id: 'tut-u1', title: 'Tutorial', topics: [{ kind: 'lab', title: 'Lab 4', lab: 'L4' }] };
const courses = [
  { id: 'one', title: 'One', units: [U1, U2], labs: ['L1', 'L2'] },
  { id: 'two', title: 'Two', units: [U3], labs: ['L3'] },
  { id: 'tut', title: 'Tut', units: [U4], labs: ['L4'] },
];
const c = { courses, labs: [L1, L2, L3, L4], lessons: [...['v1', 'v2', 'v3', 'v4', 'v5', 'w1'].map((id) => lesson(id, 4, 'video')), ...['a1', 'a2', 'b1', 'c1', 'd1'].map((id) => lesson(id))] };
const done = (updatedAt = 1) => ({ done: true, updatedAt });
const open = (updatedAt = 1) => ({ done: false, step: 2, completed: ['x'], updatedAt });
const reset = (updatedAt = 9) => ({ done: false, step: 0, completed: [], updatedAt });

let failed = 0;
const is = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

is('a unit plays in LearnDash order: lecture, walkthrough, sections, lecture, lab, lecture', L.unitItems(c, U1), ['v1', 'w1', 'a1', 'a2', 'v2', 'b1', 'v3']);
is('what counts is the labs’ sections', L.unitWork(c, U1), ['a1', 'a2', 'b1']);
is('a unit without labs counts its lectures', L.unitWork(c, U2), ['v4', 'v5']);
is('a new unit starts with its first lecture', L.nextIn(c, U1, {}), 'v1');
is('after the lecture, the lab’s walkthrough', L.nextIn(c, U1, { v1: done() }), 'w1');
is('a section in progress is resumed', L.nextIn(c, U1, { v1: done(), a1: open() }), 'a1');
is('the one touched last, when several are open', L.nextIn(c, U1, { a1: open(1), b1: open(9) }), 'b1');
is('a lecture placed after a lab comes after it', L.nextIn(c, U1, { v1: done(), a1: done(), a2: done() }), 'v2');
is('the lecture after the last lab comes too', L.nextIn(c, U1, { a1: done(), a2: done(), b1: done() }), 'v3');
is('a skipped walkthrough is not gone back to', L.nextIn(c, U1, { v1: done(), a1: done() }), 'a2');
is('back to the labs left out at the end', L.nextIn(c, U1, { b1: done(), v3: done() }), 'a1');
is('a section put back to its start comes in its turn', L.nextIn(c, U1, { v1: done(), a1: reset(5) }), 'w1');
is('nothing left', L.nextIn(c, U1, { a1: done(), a2: done(), b1: done(), v3: done() }), null);
is('done without the videos', L.unitState(c, U1, { a1: done(), a2: done(), b1: done() }).finished, true);
is('watching alone is not progress in labs', (({ done: d, started, finished }) => [d, started, finished])(L.unitState(c, U1, { v1: done() })), [0, true, false]);
is('minutes include videos and walkthroughs', L.unitState(c, U1, {}).minutes, 4 * 4 + 3 * 5);
is('a lectures-only unit is done when watched', [L.unitState(c, U2, { v4: done() }).finished, L.unitState(c, U2, { v4: done(), v5: done() }).finished], [false, true]);
is('a lab’s walkthrough does not count', L.labState(c, L1, { a1: done(), a2: done() }).finished, true);
is('the lab of a walkthrough and of a section; a lecture has none', [L.labOf(c, 'w1')?.id, L.labOf(c, 'b1')?.id, L.labOf(c, 'v1')], ['L1', 'L2', undefined]);
is('a lecture can be in two units', L.unitsOf(c, 'v1').map((u) => u.id), ['one-u1', 'two-u1']);
is('the current unit is the unfinished one touched last', L.currentUnit(c, { a1: done(1), c1: open(5) })?.id, 'two-u1');
is('a finished unit is not current', L.currentUnit(c, { c1: done(5) }), null);
is('the unit after, in course order', [L.unitAfter(c, U1, {})?.id, L.unitAfter(c, U2, {})?.id, L.unitAfter(c, U4, {})], ['one-u2', 'two-u1', null]);
const route = { id: 'p', title: 'P', summary: 's', courses: ['two', 'one'] };
is('a path is its courses’ units in its order', L.pathUnits(c, route).map((u) => u.id), ['two-u1', 'one-u1', 'one-u2']);
is('on a path, Continue starts with its first unit', L.pathNext(c, route, {})?.id, 'two-u1');
is('then the first unfinished one', L.pathNext(c, route, { c1: done() })?.id, 'one-u1');
is('a unit in progress comes first, in the path or not', L.pathNext(c, { ...route, courses: ['two'] }, { c1: done(), d1: open(3) })?.id, 'tut-u1');
is('the unit after follows the path', [L.unitAfter(c, U3, {}, L.pathUnits(c, route))?.id, L.unitAfter(c, U3, {})?.id], ['one-u1', 'tut-u1']);
is('labs that share a project build on each other', [L.chainOf(c, L4), L.chainOf(c, L1)], [['c1', 'd1'], ['a1', 'a2']]);
is('names', [L.sectionName(c, 'a2'), L.sectionName(c, 'w1'), L.sectionName(c, 'v1')], ['section 2', 'the video', 'the video']);
is('the course of a unit', L.courseOf(c, U2).id, 'one');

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
