#!/usr/bin/env node
/**
 * Tests of the coach page in other languages: shell/src/i18n.ts (bundled, as the page runs it) and tools/i18n.mjs.
 *
 *   node tools/test-i18n.mjs
 *
 * Language choice, tr() and trParts(), a language pack put into content (a text edited since stays English),
 * text ids without collisions over the real training, the protected-parts check of the translator, and LearnDash's
 * Japanese and Korean titles still matching titles the coach uses. Needs a build (shell/src/generated/content.json).
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { ROOT, LANGS, shell, contentTexts, loadTranslations, protectedParts, sameParts, uiSources } from './i18n.mjs';

let pass = 0;
let fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
  } catch (e) {
    fail++;
    console.log(`✗ ${name}: ${e.message.split("\n").slice(0, 6).join(" | ")}`);
  }
}

// A pretend browser: the page's language comes from the URL, then storage, then navigator.
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
globalThis.document = { documentElement: {} };
const setBrowser = (search, languages) => {
  globalThis.location = { search, href: `https://x.test/coach/index.html${search}` };
  Object.defineProperty(globalThis, 'navigator', { value: { languages, language: languages[0] }, configurable: true });
};
let packJson = null;
globalThis.fetch = async (url) => ({ ok: !!packJson && String(url).startsWith('lang-'), status: packJson ? 200 : 404, json: async () => packJson });

const i18n = await shell();
const content = JSON.parse(fs.readFileSync(path.join(ROOT, 'shell', 'src', 'generated', 'content.json'), 'utf8'));

await test('the language: ?lang= wins and is remembered, then storage, then the browser, else English', () => {
  setBrowser('', ['fr-FR', 'en-US']);
  assert.equal(i18n.chooseLang(), 'en');
  setBrowser('', ['ko-KR', 'en']);
  assert.equal(i18n.chooseLang(), 'ko');
  setBrowser('?lang=ja', ['ko-KR']);
  assert.equal(i18n.chooseLang(), 'ja');
  assert.equal(document.documentElement.lang, 'ja');
  setBrowser('', ['ko-KR']);
  assert.equal(i18n.chooseLang(), 'ja', 'the choice made with ?lang= stays');
  setBrowser('?lang=xx', ['ko-KR']);
  assert.equal(i18n.chooseLang(), 'ja', 'an unknown ?lang= is ignored');
});

await test('tr() and trParts(): English without a pack, values in their places', () => {
  assert.equal(i18n.tr('Step {n} of {count}', { n: 2, count: 5 }), 'Step 2 of 5');
  assert.equal(i18n.tr('Hello {missing}'), 'Hello {missing}');
  assert.deepEqual(i18n.trParts('Type {name} to confirm:', { name: 'X' }), ['Type ', 'X', ' to confirm:']);
});

await test('a pack: the page and the training in Japanese; a text edited since stays English; Show English has the original', async () => {
  const c = structuredClone(content);
  const lesson = c.lessons.find((l) => l.kind !== 'video' && l.steps.length > 1);
  const [s1, s2] = lesson.steps;
  const [en1, en2] = [s1.text, s2.text]; // the loaded pack changes these very objects
  packJson = {
    lang: 'ja',
    ui: { 'Step {n} of {count}': '{count} 中 {n} ステップ', 'Type {name} to confirm:': '確認のため {name} と入力:' },
    text: { [i18n.textId(s1.text)]: 'ステップ一の本文', [i18n.textId(lesson.title)]: 'セクション名', [i18n.textId(`${s2.text} (old)`)]: '古い訳' },
  };
  setBrowser('?lang=ja', ['ja']);
  i18n.chooseLang();
  let r;
  try {
    r = await i18n.loadPack(c);
  } finally {
    packJson = null; // the next tests have no pack
  }
  assert.ok(r && r.text >= 2, 'texts applied');
  const l2 = c.lessons.find((l) => l.id === lesson.id);
  assert.equal(l2.steps[0].text, 'ステップ一の本文');
  assert.equal(l2.title, 'セクション名');
  assert.equal(l2.steps[1].text, en2, 'a translation of other English does not apply');
  assert.equal(i18n.englishOf(`step:${lesson.id}:${s1.id}:text`, l2.steps[0].text), en1);
  assert.equal(i18n.englishOf(`step:${lesson.id}:${s2.id}:text`, l2.steps[1].text), en2);
  assert.equal(i18n.tr('Step {n} of {count}', { n: 2, count: 5 }), '5 中 2 ステップ');
  assert.deepEqual(i18n.trParts('Type {name} to confirm:', { name: 'X' }), ['確認のため ', 'X', ' と入力:']);
  packJson = null;
});

await test('no pack (not deployed, offline): the page stays English', async () => {
  const c = structuredClone(content);
  setBrowser('?lang=ko', ['ko']);
  i18n.chooseLang();
  assert.equal(await i18n.loadPack(c), null);
  assert.equal(c.lessons[0].title, content.lessons[0].title);
});

await test('every field key is unique, and no two training texts share an id', async () => {
  const keys = i18n.textFields(structuredClone(content)).map((f) => f.key);
  assert.equal(new Set(keys).size, keys.length, `${keys.length - new Set(keys).size} keys repeat`);
  const texts = (await contentTexts(content)).map((x) => x.text);
  const ids = new Map();
  for (const t of texts) {
    const id = i18n.textId(t);
    assert.ok(!ids.has(id) || ids.get(id) === t, `id ${id} for two texts`);
    ids.set(id, t);
  }
  assert.equal(i18n.textId('abc'), i18n.textId('abc'));
  assert.notEqual(i18n.textId('abc'), i18n.textId('abd'));
});

await test("every tr() call has its English as a literal, and the page's texts are not empty", () => {
  const { sources, problems } = uiSources();
  assert.deepEqual(problems, []);
  assert.ok(sources.length > 300 && sources.every((s) => s.text.trim()));
});

await test('the translator keeps placeholders, tokens, variables, code and links', () => {
  assert.ok(sameParts('Click **{{label:nav.add}}**, then `my.app.X` in ${learnerPkg}', '`my.app.X` を ${learnerPkg} で **{{label:nav.add}}** の後にクリック'));
  assert.ok(sameParts('Step {n} of {count}', '{count} 中 {n}'));
  assert.ok(sameParts('See [the guide](https://dev.vantiq.com/docs/x)', '[ガイド](https://dev.vantiq.com/docs/x) を参照'));
  assert.ok(!sameParts('Use `a`', '`b` を使う'), 'changed code');
  assert.ok(!sameParts('Step {n}', 'ステップ {番号}'), 'renamed placeholder');
  assert.ok(!sameParts('Run:\n```\nselect from X\n```', '実行:\n```\nX から選択\n```'), 'translated code block');
  assert.deepEqual(protectedParts('${learnerPkg}'), ['${learnerPkg}'], 'a ${var} is not also a {placeholder}');
});

await test("LearnDash's Japanese and Korean titles are titles the coach uses", async () => {
  const used = new Set((await contentTexts(content)).map((x) => x.text));
  for (const lang of LANGS) {
    const seeded = [...loadTranslations(lang).text.values()].filter((e) => e.from === 'learndash');
    if (!seeded.length) continue;
    const stale = seeded.filter((e) => !used.has(e.en)).map((e) => e.en);
    assert.deepEqual(stale, [], `${lang}: no longer used, so LearnDash's English changed: run tools/translate.mjs seed`);
  }
});

await test('every translation in content/i18n keeps the protected parts of its English', () => {
  for (const lang of LANGS) {
    const t = loadTranslations(lang);
    const bad = [...t.ui.values(), ...t.text.values()].filter((e) => !sameParts(e.en, e[lang])).map((e) => e.en.slice(0, 60));
    assert.deepEqual(bad, [], `${lang}: run node tools/translate.mjs check`);
  }
});

console.log(`${fail ? '✗' : '✓'} ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
