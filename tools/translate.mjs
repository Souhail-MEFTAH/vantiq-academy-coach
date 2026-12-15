#!/usr/bin/env node
/**
 * Translations of the Vantiq Coach (content/i18n/<lang>.yaml), kept against the current English.
 *
 *   node tools/translate.mjs status [--lang ja,ko]     what is translated, what is missing, what a run would cost
 *   node tools/translate.mjs seed                      LearnDash's own titles (content/portal/learndash-<lang>.txt)
 *   node tools/translate.mjs run [--lang ja,ko] [--max-chars n] [--only ui|text] [--concurrency n]
 *                                                      translate what is missing, by machine, in batches; the file is
 *                                                      saved after every batch, so a stopped run goes on where it was
 *   node tools/translate.mjs check [--lang ja,ko]      every translation keeps the protected parts of its English
 *   node tools/translate.mjs buttons [--lang ja,ko]    the coach's own buttons named in bold in lab text ("press
 *                                                      **Next**") with the names the page shows (run does this too)
 *   node tools/translate.mjs prune [--lang ja,ko]      drop translations whose English is no longer used
 *
 * Needs a build first (shell/src/generated/content.json is what learners see). `run` calls the coach's own model
 * (com.vantiq.academy.TutorLLM, through io.vantiq.ai.LLM.submitPrompt in the namespace of the .mcp.json token) and
 * costs money: `status` prints an estimate. Existing translations are never changed by the machine, so a reviewer's
 * edit stays; when an English text changes, its old translation is simply no longer used (prune removes it).
 */
import fs from 'node:fs';
import path from 'node:path';
import * as v from './vantiq.mjs';
import { LANGS, LANG_NAMES, ROOT, contentTexts, loadTranslations, protectedParts, sameParts, saveTranslations, uiSources } from './i18n.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const langs = (opt('lang') || LANGS.join(',')).split(',').filter((l) => LANGS.includes(l));
const LLM = `${v.PACKAGE_ROOT}.TutorLLM`;
const BATCH_CHARS = 3000;
const BATCH_ITEMS = 40;

function content() {
  const file = path.join(ROOT, 'shell', 'src', 'generated', 'content.json');
  if (!fs.existsSync(file)) {
    console.error('Build first: npm run build');
    process.exit(2);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}


async function todo(lang) {
  const t = loadTranslations(lang);
  const ui = uiSources().sources.map((x) => x.text);
  const text = (await contentTexts(content())).map((x) => x.text);
  return { t, ui, text, missingUi: ui.filter((s) => !t.ui.has(s)), missingText: text.filter((s) => !t.text.has(s)) };
}

/** A rough price of translating `chars` English characters with Opus 5.5 (input, output about as long, some thinking). */
const estimate = (chars) => (chars / 2.76) * 4e-6 + (chars / 2.76) * 1.4 * 20e-6 + (chars / BATCH_CHARS) * 600 * 20e-6;

async function status() {
  for (const lang of langs) {
    const d = await todo(lang);
    const chars = [...d.missingUi, ...d.missingText].reduce((n, s) => n + s.length, 0);
    const used = new Set([...d.ui, ...d.text]);
    const unused = [...d.t.ui.keys(), ...d.t.text.keys()].filter((k) => !used.has(k)).length;
    console.log(
      `${LANG_NAMES[lang]}: page ${d.ui.length - d.missingUi.length} of ${d.ui.length}, training ${d.text.length - d.missingText.length} of ${d.text.length} texts translated; ` +
        `${chars.toLocaleString('en')} characters missing (about $${estimate(chars).toFixed(2)} to translate)${unused ? `; ${unused} translations no longer used (prune)` : ''}`,
    );
  }
}

/** LearnDash's Japanese and Korean Foundations courses, aligned with the English one: their titles are the translations. */
function seed() {
  const parse = (file) => {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    const head = lines.findIndex((l) => l.startsWith('# '));
    return { lines, head };
  };
  const en = parse(path.join(ROOT, 'content', 'portal', 'learndash.txt'));
  const start = en.lines.findIndex((l) => l.startsWith('# applications-developer-level-1 |'));
  const enCourse = [];
  for (let i = start + 1; i < en.lines.length && !en.lines[i].startsWith('# '); i++) if (/^[LT] \| /.test(en.lines[i])) enCourse.push(en.lines[i]);
  const field = (l, k) => l.split(' | ')[k];
  const videosOf = (l) => (l.split(' | ')[2] || '').split(' ; ').map((x) => x.split('~')[0]).filter(Boolean).join(',');
  for (const lang of langs) {
    const file = path.join(ROOT, 'content', 'portal', `learndash-${lang}.txt`);
    if (!fs.existsSync(file)) continue;
    const tr = parse(file);
    const trCourse = tr.lines.filter((l) => /^[LT] \| /.test(l));
    if (trCourse.length !== enCourse.length) throw new Error(`${file}: ${trCourse.length} lessons and topics, the English course has ${enCourse.length}`);
    const t = loadTranslations(lang);
    let n = 0;
    const put = (english, translated) => {
      if (!english || !translated) return;
      t.text.set(english, { en: english, [lang]: translated, from: 'learndash' });
      n++;
    };
    enCourse.forEach((l, i) => {
      const o = trCourse[i];
      if (field(l, 0) !== field(o, 0) || videosOf(l) !== videosOf(o)) throw new Error(`${file}: line ${i + 1} does not match the English course (${l} / ${o})`);
      put(field(l, 1), field(o, 1));
    });
    // The course title, without the language in brackets ("コース（日本語）").
    put(field(en.lines[start].slice(2), 1), field(tr.lines[tr.head].slice(2), 1).replace(/\s*[（(][^）)]*[）)]\s*$/, ''));
    saveTranslations(lang, t);
    console.log(`${LANG_NAMES[lang]}: ${n} titles from LearnDash`);
  }
}

function glossary(lang) {
  const t = loadTranslations(lang);
  return [...t.text.values()].filter((e) => e.from === 'learndash').map((e) => `${e.en} => ${e[lang]}`).join('\n');
}

/**
 * Vantiq's Japanese IDE keeps the names of its resources in English inside Japanese sentences ("Service '{0}' を保存中",
 * "Project に追加"); the Korean learner sees the IDE in English. Running text follows the screen, in both languages.
 */
const IDE_TERMS = 'Namespace, Project, Service, Source, Type, Procedure, Event Handler, Visual Event Handler, Activity Pattern, Collaboration, Client, Client Builder, Widget, Assembly, Catalog, Design Model, Topic, Rule, Property, Semantic Index, Test, Deployment';
const WORDS = {
  ja: 'lab = ラボ, lesson = レッスン, section = セクション, step = ステップ, video = 動画, coach = コーチ, training path = トレーニングパス',
  ko: 'lab = 실습, lesson = 레슨, section = 섹션, step = 단계, video = 동영상, coach = 코치, training path = 트레이닝 경로',
};

function prompt(lang, items) {
  const name = LANG_NAMES[lang];
  const ide = lang === 'ja' ? 'The Vantiq IDE is only partly translated into Japanese' : 'The Vantiq IDE is shown in English to Korean learners';
  return [
    `You translate "Vantiq Coach", a hands-on training app for the Vantiq platform (event-driven applications and AI orchestration, built in Vantiq's web IDE), from English into ${name}, for software developers.`,
    '',
    'Rules:',
    `- Write natural, concise ${name} for developers; keep the friendly, direct tone and the second person. Do not add or leave out information.`,
    '- Keep these exactly as they are, character for character: {placeholders} with one pair of braces, {{...}} tokens, ${...} variables, `inline code`, fenced code blocks, URLs, Markdown link targets, resource, package and file names (com.vantiq.pumps.Sensors, my.app...), VAIL, JSON and JavaScript.',
    '- Keep the Markdown: **bold**, *italics*, list markers, numbering and line breaks.',
    `- ${ide}: names of IDE controls written in bold (**Save**, **Add**, **New Type**, **Implement**, **OK**) stay in English exactly. Translate bold text that is only emphasis.`,
    '- Keep these names in English: Vantiq, VAIL, IDE, GenAI Builder, App Builder, Client Builder, LLM Playground, Show me, Do it, Co-pilot.',
    `- The IDE names its resources in English, so keep these terms in English inside the ${name} text, as the learner sees them on screen: ${IDE_TERMS}. For example "${lang === 'ja' ? 'Service を作成します' : 'Service를 만듭니다'}".`,
    `- Use these words: ${WORDS[lang]}.`,
    `- These titles of Vantiq's own ${name} course are already translated; when one of them appears, use it exactly:`,
    glossary(lang),
    '',
    `Translate the value of every entry of this JSON object. Answer with one JSON object that has the same keys and the ${name} translations as values, and nothing else.`,
    '',
    JSON.stringify(Object.fromEntries(items.map((s, i) => [String(i + 1), s]))),
  ].join('\n');
}

async function translateBatch(lang, items) {
  const out = await v.execute('io.vantiq.ai.LLM.submitPrompt', { llmName: LLM, prompt: prompt(lang, items) });
  const text = typeof out === 'string' ? out : out?.content || JSON.stringify(out);
  const json = JSON.parse(String(text).slice(String(text).indexOf('{'), String(text).lastIndexOf('}') + 1));
  return items.map((s, i) => (typeof json[String(i + 1)] === 'string' ? json[String(i + 1)] : null));
}

async function run() {
  const max = Number(opt('max-chars') || Infinity);
  const only = opt('only');
  const concurrency = Number(opt('concurrency') || 4);
  for (const lang of langs) {
    const d = await todo(lang);
    const queue = [...(only === 'text' ? [] : d.missingUi.map((s) => ['ui', s])), ...(only === 'ui' ? [] : d.missingText.map((s) => ['text', s]))];
    const batches = [];
    let cur = [];
    let size = 0;
    let total = 0;
    for (const [kind, s] of queue) {
      if (total + s.length > max) break;
      if (cur.length && (size + s.length > BATCH_CHARS || cur.length >= BATCH_ITEMS || cur[0][0] !== kind)) {
        batches.push(cur);
        cur = [];
        size = 0;
      }
      cur.push([kind, s]);
      size += s.length;
      total += s.length;
    }
    if (cur.length) batches.push(cur);
    console.log(`${LANG_NAMES[lang]}: ${queue.length} texts missing; translating ${batches.reduce((n, b) => n + b.length, 0)} (${total.toLocaleString('en')} characters, about $${estimate(total).toFixed(2)}) in ${batches.length} batches`);
    const t = d.t;
    let done = 0;
    let rejected = 0;
    let next = 0;
    const save = () => saveTranslations(lang, t, { ui: d.ui, text: d.text });
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (next < batches.length) {
          const b = batches[next++];
          let result;
          for (let attempt = 0; attempt < 2 && !result; attempt++) {
            try {
              result = await translateBatch(lang, b.map((x) => x[1]));
            } catch (e) {
              if (attempt) console.log(`  ✗ a batch of ${b.length} failed: ${e.message.slice(0, 160)}`);
            }
          }
          if (!result) continue;
          b.forEach(([kind, en], i) => {
            const tl = result[i];
            if (!tl || !tl.trim() || !sameParts(en, tl)) {
              rejected++;
              return;
            }
            t[kind].set(en, { en, [lang]: tl });
            done++;
          });
          save();
          process.stdout.write(`  ${done} translated${rejected ? `, ${rejected} rejected (protected parts changed; run again to retry them)` : ''}\r`);
        }
      }),
    );
    const aligned = alignButtons(lang, t);
    save();
    console.log(`\n${LANG_NAMES[lang]}: ${done} translated, ${rejected} rejected${aligned ? `, ${aligned} button names aligned with the page` : ''}`);
  }
}

/**
 * The coach's own buttons, as lab text names them in bold. The translator keeps bold names in English (IDE controls look
 * so), but the page shows these buttons translated: "press **Next**" must become "**次へ** を押してください".
 */
const COACH_BUTTONS = ['Next', 'Back', 'Skip', 'Start', 'Resume', 'Set it up for me', 'Finish this section for me…', 'Catch me up…', 'Open it for me', 'Do it myself…', 'Read through it', 'Continue anyway', 'Switch for me'];
function alignButtons(lang, t) {
  let n = 0;
  for (const name of COACH_BUTTONS) {
    const shown = t.ui.get(name)?.[lang];
    if (!shown) continue;
    for (const bare of new Set([name, name.replace(/…$/, '')])) {
      const english = `**${bare}**`;
      const local = `**${shown.replace(/…$/, '')}**`;
      for (const e of t.text.values()) {
        if (!e.from && e.en.includes(english) && e[lang].includes(english)) {
          e[lang] = e[lang].split(english).join(local);
          n++;
        }
        if (lang === 'ko' && e[lang].includes(local)) e[lang] = particles(e[lang], local);
      }
    }
  }
  return n;
}

/**
 * Korean particles follow the sound of the word before them: "**Next**를" became "**다음**를", but 다음 ends in a
 * consonant and takes 을. Fixes the particle right after `word` (을/를, 이/가, 은/는, 과/와, 으로/로).
 */
function particles(text, word) {
  const last = word.replace(/\*/g, '').trim().slice(-1).charCodeAt(0) - 0xac00;
  if (last < 0 || last > 11171) return text;
  const coda = last % 28; // 0: ends in a vowel; 8: ends in ㄹ
  const pairs = [['을', '를'], ['이', '가'], ['은', '는'], ['과', '와']];
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = text;
  for (const [withCoda, withoutCoda] of pairs) out = out.replace(new RegExp(`${esc}(${withCoda}|${withoutCoda})(?![가-힣])`, 'g'), `${word}${coda ? withCoda : withoutCoda}`);
  return out.replace(new RegExp(`${esc}(으로|로)(?![가-힣])`, 'g'), `${word}${coda && coda !== 8 ? '으로' : '로'}`);
}

async function buttons() {
  for (const lang of langs) {
    const d = await todo(lang);
    const n = alignButtons(lang, d.t);
    saveTranslations(lang, d.t, { ui: d.ui, text: d.text });
    console.log(`${LANG_NAMES[lang]}: ${n} button names in lab text now as the page shows them`);
  }
}

async function check() {
  let bad = 0;
  for (const lang of langs) {
    const t = loadTranslations(lang);
    for (const m of [t.ui, t.text])
      for (const e of m.values())
        if (!sameParts(e.en, e[lang])) {
          bad++;
          console.log(`✗ ${lang}: ${e.en.slice(0, 80).replace(/\n/g, ' ')}…\n    English keeps ${JSON.stringify(protectedParts(e.en))}, translation ${JSON.stringify(protectedParts(e[lang]))}`);
        }
  }
  console.log(`${bad ? '✗' : '✓'} ${bad} translations change a protected part`);
  process.exitCode = bad ? 1 : 0;
}

async function prune() {
  for (const lang of langs) {
    const d = await todo(lang);
    const before = d.t.ui.size + d.t.text.size;
    saveTranslations(lang, d.t, { ui: d.ui, text: d.text }, { prune: true });
    const after = loadTranslations(lang);
    console.log(`${LANG_NAMES[lang]}: ${before - after.ui.size - after.text.size} translations no longer used, removed`);
  }
}

if (cmd === 'status') await status();
else if (cmd === 'seed') seed();
else if (cmd === 'run') await run();
else if (cmd === 'check') await check();
else if (cmd === 'buttons') await buttons();
else if (cmd === 'prune') await prune();
else {
  console.log('usage: node tools/translate.mjs status | seed | run [--lang ja,ko] [--max-chars n] [--only ui|text] | check | buttons | prune');
  process.exitCode = 2;
}
