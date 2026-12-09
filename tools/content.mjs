/**
 * Read content/: courses.yaml, the lab folders (lab.yaml, one YAML file per section, solution.json) and build the shape the
 * Coach Shell uses. Shared by shell/build.mjs (which validates the rest) and tools/report.mjs (which needs the titles).
 *
 * In the code a lab's section is a `Lesson`. A lab's videos become one more, "<lab id>-video", that comes before the others.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const CONTENT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'content');
const readYaml = (...p) => yaml.load(fs.readFileSync(path.join(CONTENT, ...p), 'utf8'), { filename: p.join('/') }); // the name shows in its errors
const LAB_KEYS = new Set(['title', 'summary', 'videos', 'project', 'needs', 'namespaces', 'sections', 'links']);
const VIDEO_KEYS = new Set(['vimeo', 'youtube', 'title', 'seconds', 'uri', 'text']);
const VIMEO = /^\d{6,12}(\/[0-9a-f]+)?$/; // number, or number/code when unlisted
const YOUTUBE = /^[A-Za-z0-9_-]{11}$/; // the id in youtu.be/<id>

/** Where a video of lab.yaml plays from, and its id there (Vimeo: the number without the code). */
const hostOf = (v) => (v.youtube !== undefined ? { host: 'youtube', id: String(v.youtube) } : { host: 'vimeo', id: String(v.vimeo).split('/')[0], unlisted: String(v.vimeo).includes('/') || undefined });

/** The videos of a lab as a section: one step per video, done when it has been watched (or skipped). */
function videoLesson(labId, videos) {
  const total = videos.reduce((n, v) => n + v.seconds, 0);
  return {
    id: `${labId}-video`,
    kind: 'video',
    title: videos.length === 1 ? `Watch: ${videos[0].title}` : `Watch: ${videos.length} short videos`,
    minutes: Math.max(1, Math.round(total / 60)),
    summary: videos.map((v) => v.title).join(', '),
    coachNote: 'The learner is at a Vantiq training video. Answer questions about it from its transcript: read the uri in `video` with Kb.read. To link to the video use `link` in `video`, never an address from the transcript (it may be another copy).',
    steps: videos.map((v) => {
      const { host, id, unlisted } = hostOf(v);
      return {
        id: `watch-${id}`,
        title: v.title,
        text: v.text || '',
        video: { id, host, title: v.title, seconds: v.seconds, uri: v.uri, unlisted },
        verify: [{ watched: id }],
      };
    }),
  };
}

/**
 * The UI map: content/ui-map/ide.yaml (`ide`, `anchors`) plus the anchors of every other file there (a file per group of
 * labs keeps authors of different labs out of each other's way). An anchor defined twice is a problem for `err`.
 */
export function loadUiMap(err = () => undefined) {
  const dir = path.join(CONTENT, 'ui-map');
  const doc = readYaml('ui-map', 'ide.yaml');
  const from = Object.fromEntries(Object.keys(doc.anchors || {}).map((k) => [k, 'ide.yaml']));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.yaml') && x !== 'ide.yaml').sort()) {
    const extra = readYaml('ui-map', f)?.anchors || {};
    for (const [k, a] of Object.entries(extra)) {
      if (from[k]) err(`ui-map ${k}`, `defined in ${from[k]} and again in ${f}`);
      else {
        doc.anchors[k] = a;
        from[k] = f;
      }
    }
  }
  return doc;
}

/** Problems go to `err(where, message)`; the caller decides whether they stop anything. */
export function loadContent(err = () => undefined) {
  const { start = [], paths = [], courses = [] } = readYaml('courses.yaml');
  const labs = [];
  const lessons = [];
  const solutions = {};
  const videoCodes = {}; // unlisted videos play only with their code; codes stay out of the public page
  const listed = courses.flatMap((c) => c.labs || []);
  for (const c of courses) if (!c.id || !c.title || !c.labs?.length) err('courses.yaml', 'a course needs id, title and labs');
  for (const id of new Set(listed)) if (listed.indexOf(id) !== listed.lastIndexOf(id)) err('courses.yaml', `lab ${id} is listed twice`);
  // The home screen: the start courses, a category per path (its courses in order), then the other courses by group.
  if (!paths.length) err('courses.yaml', 'paths: at least one training path');
  const courseIds = new Set(courses.map((c) => c.id));
  for (const id of start) if (!courseIds.has(id)) err('courses.yaml', `start: unknown course ${id}`);
  for (const p of paths) {
    const where = `path ${p.id || '?'}`;
    if (!/^[a-z][a-z0-9-]*$/.test(p.id || '') || !p.title || !p.summary || !p.courses?.length) err(where, 'a path needs id (lower case), title, summary and courses');
    if (paths.filter((x) => x.id === p.id).length > 1) err(where, 'two paths have this id');
    for (const k of Object.keys(p)) if (!['id', 'title', 'summary', 'courses'].includes(k)) err(where, `unknown key "${k}"`);
    const all = p.courses || [];
    for (const id of all) if (!courseIds.has(id)) err(where, `unknown course ${id}`);
    for (const id of new Set(all)) if (all.indexOf(id) !== all.lastIndexOf(id)) err(where, `course ${id} is listed twice`);
  }

  const folders = fs.readdirSync(path.join(CONTENT, 'labs')).filter((d) => fs.statSync(path.join(CONTENT, 'labs', d)).isDirectory());
  for (const d of folders) if (!listed.includes(d)) err(`lab ${d}`, 'is not listed in courses.yaml');
  for (const id of new Set(listed)) {
    const where = `lab ${id}`;
    if (!folders.includes(id)) {
      err(where, `no folder content/labs/${id}`);
      continue;
    }
    if (!fs.existsSync(path.join(CONTENT, 'labs', id, 'lab.yaml'))) {
      err(where, 'no lab.yaml');
      continue;
    }
    const { videos = [], ...rest } = readYaml('labs', id, 'lab.yaml');
    const lab = { id, sections: [], ...rest };
    for (const k of Object.keys(rest)) if (!LAB_KEYS.has(k)) err(where, `unknown key "${k}"`);
    if (!lab.title || !(lab.sections.length || videos.length)) err(where, 'lab.yaml needs a title, and sections or videos');
    if (lab.sections.length && !lab.summary) err(where, 'a lab with sections needs a summary');

    for (const v of videos) {
      const ok = v.youtube !== undefined ? v.vimeo === undefined && YOUTUBE.test(String(v.youtube)) : VIMEO.test(String(v.vimeo ?? ''));
      if (!ok || !v.title || !(v.seconds > 0)) err(where, 'a video needs vimeo (its number, or number/code when unlisted) or youtube (its 11-character id), title and seconds');
      for (const k of Object.keys(v)) if (!VIDEO_KEYS.has(k)) err(where, `video: unknown key "${k}"`);
    }
    for (const v of videos.filter((x) => x.vimeo !== undefined)) {
      const [number, code] = String(v.vimeo).split('/');
      if (code) videoCodes[number] = code;
    }
    for (const x of lab.links || []) if (!x.title || !/^https:\/\/community\.vantiq\.com\//.test(x.url || '')) err(where, 'a link needs a title and an address on community.vantiq.com');
    if (videos.length) {
      lab.video = `${id}-video`;
      lessons.push(videoLesson(id, videos));
    }

    const own = new Map();
    for (const f of fs.readdirSync(path.join(CONTENT, 'labs', id)).filter((x) => x.endsWith('.yaml') && x !== 'lab.yaml')) {
      const l = readYaml('labs', id, f);
      if (f !== `${l.id}.yaml`) err(where, `${f}: the file must be named after the section's id (${l.id})`);
      if (!lab.sections.includes(l.id)) err(where, `${l.id} is not in the lab's sections`);
      own.set(l.id, l);
    }
    for (const s of lab.sections) {
      if (own.has(s)) lessons.push(own.get(s));
      else err(where, `unknown section ${s}`);
    }

    const solution = path.join(CONTENT, 'labs', id, 'solution.json');
    if (fs.existsSync(solution)) Object.assign(solutions, JSON.parse(fs.readFileSync(solution, 'utf8')).lessons);
    labs.push(lab);
  }

  // {{section:<id>}} in any text becomes "section 5", so texts stay right when sections are added or moved.
  const expand = (value, l) => {
    if (typeof value === 'string')
      return value.replace(/\{\{section:([\w-]+)\}\}/g, (_, id) => {
        const n = (labs.find((x) => x.sections.includes(l.id))?.sections.indexOf(id) ?? -1) + 1;
        if (!n) err(`section ${l.id}`, `{{section:${id}}} is not a section of this lab`);
        return `section ${n}`;
      });
    if (Array.isArray(value)) return value.map((x) => expand(x, l));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, expand(x, l)]));
    return value;
  };
  return { start, paths, courses, labs, lessons: lessons.map((l) => expand(l, l)), solutions, videoCodes };
}
