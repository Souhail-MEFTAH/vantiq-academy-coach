/**
 * Lesson engine: runs a lesson's steps against the live IDE with no model calls.
 * A step is done when all its verify conditions hold (checked every tick and right after IDE events),
 * or when the learner presses Next on a step with no conditions. Progress persists per namespace and user.
 */
import type { Content, Lesson, Step } from '../types';
import { STORAGE_PREFIX } from '../config';
import { holds, hasResourceCheck, invalidateResources, type EvalContext } from './verify';

export interface LessonProgress {
  step: number;
  done: boolean;
  completed: string[]; // step ids
  startedAt: number;
  finishedAt?: number;
}

export type StepStatus = 'active' | 'verified' | 'skipped';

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
    this.emit();
  }

  private save(): void {
    if (this.storageKey) localStorage.setItem(this.storageKey, JSON.stringify(this.progress));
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
    const p = this.progress[id];
    if (!p || restart || p.done) {
      this.progress[id] = { step: 0, done: false, completed: [], startedAt: Date.now() };
    }
    this.save();
    this.enter(this.progress[id].step);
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
    this.hintLevel = 0;
    this.ctx.clicks.clear();
    if (this.lesson) {
      this.progress[this.lesson.id].step = i;
      this.save();
    }
    this.emit();
    void this.tick(true);
  }

  next(): void {
    if (!this.lesson) return;
    const p = this.progress[this.lesson.id];
    const step = this.lesson.steps[this.index];
    if (step && !p.completed.includes(step.id)) p.completed.push(step.id);
    if (this.index + 1 >= this.lesson.steps.length) {
      p.done = true;
      p.finishedAt = Date.now();
      p.step = this.lesson.steps.length;
      this.save();
      this.index = this.lesson.steps.length;
      this.status = 'verified';
      this.emit();
      return;
    }
    this.enter(this.index + 1);
  }

  back(): void {
    if (this.lesson && this.index > 0) this.enter(this.index - 1);
  }

  hint(): void {
    this.hintLevel++;
    this.emit();
  }

  /** Evaluate the current step. Skips steps whose `when` does not hold; auto-advances verified steps. */
  async tick(fresh: boolean): Promise<void> {
    if (!this.lesson || this.checking || this.status !== 'active') return;
    const step = this.lesson.steps[this.index];
    if (!step) return;
    this.checking = true;
    try {
      if (step.when && !(await holds(step.when, this.ctx, false))) {
        this.status = 'skipped';
        this.emit();
        this.advanceTimer = window.setTimeout(() => this.next(), 50);
        return;
      }
      const conds = step.verify || [];
      if (!conds.length) return;
      const needsPlatform = conds.some(hasResourceCheck);
      if (needsPlatform && !fresh && Date.now() - this.lastPlatformCheck < 2500) return;
      if (needsPlatform) this.lastPlatformCheck = Date.now();
      let all = true;
      for (const c of conds) {
        if (!(await holds(c, this.ctx, fresh))) {
          all = false;
          break;
        }
      }
      if (all && this.status === 'active' && this.lesson.steps[this.index] === step) {
        this.status = 'verified';
        this.emit();
        this.advanceTimer = window.setTimeout(() => this.next(), 1100);
      }
    } catch {
      // Platform errors (offline, signed out) leave the step active; the shell shows the session state.
    } finally {
      this.checking = false;
    }
  }
}
