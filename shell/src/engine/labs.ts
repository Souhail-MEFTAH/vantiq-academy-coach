/**
 * Labs: how far a learner is in each, and which section comes next. Pure functions over the content and the progress
 * of its sections (`Lesson` in the code). A lab's videos are a section of their own: they come first and do not count
 * towards the lab being done, so someone who already knows the material can go straight to the hands-on part.
 */
import type { Condition, Content, DemoItem, Lab, Lesson, Path } from '../types';
import type { LessonProgress } from './lesson';

type Progress = Record<string, LessonProgress>;

export const labOf = (c: Content, lessonId: string): Lab | undefined => c.labs.find((x) => x.sections.includes(lessonId) || x.video === lessonId);

export const lessonOf = (c: Content, id: string): Lesson => c.lessons.find((l) => l.id === id)!;

/** "section 4", or "the video". */
export function sectionName(c: Content, lessonId: string): string {
  const lab = labOf(c, lessonId);
  return lab?.sections.includes(lessonId) ? `section ${lab.sections.indexOf(lessonId) + 1}` : 'the video';
}

/** What counts towards a lab being done: its sections, or the videos of a video lesson. */
const workOf = (lab: Lab): string[] => (lab.sections.length || !lab.video ? lab.sections : [lab.video]);

/** Every section that works in this lab's shared project, across labs, in course order: each builds on those before it. */
export const chainOf = (c: Content, lab: Lab): string[] => (lab.project ? c.labs.filter((x) => x.project?.name === lab.project!.name).flatMap((x) => x.sections) : lab.sections);

/** In progress, past its first step. */
export const begun = (p?: LessonProgress) => !!p && !p.done && (p.step > 0 || !!p.completed?.length);

export interface LabState {
  done: number; // hands-on sections, or the videos of a video lesson as one
  total: number;
  minutes: number; // videos included
  started: boolean;
  finished: boolean;
  touched: number; // last change of any of its sections
}

export function labState(c: Content, lab: Lab, progress: Progress): LabState {
  const all = [...(lab.video ? [lab.video] : []), ...lab.sections];
  const work = workOf(lab);
  const done = work.filter((id) => progress[id]?.done).length;
  return {
    done,
    total: work.length,
    minutes: all.reduce((n, id) => n + (lessonOf(c, id).minutes || 0), 0),
    started: all.some((id) => progress[id]?.done || begun(progress[id])),
    finished: done === work.length,
    touched: Math.max(0, ...all.map((id) => progress[id]?.updatedAt || 0)),
  };
}

/**
 * Where Start, Resume and Continue go: the section the learner was last in, else the first unfinished one after the
 * last finished one, else any unfinished one. Null when the hands-on part is done.
 */
export function nextIn(lab: Lab, progress: Progress): string | null {
  const open = (id: string) => !progress[id]?.done;
  if (!workOf(lab).some(open)) return null;
  const all = [...(lab.video ? [lab.video] : []), ...lab.sections];
  if (!all.some((id) => progress[id]?.done || begun(progress[id]))) return all[0];
  const running = all.filter((id) => begun(progress[id])).sort((a, b) => (progress[b].updatedAt || 0) - (progress[a].updatedAt || 0))[0];
  if (running) return running;
  const last = Math.max(...lab.sections.map((id, i) => (open(id) ? -1 : i)));
  return lab.sections.slice(last + 1).find(open) || lab.sections.find(open)!;
}

/** The unfinished lab the learner worked in last. */
export function currentLab(c: Content, progress: Progress): Lab | null {
  const started = c.labs.map((lab) => ({ lab, s: labState(c, lab, progress) })).filter((x) => x.s.started && !x.s.finished);
  return started.sort((a, b) => b.s.touched - a.s.touched)[0]?.lab || null;
}

/** The first unfinished lab after this one: in the learner's path when it has the lab, else in course order. */
export function labAfter(c: Content, lab: Lab, progress: Progress, order: Lab[] = c.labs): Lab | null {
  const list = order.includes(lab) ? order : c.labs;
  return list.slice(list.indexOf(lab) + 1).find((x) => !labState(c, x, progress).finished) || null;
}

/** The labs of a path, course by course in its order; each lab once. */
export function pathLabs(c: Content, path: Path): Lab[] {
  const ids = path.courses.flatMap((id) => c.courses.find((x) => x.id === id)?.labs || []);
  return [...new Set(ids)].map((id) => c.labs.find((x) => x.id === id)).filter((x): x is Lab => !!x);
}

/** Where Continue goes on a path: the unfinished lab the learner worked in last (in the path or not), else the path's first unfinished lab. */
export function pathNext(c: Content, path: Path, progress: Progress): Lab | null {
  return currentLab(c, progress) || pathLabs(c, path).find((lab) => !labState(c, lab, progress).finished) || null;
}

/**
 * The resource a step works on, so it can be opened when none of the step's controls is on screen (after a reload, or
 * when the learner closed the pane). The step itself says so, else the nearest step before it that does.
 */
export function resourceOf(l: Lesson, index: number): { resource: string; id: string } | null {
  const ref = (x?: string) => (x ? { resource: x.slice(0, x.indexOf('/')), id: x.slice(x.indexOf('/') + 1) } : null);
  const inCheck = (c: Condition): ReturnType<typeof resourceOf> =>
    c.handler ? { resource: 'collaborationtypes', id: c.handler.id } : ref(c.active || c.saved) || (c.any || []).map(inCheck).find(Boolean) || null;
  const inDemo = (d: DemoItem): ReturnType<typeof resourceOf> =>
    'do' in d ? d.do.map(inDemo).find(Boolean) || null : d.type === 'openResource' && d.resource && d.id ? { resource: d.resource, id: d.id } : null;
  for (let i = index; i >= 0; i--) {
    const step = l.steps[i];
    const at = (step.demo || []).map(inDemo).find(Boolean) || (step.verify || []).map(inCheck).find(Boolean);
    if (at) return at;
  }
  return null;
}
