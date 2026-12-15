/**
 * Courses, units and labs: how far a learner is, and what comes next. Pure functions over the content and the progress of
 * its sections (`Lesson` in the code). A course is a list of units (for the courses of the course portal, a unit is a
 * LearnDash lesson); a unit is a list of topics, lectures and labs, in order. Every video is a section of its own; a lab's
 * walkthroughs (recordings of the lab being done) come before its hands-on sections. What counts towards a unit being done
 * is its labs' sections (or its videos when it has no lab): someone who knows the material may skip the videos.
 */
import { tr } from '../i18n';
import type { Condition, Content, DemoItem, Lab, Lesson, Path, Unit } from '../types';
import type { LessonProgress } from './lesson';

type Progress = Record<string, LessonProgress>;

/** The lab a section belongs to: one of its hands-on sections, or one of its walkthroughs. Lectures belong to no lab. */
export const labOf = (c: Content, lessonId: string): Lab | undefined => c.labs.find((x) => x.sections.includes(lessonId) || !!x.walkthrough?.includes(lessonId));

export const lessonOf = (c: Content, id: string): Lesson => c.lessons.find((l) => l.id === id)!;

/** Every unit, course by course in course order. */
export const allUnits = (c: Content): Unit[] => c.courses.flatMap((x) => x.units);

export const unitById = (c: Content, id: string): Unit | undefined => allUnits(c).find((u) => u.id === id);

/** The course a unit belongs to. */
export const courseOf = (c: Content, unit: Unit) => c.courses.find((x) => x.units.includes(unit))!;

/** The sections of a unit, in order: a lecture gives its section, a lab its walkthroughs and then its hands-on sections. */
export function unitItems(c: Content, unit: Unit): string[] {
  return unit.topics.flatMap((t) => {
    if (t.kind === 'video') return t.section ? [t.section] : [];
    const lab = c.labs.find((l) => l.id === t.lab);
    return lab ? [...(lab.walkthrough || []), ...lab.sections] : [];
  });
}

/** What counts towards a unit being done: its labs' hands-on sections, or its lectures when it has no lab. */
export function unitWork(c: Content, unit: Unit): string[] {
  const labs = unit.topics.filter((t) => t.kind === 'lab').map((t) => c.labs.find((l) => l.id === t.lab)).filter((l): l is Lab => !!l);
  return labs.length ? labs.flatMap((l) => l.sections) : unit.topics.filter((t) => t.kind === 'video' && t.section).map((t) => t.section!);
}

/** Every unit a section is in (a lecture may be in several: a tutorial can reuse one). */
export function unitsOf(c: Content, lessonId: string): Unit[] {
  return allUnits(c).filter((u) => unitItems(c, u).includes(lessonId));
}

/** "section 4", or "the video". */
export function sectionName(c: Content, lessonId: string): string {
  const lab = labOf(c, lessonId);
  return lab?.sections.includes(lessonId) ? tr('section {n}', { n: lab.sections.indexOf(lessonId) + 1 }) : tr('the video');
}

/** Every section that works in this lab's shared project, across labs, in course order: each builds on those before it. */
export const chainOf = (c: Content, lab: Lab): string[] => (lab.project ? c.labs.filter((x) => x.project?.name === lab.project!.name).flatMap((x) => x.sections) : lab.sections);

/** In progress, past its first step. */
export const begun = (p?: LessonProgress) => !!p && !p.done && (p.step > 0 || !!p.completed?.length);

export interface UnitState {
  done: number; // of the work (see unitWork)
  total: number;
  minutes: number; // videos and walkthroughs included
  started: boolean;
  finished: boolean;
  touched: number; // last change of any of its sections
}

const stateOf = (c: Content, items: string[], work: string[], progress: Progress): UnitState => {
  const done = work.filter((id) => progress[id]?.done).length;
  return {
    done,
    total: work.length,
    minutes: items.reduce((n, id) => n + (lessonOf(c, id)?.minutes || 0), 0),
    started: items.some((id) => progress[id]?.done || begun(progress[id])),
    finished: done === work.length,
    touched: Math.max(0, ...items.map((id) => progress[id]?.updatedAt || 0)),
  };
};

export const unitState = (c: Content, unit: Unit, progress: Progress): UnitState => stateOf(c, unitItems(c, unit), unitWork(c, unit), progress);

/** A lab topic on its own: its hands-on sections (walkthroughs count in the minutes only). */
export const labState = (c: Content, lab: Lab, progress: Progress): UnitState => stateOf(c, [...(lab.walkthrough || []), ...lab.sections], lab.sections, progress);

/**
 * Where Start, Resume and Continue go in a unit: the section the learner was last in; else, the first one not done after the
 * last one done (a lecture placed after a lab comes next, as in LearnDash); else the first hands-on section not done.
 * Null when the unit is done and nothing follows the last section done.
 */
export function nextIn(c: Content, unit: Unit, progress: Progress): string | null {
  const items = unitItems(c, unit);
  const open = (id: string) => !progress[id]?.done;
  const running = items.filter((id) => begun(progress[id])).sort((a, b) => (progress[b].updatedAt || 0) - (progress[a].updatedAt || 0))[0];
  if (running) return running;
  if (!items.some((id) => progress[id]?.done || begun(progress[id]))) return items[0] ?? null;
  const last = Math.max(...items.map((id, i) => (progress[id]?.done ? i : -1)));
  return items.slice(last + 1).find(open) || unitWork(c, unit).find(open) || null;
}

/** The unfinished unit the learner worked in last. */
export function currentUnit(c: Content, progress: Progress): Unit | null {
  const started = allUnits(c)
    .map((unit) => ({ unit, s: unitState(c, unit, progress) }))
    .filter((x) => x.s.started && !x.s.finished);
  return started.sort((a, b) => b.s.touched - a.s.touched)[0]?.unit || null;
}

/** The first unfinished unit after this one: in the learner's path when it has the unit, else in course order. */
export function unitAfter(c: Content, unit: Unit, progress: Progress, order: Unit[] = allUnits(c)): Unit | null {
  const list = order.includes(unit) ? order : allUnits(c);
  return list.slice(list.indexOf(unit) + 1).find((x) => !unitState(c, x, progress).finished) || null;
}

/** The units of a path, course by course in its order; each unit once. */
export function pathUnits(c: Content, path: Path): Unit[] {
  return [...new Set(path.courses.flatMap((id) => c.courses.find((x) => x.id === id)?.units || []))];
}

/** Where Continue goes on a path: the unfinished unit the learner worked in last (in the path or not), else the path's first unfinished one. */
export function pathNext(c: Content, path: Path, progress: Progress): Unit | null {
  return currentUnit(c, progress) || pathUnits(c, path).find((u) => !unitState(c, u, progress).finished) || null;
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
