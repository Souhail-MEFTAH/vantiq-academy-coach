/**
 * Read content/: courses.yaml (start, paths, the course order), a file per course in content/courses/ (its units and their
 * topics), the lab folders (lab.yaml, one YAML file per section, solution.json) and build the shape the Coach Shell uses.
 * Shared by shell/build.mjs (which validates the rest) and tools/report.mjs (which needs the titles).
 *
 * A course is a list of units (for the courses of the course portal a unit is a LearnDash lesson), a unit a list of topics:
 * lectures and labs, in order. In the code a lab's section is a `Lesson`. Every video (a lecture, or a recording of a lab
 * being done: `walkthrough` in lab.yaml) becomes a section of its own, "v-<video id>", with one step that is done when the
 * video has been watched; a video used in two places is one section.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const CONTENT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'content');
const readYaml = (...p) => yaml.load(fs.readFileSync(path.join(CONTENT, ...p), 'utf8'), { filename: p.join('/') }); // the name shows in its errors
const LAB_KEYS = new Set(['title', 'summary', 'walkthrough', 'project', 'needs', 'namespaces', 'sections', 'links']);
const COURSE_KEYS = new Set(['title', 'portal', 'group', 'units']);
const VIDEO_KEYS = new Set(['vimeo', 'youtube', 'title', 'seconds', 'uri', 'text']);
const VIMEO = /^\d{6,12}(\/[0-9a-f]+)?$/; // number, or number/code when unlisted
const YOUTUBE = /^[A-Za-z0-9_-]{11}$/; // the id in youtu.be/<id>

/** Where a video plays from, and its id there (Vimeo: the number without the code). */
const hostOf = (v) => (v.youtube !== undefined ? { host: 'youtube', id: String(v.youtube) } : { host: 'vimeo', id: String(v.vimeo).split('/')[0], unlisted: String(v.vimeo).includes('/') || undefined });

/** A video as a section of its own: one step, done when it has been watched (or skipped). */
function videoSection(v, walkthrough) {
  const { host, id, unlisted } = hostOf(v);
  return {
    id: `v-${id}`,
    kind: 'video',
    walkthrough: walkthrough || undefined,
    title: v.title,
    minutes: Math.max(1, Math.round(v.seconds / 60)),
    summary: v.title,
    coachNote: 'The learner is at a Vantiq training video. Answer questions about it from its transcript: read the uri in `video` with Kb.read. To link to the video use `link` in `video`, never an address from the transcript (it may be another copy).',
    steps: [{ id: `watch-${id}`, title: v.title, text: v.text || '', video: { id, host, title: v.title, seconds: v.seconds, uri: v.uri, unlisted }, verify: [{ watched: id }] }],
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
  const { start = [], paths = [], courses: order = [] } = readYaml('courses.yaml');
  const labs = [];
  const lessons = [];
  const solutions = {};
  const videoCodes = {}; // unlisted videos play only with their code; codes stay out of the public page
  const videos = new Set();

  for (const id of order) if (typeof id !== 'string') err('courses.yaml', 'courses: a list of course ids, each with a file content/courses/<id>.yaml');
  for (const id of new Set(order)) if (order.indexOf(id) !== order.lastIndexOf(id)) err('courses.yaml', `course ${id} is listed twice`);
  const files = fs.readdirSync(path.join(CONTENT, 'courses')).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -5));
  for (const f of files) if (!order.includes(f)) err(`course ${f}`, 'has a file but is not in the course list of courses.yaml');
  // The home screen: the start courses, a category per path (its courses in order), then the other courses by group.
  if (!paths.length) err('courses.yaml', 'paths: at least one training path');
  for (const id of start) if (!order.includes(id)) err('courses.yaml', `start: unknown course ${id}`);
  for (const p of paths) {
    const where = `path ${p.id || '?'}`;
    if (!/^[a-z][a-z0-9-]*$/.test(p.id || '') || !p.title || !p.summary || !p.courses?.length) err(where, 'a path needs id (lower case), title, summary and courses');
    if (paths.filter((x) => x.id === p.id).length > 1) err(where, 'two paths have this id');
    for (const k of Object.keys(p)) if (!['id', 'title', 'summary', 'courses'].includes(k)) err(where, `unknown key "${k}"`);
    const all = p.courses || [];
    for (const id of all) if (!order.includes(id)) err(where, `unknown course ${id}`);
    for (const id of new Set(all)) if (all.indexOf(id) !== all.lastIndexOf(id)) err(where, `course ${id} is listed twice`);
  }

  /** A video of a course or of a lab's walkthrough: checked, its code kept apart, its section made once. */
  const addVideo = (v, where, walkthrough) => {
    const ok = v && (v.youtube !== undefined ? v.vimeo === undefined && YOUTUBE.test(String(v.youtube)) : VIMEO.test(String(v.vimeo ?? '')));
    if (!ok || !v.title || !(v.seconds > 0)) err(where, 'a video needs vimeo (its number, or number/code when unlisted) or youtube (its 11-character id), title and seconds');
    for (const k of Object.keys(v || {})) if (!VIDEO_KEYS.has(k)) err(where, `video: unknown key "${k}"`);
    if (!ok) return null;
    if (v.vimeo !== undefined) {
      const [number, code] = String(v.vimeo).split('/');
      if (code) videoCodes[number] = code;
    }
    const s = videoSection(v, walkthrough);
    if (!videos.has(s.id)) {
      videos.add(s.id);
      lessons.push(s);
    }
    return s.id;
  };

  // Courses: units and their topics, in order. A lab belongs to exactly one unit.
  const courses = [];
  const labUse = new Map(); // lab id -> unit id
  for (const id of order) {
    const where = `course ${id}`;
    if (!files.includes(id)) {
      err(where, `no file content/courses/${id}.yaml`);
      continue;
    }
    const f = readYaml('courses', `${id}.yaml`) || {};
    for (const k of Object.keys(f)) if (!COURSE_KEYS.has(k)) err(where, `unknown key "${k}"`);
    if (!f.title || !f.units?.length) err(where, 'a course needs a title and units');
    const units = (f.units || []).map((u, i) => {
      const uid = `${id}-u${i + 1}`;
      if (!u?.title || !u.topics?.length) err(`${where}, unit ${i + 1}`, 'a unit needs a title and topics');
      const topics = (u?.topics || []).map((t, k) => {
        const at = `${where}, unit ${i + 1} ("${u.title}"), topic ${k + 1}`;
        if (t?.video) return { kind: 'video', title: t.video.title, section: addVideo(t.video, at) };
        if (t?.lab) {
          if (labUse.has(t.lab)) err(at, `lab ${t.lab} is already in unit ${labUse.get(t.lab)}`);
          labUse.set(t.lab, uid);
          return { kind: 'lab', title: '', lab: t.lab };
        }
        err(at, 'a topic is { video: {...} } or { lab: <lab folder> }');
        return null;
      });
      return { id: uid, title: u?.title || '', topics: topics.filter((t) => t && (t.kind === 'lab' || t.section)) };
    });
    courses.push({ id, title: f.title, group: f.group, portal: f.portal, units, labs: units.flatMap((u) => u.topics.filter((t) => t.kind === 'lab').map((t) => t.lab)) });
  }

  // Labs, in the order their units come.
  const folders = fs.readdirSync(path.join(CONTENT, 'labs')).filter((d) => fs.statSync(path.join(CONTENT, 'labs', d)).isDirectory());
  for (const d of folders) if (!labUse.has(d)) err(`lab ${d}`, 'is in no unit of a course');
  for (const id of labUse.keys()) {
    const where = `lab ${id}`;
    if (!folders.includes(id) || !fs.existsSync(path.join(CONTENT, 'labs', id, 'lab.yaml'))) {
      err(where, `no content/labs/${id}/lab.yaml`);
      continue;
    }
    const { walkthrough = [], ...rest } = readYaml('labs', id, 'lab.yaml');
    const lab = { id, sections: [], ...rest };
    for (const k of Object.keys(rest)) if (!LAB_KEYS.has(k)) err(where, `unknown key "${k}"`);
    if (!lab.title || !lab.sections.length || !lab.summary) err(where, 'lab.yaml needs a title, a summary and sections (videos of their own go into the course file)');
    for (const x of lab.links || []) if (!x.title || !/^https:\/\/community\.vantiq\.com\//.test(x.url || '')) err(where, 'a link needs a title and an address on community.vantiq.com');
    const walk = walkthrough.map((v) => addVideo(v, `${where}, walkthrough`, true)).filter(Boolean);
    if (walk.length) lab.walkthrough = walk;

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
  // A lab topic is titled by its lab.
  for (const c of courses) for (const u of c.units) for (const t of u.topics) if (t.kind === 'lab') t.title = labs.find((l) => l.id === t.lab)?.title || t.lab;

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
