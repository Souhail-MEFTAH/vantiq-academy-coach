/**
 * Lesson engine: runs the steps of a lab's section (a `Lesson` in the code) against the live IDE with no model calls.
 * A step is done when all its verify conditions come to hold while the learner is on it (checked every tick and right
 * after IDE events), or when the learner presses Next. One that is done before they get there stays on screen, marked
 * so, until they press Next: they are here to learn how, and only their own doing moves them on. Progress persists per namespace and user.
 */
import type { Condition, Content, Lesson, Step } from '../types';
import { STORAGE_PREFIX } from '../config';
import { holds, hasResourceCheck, invalidateResources, type EvalContext } from './verify';

export interface LessonProgress {
  step: number;
  done: boolean;
  completed: string[]; // step ids
  startedAt: number;
  finishedAt?: number;
  updatedAt?: number; // last change, to merge with the server's copy
  restarted?: boolean; // started over since the last sync
}

/** A lesson event for the cohort report (Progress.record). */
export interface TrackEvent {
  lessonId: string;
  stepId?: string;
  step?: number;
  event: 'enter' | 'verified' | 'next' | 'skip' | 'back' | 'hint' | 'showMe' | 'ask' | 'done' | 'restart';
  ms?: number;
}

/** The server's copy of one lesson's progress (Progress.mine). */
export interface RemoteProgress {
  lessonId: string;
  step: number;
  done: boolean;
  completed?: string[];
  startedAt?: string | null; // null: reset by the learner and not started again (Progress.reset)
  updatedAt?: string;
  finishedAt?: string;
}

/** `already`: what the step asks for was there before the learner reached it. */
export type StepStatus = 'active' | 'verified' | 'already' | 'skipped';

const ADVANCE_MS = 1600; // long enough to see the tick

export interface EngineView {
  lesson: Lesson | null;
  index: number;
  step: Step | null;
  status: StepStatus;
  hintLevel: number;
  progress: Record<string, LessonProgress>;
}

export class LessonEngine {
  private lesson: Lesson | null = null;
  private index = 0;
  private status: StepStatus = 'active';
  private hintLevel = 0;
  private progress: Record<string, LessonProgress> = {};
  private listeners: ((v: EngineView) => void)[] = [];
  private checking = false;
  private lastPlatformCheck = 0;
  private advanceTimer = 0;
  private storageKey = '';
  private enteredAt = 0;
  private blocked = false;
  private passed = new Set<number>(); // steps of this run that did not apply, so Back does not bounce off them
  private untested = true; // the step has not been evaluated since the learner reached it
  private trackFns: ((e: TrackEvent) => void)[] = [];
  private changeFns: ((lessonId: string) => void)[] = [];

  constructor(private content: Content, private ctx: EvalContext) {
    setInterval(() => void this.tick(false), 400);
    ctx.sensor.onEvent((e) => {
      if (e.type === 'click') ctx.clicks.add(e.target);
      // Dialog closes and toasts usually mean something was saved: re-check the platform now.
      if (e.type === 'modal:close' || e.type === 'pane:open') {
        invalidateResources();
        void this.tick(true);
      } else void this.tick(false);
    });
  }

  /** Switch the progress store to this namespace/user. */
  bindLearner(ns: string, user: string): void {
    const key = `${STORAGE_PREFIX}.progress.${ns}.${user}`;
    if (key === this.storageKey) return;
    this.storageKey = key;
    try {
      this.progress = JSON.parse(localStorage.getItem(key) || '{}');
    } catch {
      this.progress = {};
    }
    // Until 2026-12-14 a lab's videos were one section "<lab>-video"; now every video is its own "v-<id>".
    for (const [id, p] of Object.entries(this.progress)) {
      if (!/-video$/.test(id) || this.lessonById(id)) continue;
      this.carryVideos(p.completed || [], p.updatedAt || Date.now());
      delete this.progress[id];
    }
    this.save();
    this.emit();
  }

  /** Videos watched in an old "<lab>-video" section (steps "watch-<id>") count as watched in their own sections. */
  private carryVideos(completed: string[], at: number): boolean {
    let changed = false;
    for (const step of completed) {
      const id = `v-${step.replace(/^watch-/, '')}`;
      if (!/^watch-/.test(step) || this.progress[id] || !this.lessonById(id)) continue;
      this.progress[id] = { step: 1, done: true, completed: [step], startedAt: at, finishedAt: at, updatedAt: at };
      changed = true;
      for (const fn of this.changeFns) fn(id);
    }
    return changed;
  }

  /** Persist locally; `changed` marks that lesson's progress as updated (for the server copy). */
  private save(changed?: string): void {
    if (changed && this.progress[changed]) {
      this.progress[changed].updatedAt = Date.now();
      for (const fn of this.changeFns) fn(changed);
    }
    if (this.storageKey) localStorage.setItem(this.storageKey, JSON.stringify(this.progress));
  }

  /** Lesson events (step entered, verified, skipped, hint...) for the cohort report. */
  onTrack(fn: (e: TrackEvent) => void): void {
    this.trackFns.push(fn);
  }

  /** A lesson's progress changed (its id). */
  onProgressChange(fn: (lessonId: string) => void): void {
    this.changeFns.push(fn);
  }

  /** Record an event on the current step; the panel calls this for Show me and coach questions. */
  track(event: TrackEvent['event'], ms?: number): void {
    if (!this.lesson) return;
    const step = this.lesson.steps[this.index];
    const e: TrackEvent = { lessonId: this.lesson.id, stepId: step?.id, step: this.index, event, ms };
    for (const fn of this.trackFns) fn(e);
  }

  progressOf(id: string): LessonProgress | undefined {
    return this.progress[id];
  }

  /**
   * Merge the server's copy (another browser, another machine): a lesson takes whichever copy changed last.
   * The lesson running right now is left alone. Returns the ids where this browser's copy is the newer one.
   */
  mergeRemote(remote: RemoteProgress[]): string[] {
    const seen = new Set<string>();
    let changed = false;
    for (const r of remote) {
      if (r?.lessonId && /-video$/.test(r.lessonId) && !this.lessonById(r.lessonId) && r.startedAt) {
        changed = this.carryVideos(r.completed || [], Date.parse(r.updatedAt || '') || Date.now()) || changed;
        continue;
      }
      if (!r || !r.lessonId || !this.lessonById(r.lessonId)) continue;
      seen.add(r.lessonId);
      if (this.lesson?.id === r.lessonId) continue;
      const local = this.progress[r.lessonId];
      const remoteAt = Date.parse(r.updatedAt || '') || 0;
      if (!r.startedAt) {
        // Reset in another browser after this one last changed the lesson: take the reset.
        if (local && (local.updatedAt || 0) < remoteAt) {
          delete this.progress[r.lessonId];
          changed = true;
        }
      } else if (!local || (local.updatedAt || 0) < remoteAt) {
        this.progress[r.lessonId] = {
          step: r.step || 0,
          done: !!r.done,
          completed: r.completed || [],
          startedAt: Date.parse(r.startedAt || '') || remoteAt,
          finishedAt: r.finishedAt ? Date.parse(r.finishedAt) : undefined,
          updatedAt: remoteAt,
        };
        changed = true;
      }
    }
    if (changed) {
      this.save();
      this.emit();
    }
    const newer: string[] = [];
    for (const [id, p] of Object.entries(this.progress)) {
      const r = remote.find((x) => x && x.lessonId === id);
      if (!seen.has(id) || (p.updatedAt || 0) > (Date.parse(r?.updatedAt || '') || 0)) newer.push(id);
    }
    return newer;
  }

  onChange(fn: (v: EngineView) => void): void {
    this.listeners.push(fn);
    fn(this.view());
  }

  view(): EngineView {
    return {
      lesson: this.lesson,
      index: this.index,
      step: this.lesson ? this.lesson.steps[this.index] || null : null,
      status: this.status,
      hintLevel: this.hintLevel,
      progress: this.progress,
    };
  }

  private emit(): void {
    const v = this.view();
    for (const fn of this.listeners) fn(v);
  }

  lessonById(id: string): Lesson | undefined {
    return this.content.lessons.find((l) => l.id === id);
  }

  /** Start or resume a lesson. */
  start(id: string, restart = false): void {
    const l = this.lessonById(id);
    if (!l) return;
    this.lesson = l;
    this.passed.clear();
    const p = this.progress[id];
    if (!p || restart || p.done) {
      this.progress[id] = { step: 0, done: false, completed: [], startedAt: Date.now(), restarted: !!p };
      if (p) this.track('restart');
    }
    this.save(id);
    this.enter(this.progress[id].step);
  }

  /** Put sections back to their start, because their work was taken back. Returns what they were, for `restore`. */
  restartSections(ids: string[]): Record<string, LessonProgress> {
    const was: Record<string, LessonProgress> = {};
    for (const id of ids) {
      if (!this.progress[id]) continue;
      was[id] = this.progress[id];
      this.progress[id] = { step: 0, done: false, completed: [], startedAt: Date.now(), restarted: true };
      this.save(id);
    }
    return was;
  }

  restoreSections(was: Record<string, LessonProgress>): void {
    for (const [id, p] of Object.entries(was)) {
      this.progress[id] = { ...p };
      this.save(id);
    }
    this.emit();
  }

  /** Forget all progress in this browser (ProgressSync.resetAll does the server's copy). */
  resetAll(): void {
    this.lesson = null;
    this.index = 0;
    clearTimeout(this.advanceTimer);
    this.progress = {};
    this.save();
    this.emit();
  }

  exit(): void {
    this.lesson = null;
    clearTimeout(this.advanceTimer);
    this.emit();
  }

  private enter(i: number): void {
    clearTimeout(this.advanceTimer);
    this.index = i;
    this.status = 'active';
    this.untested = true;
    this.hintLevel = 0;
    this.ctx.clicks.clear();
    this.ctx.watched.clear();
    this.enteredAt = Date.now();
    if (this.lesson) {
      this.progress[this.lesson.id].step = i;
      this.save(this.lesson.id);
      if (i < this.lesson.steps.length) this.track('enter');
    }
    this.emit();
    void this.tick(true);
  }

  next(): void {
    if (!this.lesson) return;
    const p = this.progress[this.lesson.id];
    const step = this.lesson.steps[this.index];
    // How the learner left the step: verified by the IDE, Next on an untested step, or Skip past a test.
    // Steps skipped by their `when` condition are not the learner's doing and are not recorded.
    if (step && this.status !== 'skipped') this.track(this.status === 'verified' ? 'verified' : step.verify?.length ? 'skip' : 'next', Date.now() - this.enteredAt);
    if (step && !p.completed.includes(step.id)) p.completed.push(step.id);
    if (this.index + 1 >= this.lesson.steps.length) {
      p.done = true;
      p.finishedAt = Date.now();
      p.step = this.lesson.steps.length;
      this.save(this.lesson.id);
      this.track('done');
      this.index = this.lesson.steps.length;
      this.status = 'verified';
      this.emit();
      return;
    }
    this.enter(this.index + 1);
  }

  back(): void {
    let to = this.index - 1;
    while (this.passed.has(to)) to--;
    if (!this.lesson || to < 0) return;
    this.track('back', Date.now() - this.enteredAt);
    this.enter(to);
  }

  hint(): void {
    this.hintLevel++;
    this.track('hint');
    this.emit();
  }

  /** A training video was watched. */
  watched(video: string): void {
    this.ctx.watched.add(video);
    void this.tick(true);
  }

  /** While blocked (wrong project open, earlier lessons missing), steps neither verify nor skip themselves. */
  setBlocked(on: boolean): void {
    if (this.blocked === on) return;
    this.blocked = on;
    if (!on) void this.tick(true);
  }

  /** Does this condition hold right now? Platform reads are fresh. */
  check(c: Condition): Promise<boolean> {
    return holds(c, this.ctx, true);
  }

  /** Go to a step of the running lesson (after the coach finished the work). */
  goTo(index: number): void {
    if (this.lesson && index >= 0 && index < this.lesson.steps.length) this.enter(index);
  }

  /** Evaluate the current step. Passes over steps whose `when` does not hold; moves on from a step the learner has just done. */
  async tick(fresh: boolean): Promise<void> {
    if (!this.lesson || this.checking || this.blocked || (this.status !== 'active' && this.status !== 'already')) return;
    const step = this.lesson.steps[this.index];
    if (!step) return;
    this.checking = true;
    try {
      const first = this.untested;
      if (first && step.when && !(await holds(step.when, this.ctx, true))) {
        if (this.lesson?.steps[this.index] !== step) return;
        this.status = 'skipped';
        this.passed.add(this.index);
        this.emit();
        this.advanceTimer = window.setTimeout(() => this.next(), 50);
        return;
      }
      const conds = step.verify || [];
      if (!conds.length && !step.already) return;
      const needsPlatform = [...conds, ...(step.already ? [step.already] : [])].some(hasResourceCheck);
      // The first look decides between "already there" and "the learner's doing", so it is never put off or cached.
      if (needsPlatform && !fresh && !first && Date.now() - this.lastPlatformCheck < 2500) return;
      if (needsPlatform) this.lastPlatformCheck = Date.now();
      let all = conds.length > 0;
      for (const c of conds) {
        if (!(await holds(c, this.ctx, fresh || first))) {
          all = false;
          break;
        }
      }
      const there = all || (!!step.already && (first || this.status === 'already') && (await holds(step.already, this.ctx, fresh || first)));
      if (this.lesson?.steps[this.index] !== step) return;
      this.untested = false;
      if (first && there) {
        this.status = 'already';
        this.emit();
      } else if (this.status === 'already') {
        // The learner closed the menu, deleted the resource...: the step is theirs to do after all.
        if (!there) {
          this.status = 'active';
          this.emit();
        }
      } else if (all && this.status === 'active') {
        this.status = 'verified';
        this.emit();
        this.advanceTimer = window.setTimeout(() => this.next(), ADVANCE_MS);
      }
    } catch {
      // Platform errors (offline, signed out) leave the step active; the shell shows the session state.
    } finally {
      this.checking = false;
    }
  }
}
