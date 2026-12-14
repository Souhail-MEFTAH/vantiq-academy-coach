#!/usr/bin/env node
/**
 * When a step moves on (shell/src/engine/lesson.ts), with a pretend IDE: only what the learner does moves them on. Run
 * after changing the engine or verify.ts.
 *
 *   node tools/test-engine.mjs
 */
import path from 'node:path';
import * as esbuild from 'esbuild';
import { REPO_ROOT } from './vantiq.mjs';

const store = new Map();
globalThis.window = globalThis;
globalThis.location = { pathname: '/ui/docs/NS/test/coach/index.html', search: '' };
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, x) => store.set(k, x) };
const { outputFiles } = await esbuild.build({ entryPoints: [path.join(REPO_ROOT, 'shell', 'src', 'engine', 'lesson.ts')], bundle: true, format: 'esm', write: false, logLevel: 'error' });
const { LessonEngine } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

let failed = 0;
const is = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ADVANCED = 2600; // a tick, plus the moment the tick stays visible

/** An engine on these steps, with menus and saved resources to play with. */
function lab(steps) {
  const ide = { menus: [], resources: new Set() };
  const state = { menus: ide.menus, modals: [], panes: [], unsaved: [], active: '', project: 'P', namespace: 'test' };
  const ctx = {
    sensor: { state, onEvent: () => undefined, handler: () => null, treeText: () => '' },
    locator: { visible: () => false },
    platform: { get: async (kind, id) => (ide.resources.has(id) ? { name: id } : null) },
    vars: {},
    clicks: new Set(),
    watched: new Set(),
  };
  const engine = new LessonEngine({ lessons: [{ id: 'L', title: 'L', steps }], labs: [], courses: [] }, ctx);
  engine.bindLearner('test', String(Math.random()));
  const at = () => [engine.view().index, engine.view().status];
  return { engine, at, state, ide };
}
const menu = (id, m) => ({ id, text: id, verify: [{ menuOpen: m }] });
const made = (id, r) => ({ id, text: id, verify: [{ resource: { kind: 'types', id: r } }] });
const read = (id) => ({ id, text: id });

await Promise.all([
  (async () => {
    const t = lab([menu('a', 'A'), read('b')]);
    t.engine.start('L');
    await wait(700);
    is('a step waits for the learner', t.at(), [0, 'active']);
    t.state.menus.push('A');
    await wait(700);
    is('doing it ticks it', t.at(), [0, 'verified']);
    await wait(ADVANCED);
    is('and then moves on', t.at(), [1, 'active']);
  })(),
  (async () => {
    const video = (id, host) => ({ id: `watch-${id}`, text: '', video: { id, host, title: id, seconds: 60 }, verify: [{ watched: id }] });
    const t = lab([video('1234475151', 'vimeo'), video('-EPRVkGGunQ', 'youtube'), read('c')]);
    t.engine.start('L');
    t.engine.watched('-EPRVkGGunQ'); // another video's end does not count for this one
    await wait(700);
    is('a video step waits until its own video ends', t.at(), [0, 'active']);
    t.engine.watched('1234475151');
    await wait(ADVANCED + 700);
    is('a Vimeo video that ended ticks its step', t.at(), [1, 'active']);
    t.engine.watched('-EPRVkGGunQ');
    await wait(ADVANCED + 700);
    is('so does a YouTube one', t.at(), [2, 'active']);
  })(),
  (async () => {
    const t = lab([read('a'), made('b', 'T2'), read('c')]);
    t.ide.resources.add('T2');
    t.engine.start('L');
    t.engine.next();
    await wait(ADVANCED + 1500);
    is('a step that is done already stays on screen', t.at(), [1, 'already']);
    t.engine.next();
    await wait(300);
    is('until the learner presses Next', t.at(), [2, 'active']);
    t.engine.back();
    await wait(ADVANCED + 1500);
    is('and Back stays there too', t.at(), [1, 'already']);
  })(),
  (async () => {
    const t = lab([made('a', 'T3'), read('b')]);
    t.ide.resources.add('T3');
    t.engine.start('L');
    await wait(700);
    t.ide.resources.delete('T3');
    await wait(5500);
    is('taking the work away makes the step the learner’s to do', t.at(), [0, 'active']);
    t.ide.resources.add('T3');
    await wait(3500);
    is('and doing it then counts', t.at()[1] === 'verified' || t.at()[0] === 1, true);
  })(),
  (async () => {
    const t = lab([{ ...menu('import', 'Import'), already: { resource: { kind: 'projects', id: 'P1' } } }, read('b')]);
    t.ide.resources.add('P1');
    t.engine.start('L');
    await wait(ADVANCED + 1500);
    is('`already` marks a step that must not be repeated', t.at(), [0, 'already']);
  })(),
  (async () => {
    const t = lab([read('a'), { ...read('b'), when: { menuOpen: 'never' } }, read('c')]);
    t.engine.start('L');
    t.engine.next();
    await wait(1200);
    is('a step that does not apply is passed over', t.at(), [2, 'active']);
    t.engine.back();
    await wait(1200);
    is('in both directions', t.at(), [0, 'active']);
  })(),
  (async () => {
    const t = lab([{ ...made('a', 'T6'), when: { menuOpen: 'M' } }, read('b')]);
    t.state.menus.push('M');
    t.engine.start('L');
    await wait(700);
    t.state.menus.length = 0; // e.g. the dialog the step is about closes when the learner answers it
    await wait(1500);
    is('a step does not vanish while the learner is on it', t.at(), [0, 'active']);
  })(),
  (async () => {
    const t = lab([menu('a', 'A'), menu('b', 'A'), read('c')]);
    t.engine.start('L');
    await wait(700);
    t.state.menus.push('A');
    await wait(ADVANCED + 1500);
    is('one action never carries the learner past the next step as well', t.at(), [1, 'already']);
  })(),
  (async () => {
    const t = lab([made('a', 'T8'), read('b')]);
    t.engine.setBlocked(true);
    t.ide.resources.add('T8');
    t.engine.start('L');
    await wait(900);
    t.engine.setBlocked(false);
    await wait(ADVANCED + 1000);
    is('what a card in front of the step changed is not the learner’s doing', t.at(), [0, 'already']);
  })(),
]);

// Videos watched before 2026-12-14 (a lab's "<lab>-video" section, steps "watch-<id>") count in their own sections "v-<id>".
{
  const videos = ['v-111', 'v-222', 'v-333'].map((id) => ({ id, kind: 'video', title: id, steps: [{ id: `watch-${id.slice(2)}`, text: '' }] }));
  const ctx = { sensor: { state: { menus: [], modals: [], panes: [], unsaved: [] }, onEvent: () => undefined }, locator: { visible: () => false }, platform: { get: async () => null }, vars: {}, clicks: new Set(), watched: new Set() };
  store.set('vantiqAcademy.v1.progress.test.old', JSON.stringify({ 'lab-video': { step: 2, done: false, completed: ['watch-111', 'watch-222'], startedAt: 1, updatedAt: 5 }, s1: { step: 1, done: true, completed: [], startedAt: 1 } }));
  const engine = new LessonEngine({ lessons: [...videos, { id: 's1', title: 's1', steps: [read('x')] }], labs: [], courses: [] }, ctx);
  engine.bindLearner('test', 'old');
  is('videos watched in an old video section stay watched', ['v-111', 'v-222', 'v-333'].map((id) => !!engine.progressOf(id)?.done), [true, true, false]);
  is('the old section goes, other progress stays', [engine.progressOf('lab-video'), engine.progressOf('s1')?.done], [undefined, true]);
  engine.mergeRemote([{ lessonId: 'other-video', step: 1, done: true, completed: ['watch-333'], startedAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }]);
  is('and so do those of another browser', !!engine.progressOf('v-333')?.done, true);
}

// What a lab needs from another one (shell/src/engine/solutions.ts).
const sol = await esbuild.build({ entryPoints: [path.join(REPO_ROOT, 'shell', 'src', 'engine', 'solutions.ts')], bundle: true, format: 'esm', write: false, logLevel: 'error' });
const { unfinished } = await import(`data:text/javascript;base64,${Buffer.from(sol.outputFiles[0].text).toString('base64')}`);
const key = { id: 'K', title: 'K', steps: [{ id: 'llm', verify: [{ resource: { kind: 'llms', id: '${learnerPkg}.Gpt', expect: { 'config.apiKeySecret': { matches: '${learnerPkg}.Key' } } } }] }] };
const have = (obj) => ({ get: async (kind, id) => (id === 'my.ann.Gpt' ? obj : null) });
is('what is in the learner’s own package is found there', (await unfinished(have({ config: { apiKeySecret: 'my.ann.Key' } }), [key], { learnerPkg: 'my.ann' })).length, 0);
is('and noticed when it is missing', (await unfinished(have(null), [key], { learnerPkg: 'my.ann' }))[0]?.why, 'my.ann.Gpt is missing');

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
