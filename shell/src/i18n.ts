/**
 * The coach page in the learner's language: English (the source), Japanese or Korean.
 *
 * - `tr(source, vars)`: the page's own text. The source is the English text itself, written as a literal at the call
 *   (the build collects every one); `{name}` marks a value. Missing translations show the English.
 * - `textFields(content)`: every text of the training a learner reads (titles, summaries, step text, callouts...), each
 *   with a stable key. The build, tools/translate.mjs and the page all use this one function.
 * - A language pack (`lang-<id>.json`, next to the page) maps the page's sources to their translations, and the
 *   training's texts by `textId(english)`: a translation applies only to the English it was made from, so a text
 *   edited since shows in English until it is translated again.
 *
 * The language comes from `?lang=` on the page, else the learner's choice (localStorage), else the browser's.
 * Changing it reloads the page, so text is only ever looked up once the pack is in.
 */
import type { Content, DemoItem } from './types';

export type Lang = 'en' | 'ja' | 'ko';
/** `ideTranslated`: Vantiq ships the IDE in this language (in Korean it shows the IDE in English). */
export const LANGUAGES: { id: Lang; name: string; ideTranslated: boolean }[] = [
  { id: 'en', name: 'English', ideTranslated: true },
  { id: 'ja', name: '日本語', ideTranslated: true },
  { id: 'ko', name: '한국어', ideTranslated: false },
];
// config.ts's STORAGE_PREFIX, written out: tools load this module in Node, where config.ts cannot run (it reads location).
const LANG_KEY = 'vantiqAcademy.v1.lang';

export interface Pack {
  lang: Lang;
  version: string;
  ui: Record<string, string>; // English source -> translation
  text: Record<string, string>; // textId(English) -> translation
}

let current: Lang = 'en';
let ui: Record<string, string> = {};
const originals = new Map<string, string>(); // field key -> its English, for "Show English"

/** The language to show: `?lang=` (and remembered), else the stored choice, else the browser's, else English. */
export function chooseLang(): Lang {
  const known = (x: string | null | undefined): Lang | null => (LANGUAGES.find((l) => l.id === (x || '').toLowerCase().slice(0, 2))?.id ?? null);
  const fromUrl = known(new URLSearchParams(location.search).get('lang'));
  let stored: string | null = null;
  try {
    if (fromUrl) localStorage.setItem(LANG_KEY, fromUrl);
    stored = localStorage.getItem(LANG_KEY);
  } catch {
    /* storage blocked */
  }
  current = fromUrl || known(stored) || (navigator.languages || [navigator.language]).map(known).find(Boolean) || 'en';
  document.documentElement.lang = current;
  return current;
}

export const lang = (): Lang => current;
export const translated = (): boolean => current !== 'en';

/** Remember a new language and reload the page in it. */
export function switchLang(to: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, to);
  } catch {
    /* storage blocked: the URL still carries it */
  }
  const url = new URL(location.href);
  url.searchParams.delete('lang');
  if (to !== 'en') url.searchParams.set('lang', to);
  location.replace(url.toString());
}

/** The page's own text in the current language. `source` must be a literal at every call: the build collects them. */
export function tr(source: string, vars?: Record<string, unknown>): string {
  const s = ui[source] ?? source;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Like tr, for text with elements in it ("Type {name} to confirm"): the pieces in the translation's order. */
export function trParts(source: string, parts: Record<string, Node | string>): (Node | string)[] {
  const out: (Node | string)[] = [];
  const s = ui[source] ?? source;
  let last = 0;
  for (const m of s.matchAll(/\{(\w+)\}/g)) {
    out.push(s.slice(last, m.index));
    out.push(m[1] in parts ? parts[m[1]] : m[0]);
    last = (m.index ?? 0) + m[0].length;
  }
  out.push(s.slice(last));
  return out.filter((x) => x !== '');
}

/**
 * The id of an English text in a pack: cyrb53, a 53-bit hash (no collision is to be expected among the training's
 * ~10,000 texts), in base 36. tools/translate.mjs and the build compute it with this same function.
 */
export function textId(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export interface TextField {
  key: string; // stable: "step:<section>:<step>:text"
  get(): string | undefined;
  set(v: string): void;
}

/** Every text of the training that a learner reads. Hints and coach notes are for the AI coach and stay English. */
export function textFields(c: Pick<Content, 'paths' | 'courses' | 'labs' | 'lessons' | 'solutions'>): TextField[] {
  const out: TextField[] = [];
  const field = (key: string, o: any, prop: string) => {
    if (o && typeof o[prop] === 'string' && o[prop].trim()) out.push({ key, get: () => o[prop], set: (v) => (o[prop] = v) });
  };
  for (const p of c.paths) {
    field(`path:${p.id}:title`, p, 'title');
    field(`path:${p.id}:summary`, p, 'summary');
  }
  for (const course of c.courses) {
    field(`course:${course.id}:title`, course, 'title');
    field(`course:${course.id}:group`, course, 'group');
    for (const u of course.units) {
      field(`unit:${u.id}:title`, u, 'title');
      for (const t of u.topics) field(`topic:${u.id}:${t.section || t.lab}:title`, t, 'title');
    }
  }
  for (const lab of c.labs) {
    field(`lab:${lab.id}:title`, lab, 'title');
    field(`lab:${lab.id}:summary`, lab, 'summary');
    for (const l of lab.links || []) field(`lab:${lab.id}:link:${l.url}`, l, 'title');
  }
  const demo = (items: DemoItem[] | undefined, at: string) =>
    (items || []).forEach((d, i) => {
      if ('do' in d) demo(d.do, `${at}.${i}`);
      else {
        field(`${at}.${i}:text`, d, 'text');
        field(`${at}.${i}:note`, d, 'note');
      }
    });
  for (const l of c.lessons) {
    field(`lesson:${l.id}:title`, l, 'title');
    field(`lesson:${l.id}:summary`, l, 'summary');
    for (const s of l.steps) {
      const at = `step:${l.id}:${s.id}`;
      field(`${at}:title`, s, 'title');
      field(`${at}:text`, s, 'text');
      if (s.video) field(`${at}:video`, s.video, 'title');
      for (const k of s.kb || []) field(`${at}:kb:${k.uri}`, k, 'note');
      demo(s.demo, `${at}:demo`);
    }
  }
  for (const [id, s] of Object.entries(c.solutions || {})) field(`solution:${id}:summary`, s, 'summary');
  return out;
}

/** The English of a field the pack replaced (for "Show English"); the text itself when it was not replaced. */
export const englishOf = (key: string, shown: string): string => originals.get(key) ?? shown;

/**
 * Load the pack of the chosen language and put it into the content. Without one (not deployed, an older kit, a network
 * error) the page stays in English, so a missing pack never breaks a lab.
 */
export async function loadPack(content: Content): Promise<{ ui: number; text: number; of: number } | null> {
  if (current === 'en') return null;
  let pack: Pack;
  try {
    const r = await fetch(`lang-${current}.json`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(String(r.status));
    pack = await r.json();
  } catch {
    return null;
  }
  ui = pack.ui || {};
  let applied = 0;
  const fields = textFields(content);
  for (const f of fields) {
    const en = f.get() as string;
    const t = pack.text?.[textId(en)];
    if (t === undefined) continue;
    originals.set(f.key, en);
    f.set(t);
    applied++;
  }
  return { ui: Object.keys(ui).length, text: applied, of: fields.length };
}
