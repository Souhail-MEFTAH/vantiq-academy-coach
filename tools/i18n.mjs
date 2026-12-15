/**
 * Translations of the coach page: what there is to translate, what is translated, and the language packs.
 *
 * - The page's own text: the English literal of every tr()/trParts() call in shell/src (found with the TypeScript
 *   compiler; a call whose text is not a literal is an error, since nothing could translate it).
 * - The training's text: shell/src/i18n.ts textFields() over the built content, the same function the page uses.
 * - Translations: content/i18n/<lang>.yaml, pairs of English and translation in the order learners meet them.
 *   tools/translate.mjs keeps them; reviewers may edit any translation.
 * - A pack (dist/lang-<lang>.json, served next to the page): { ui: {English: translation}, text: {textId(English):
 *   translation} }, holding only translations whose English is still used.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import yaml from 'js-yaml';
import * as esbuild from 'esbuild';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'shell', 'src');
export const LANGS = ['ja', 'ko'];
export const LANG_NAMES = { ja: 'Japanese', ko: 'Korean' };

let shellI18n = null;
/** shell/src/i18n.ts, bundled for Node: textFields() and textId(), exactly as the page runs them. */
export async function shell() {
  if (shellI18n) return shellI18n;
  const r = await esbuild.build({ entryPoints: [path.join(SRC, 'i18n.ts')], bundle: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'silent' });
  const file = path.join(os.tmpdir(), `coach-i18n-${process.pid}.mjs`);
  fs.writeFileSync(file, r.outputFiles[0].text);
  shellI18n = await import(pathToFileURL(file).href);
  fs.rmSync(file, { force: true });
  return shellI18n;
}

/** Every tr()/trParts() source in shell/src, in file order, with where it is. `problems` lists calls without a literal. */
export function uiSources() {
  const ts = createRequire(path.join(ROOT, 'package.json'))('typescript');
  const out = [];
  const problems = [];
  const seen = new Set();
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) {
        if (f.name !== 'generated') walk(p);
      } else if (/\.ts$/.test(f.name) && f.name !== 'i18n.ts') {
        const sf = ts.createSourceFile(p, fs.readFileSync(p, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        const visit = (n) => {
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^(tr|trParts)$/.test(n.expression.text)) {
            const a = n.arguments[0];
            const where = `${path.relative(ROOT, p).replace(/\\/g, '/')}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
            if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) {
              if (!seen.has(a.text)) out.push({ text: a.text, where });
              seen.add(a.text);
            } else problems.push(`${where}: ${n.expression.text}() needs its English text as a literal`);
          }
          ts.forEachChild(n, visit);
        };
        visit(sf);
      }
    }
  };
  walk(SRC);
  return { sources: out, problems };
}

/** The training's texts a learner reads, unique, in content order: [{ text, key (the first place it is used) }]. */
export async function contentTexts(content) {
  const { textFields } = await shell();
  const out = [];
  const seen = new Set();
  for (const f of textFields(content)) {
    const text = f.get();
    if (!seen.has(text)) out.push({ text, key: f.key });
    seen.add(text);
  }
  return out;
}

/** What a translation must keep exactly: placeholders, {{tokens}}, ${vars}, code, URLs and link targets. */
export function protectedParts(s) {
  const parts = [];
  let rest = s.replace(/```[\s\S]*?```/g, (m) => (parts.push(m), ' '));
  rest = rest.replace(/`[^`\n]+`/g, (m) => (parts.push(m), ' '));
  for (const re of [/\{\{[^}]*\}\}/g, /\$\{[^}]*\}/g, /(?<![{$])\{[A-Za-z_]\w*\}(?!\})/g, /https?:\/\/[^\s)>\]"'`]+/g, /\]\(([^)\s]+)\)/g]) for (const m of rest.matchAll(re)) parts.push(m[0]);
  return parts.sort();
}
/** The same protected parts: none dropped, none invented (a part may be repeated: Korean names `LoadService` twice). */
export const sameParts = (a, b) => JSON.stringify([...new Set(protectedParts(a))]) === JSON.stringify([...new Set(protectedParts(b))]);

export const translationsFile = (lang) => path.join(ROOT, 'content', 'i18n', `${lang}.yaml`);

/** content/i18n/<lang>.yaml as maps: { ui: Map(en -> entry), text: Map(en -> entry) }; an entry is { en, <lang>, from? }. */
export function loadTranslations(lang) {
  const file = translationsFile(lang);
  const doc = fs.existsSync(file) ? yaml.load(fs.readFileSync(file, 'utf8')) || {} : {};
  const map = (list) => new Map((list || []).filter((e) => e && typeof e.en === 'string' && typeof e[lang] === 'string').map((e) => [e.en, e]));
  return { ui: map(doc.ui), text: map(doc.text) };
}

/** Write the translations back, in the given order of English texts (entries no longer used go to the end, or with prune). */
export function saveTranslations(lang, t, order = { ui: [], text: [] }, { prune = false } = {}) {
  const ordered = (m, keys) => {
    const known = new Set(keys);
    const used = keys.filter((k) => m.has(k)).map((k) => m.get(k));
    const rest = prune ? [] : [...m.values()].filter((e) => !known.has(e.en));
    return [...used, ...rest].map((e) => ({ en: e.en, [lang]: e[lang], ...(e.from ? { from: e.from } : {}) }));
  };
  const head = [
    `# The Vantiq Coach in ${LANG_NAMES[lang]}: pairs of English and ${LANG_NAMES[lang]}, in the order learners meet them.`,
    '# tools/translate.mjs adds what is missing (by machine) and, with prune, drops what is no longer used. Edit any',
    '# translation; keep {placeholders}, {{...}}, ${...}, `code` and code blocks exactly as in the English.',
    '# from: learndash marks titles taken from LearnDash; the machine never changes those.',
    '',
  ].join('\n');
  const body = yaml.dump({ lang, ui: ordered(t.ui, order.ui), text: ordered(t.text, order.text) }, { lineWidth: -1, noRefs: true, quotingType: '"' });
  fs.mkdirSync(path.dirname(translationsFile(lang)), { recursive: true });
  fs.writeFileSync(translationsFile(lang), head + body);
}

/** The pack of one language for this build, and how much of it is translated. */
export async function buildPack(lang, content, version) {
  const { textId } = await shell();
  const t = loadTranslations(lang);
  const { sources } = uiSources();
  const texts = await contentTexts(content);
  const pack = { lang, version, ui: {}, text: {} };
  for (const s of sources) if (t.ui.has(s.text)) pack.ui[s.text] = t.ui.get(s.text)[lang];
  for (const x of texts) if (t.text.has(x.text)) pack.text[textId(x.text)] = t.text.get(x.text)[lang];
  return { pack, ui: [Object.keys(pack.ui).length, sources.length], text: [Object.keys(pack.text).length, texts.length] };
}
