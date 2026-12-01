/**
 * Coach client: one stateless call to Coach.turn per learner message. The browser keeps the
 * transcript and replays it as plain text (said / did / observed).
 */
import { ACADEMY_NS, COACH_PROC, STORAGE_PREFIX } from '../config';
import type { Platform } from '../bridge/platform';
import type { UiAction } from '../types';

export interface CoachReply {
  say: string | null;
  cite: string[];
  coverage: string;
  actions: UiAction[];
  awaitResult: boolean;
  latencyMs?: number;
  droppedActions?: UiAction[];
}

export interface Turn {
  role: 'learner' | 'coach' | 'observed';
  text: string;
  cite?: string[];
  at: number;
}

export class CoachClient {
  history: Turn[] = [];
  readonly sessionId: string;
  private key = '';

  constructor(private platform: Platform) {
    const k = `${STORAGE_PREFIX}.session`;
    this.sessionId = sessionStorage.getItem(k) || crypto.randomUUID();
    sessionStorage.setItem(k, this.sessionId);
  }

  bind(ns: string, user: string): void {
    this.key = `${STORAGE_PREFIX}.chat.${ns}.${user}`;
    try {
      this.history = JSON.parse(sessionStorage.getItem(this.key) || '[]');
    } catch {
      this.history = [];
    }
  }

  private save(): void {
    if (this.key) sessionStorage.setItem(this.key, JSON.stringify(this.history.slice(-40)));
  }

  add(t: Omit<Turn, 'at'>): void {
    this.history.push({ ...t, at: Date.now() });
    this.save();
  }

  clear(): void {
    this.history = [];
    this.save();
  }

  async turn(message: string, snapshot: Record<string, unknown>, lesson: unknown, mode: string): Promise<CoachReply> {
    const history = this.history.slice(-12).map((h) => ({ role: h.role, text: h.text }));
    const request = { message, history, snapshot, lesson, mode, sessionId: this.sessionId };
    return (await this.platform.execute(COACH_PROC, { request }, ACADEMY_NS || undefined)) as CoachReply;
  }
}
