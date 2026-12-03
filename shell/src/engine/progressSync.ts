/**
 * Keeps lesson progress on the server as well as in this browser: lesson events go to Progress.record in small
 * batches (for the cohort report), changed lessons are sent along, and Progress.mine is merged in when a learner
 * is bound, so they resume where they left off on any browser. Best effort: lessons never wait for the network.
 */
import { COACH_NS } from '../config';
import type { Platform } from '../bridge/platform';
import type { LessonEngine, RemoteProgress, TrackEvent } from './lesson';

const FLUSH_MS = 5000;
const MAX_QUEUE = 300;
const BATCH = 50;

export class ProgressSync {
  private queue: TrackEvent[] = [];
  private dirty = new Set<string>();
  private name = '';
  private bound = '';
  private flushing = false;
  private disabled = false; // the kit in this namespace predates the Progress service

  constructor(private platform: Platform, private engine: LessonEngine) {
    engine.onTrack((e) => {
      if (this.queue.length < MAX_QUEUE) this.queue.push(e);
    });
    engine.onProgressChange((id) => this.dirty.add(id));
    setInterval(() => void this.flush(), FLUSH_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void this.flush();
    });
  }

  /** Called once the IDE is signed in to the coach's namespace: merge the server's copy, then push what is newer here. */
  async bind(ns: string, user: string): Promise<void> {
    const key = `${ns}|${user}`;
    if (key === this.bound || ns !== COACH_NS) return;
    this.bound = key;
    this.name = user;
    try {
      const remote = (await this.platform.execute('com.vantiq.academy.Progress.mine', {}, COACH_NS)) as RemoteProgress[];
      for (const id of this.engine.mergeRemote(Array.isArray(remote) ? remote : [])) this.dirty.add(id);
    } catch (e) {
      this.noteFailure(e);
    }
    void this.flush();
  }

  private noteFailure(e: unknown): void {
    // An older kit without Progress.* answers "not found": stop trying instead of failing every few seconds.
    if (/not.?found|does not exist|no procedure/i.test((e as Error)?.message || '')) this.disabled = true;
  }

  /**
   * "Reset all labs": the server's copy first, then this browser's, with no batch in between that could bring old
   * progress back. Throws, with nothing reset, when the server cannot do it.
   */
  async resetAll(): Promise<void> {
    while (this.flushing) await new Promise((r) => setTimeout(r, 50));
    this.flushing = true;
    try {
      const ids = Object.keys(this.engine.view().progress);
      if (!this.disabled) await this.platform.execute('com.vantiq.academy.Progress.reset', { lessonIds: ids }, COACH_NS);
      this.engine.resetAll();
      this.dirty.clear();
    } finally {
      this.flushing = false;
    }
  }

  async flush(): Promise<void> {
    if (this.flushing || this.disabled || !this.bound || (!this.queue.length && !this.dirty.size)) return;
    this.flushing = true;
    const events = this.queue.slice(0, BATCH);
    const ids = [...this.dirty].slice(0, 20);
    const lessons = ids
      .map((id) => ({ id, p: this.engine.progressOf(id), total: this.engine.lessonById(id)?.steps.length }))
      .filter((x) => x.p)
      .map(({ id, p, total }) => ({ lessonId: id, step: p!.step, of: total, done: p!.done, completed: p!.completed, restarted: !!p!.restarted }));
    try {
      await this.platform.execute('com.vantiq.academy.Progress.record', { name: this.name, events, lessons }, COACH_NS);
      this.queue.splice(0, events.length);
      for (const id of ids) {
        this.dirty.delete(id);
        const p = this.engine.progressOf(id);
        if (p) p.restarted = false;
      }
    } catch (e) {
      this.noteFailure(e);
    } finally {
      this.flushing = false;
    }
  }
}
