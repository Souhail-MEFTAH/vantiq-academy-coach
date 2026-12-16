/**
 * Coach client: one stateless call to Coach.turn per learner message. The browser keeps the
 * transcript and replays it as plain text (said / did / observed). Co-pilot proposals live on the
 * coach turn that made them, so the cards survive a reload of the page.
 */
import { COACH_NS, COACH_PROC, STORAGE_PREFIX } from '../config';
import { PlatformError, type Platform } from '../bridge/platform';
import type { UiAction } from '../types';
import type { AuditEntry, Proposal } from '../copilot/apply';
import { hideKeys } from './keys';
import { lang, tr } from '../i18n';

export interface CoachReply {
  say: string | null;
  cite: string[];
  coverage: string;
  actions: UiAction[];
  awaitResult: boolean;
  latencyMs?: number;
  droppedActions?: (UiAction & { droppedBecause?: string })[];
  mode?: string;
  disabled?: boolean;
  limited?: boolean;
}

export interface CoachProgress {
  active: boolean;
  steps: { ms: number; text: string }[];
  /** The reply as far as the model has written it (streamed turns; an older kit leaves it out). */
  answer?: string;
}

export interface AcademyConfig {
  llmEnabled: boolean;
  copilotEnabled: boolean;
  dailyTurnLimit: number;
  /** What the AI coach still lacks here (a coach imported as a contribution starts without the Anthropic key); null = unknown. Older kits leave it out. */
  setup?: { anthropicKey: boolean | null; kbToken: boolean | null; kbActive: boolean | null };
}

export interface Turn {
  role: 'learner' | 'coach' | 'observed';
  text: string;
  cite?: string[];
  proposals?: Proposal[];
  /** A model's answer the learner may rate (thumbs up or down): what it answered, and the rating once given. */
  rate?: { turnId: string; q: string; lessonId?: string; mode: string; given?: 'up' | 'down' };
  at: number;
}

export interface Feedback {
  turnId: string;
  rating: 'up' | 'down';
  comment?: string;
  question: string;
  answer: string;
  cite?: string[];
  lessonId?: string;
  mode: string;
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

  /** Switch to this namespace's and user's conversation. Returns true when it changed (the panel redraws). */
  bind(ns: string, user: string): boolean {
    const key = `${STORAGE_PREFIX}.chat.${ns}.${user}`;
    if (key === this.key) return false;
    this.key = key;
    try {
      this.history = JSON.parse(sessionStorage.getItem(this.key) || '[]');
    } catch {
      this.history = [];
    }
    // A proposal that was mid-apply when the page went away is shown as failed, never re-run.
    for (const t of this.history) for (const p of t.proposals || []) if (p.status === 'applying') Object.assign(p, { status: 'failed', message: tr('The page was reloaded while this was being applied. Check the resource in the IDE.') });
    return true;
  }

  save(): void {
    if (this.key) sessionStorage.setItem(this.key, JSON.stringify(this.history.slice(-40)));
  }

  add(t: Omit<Turn, 'at'>): Turn {
    const turn = { ...t, at: Date.now() };
    this.history.push(turn);
    this.save();
    return turn;
  }

  clear(): void {
    this.history = [];
    this.save();
  }

  /**
   * `turnId` lets the panel follow the turn with progress(); the server keeps the lines until the learner's next turn.
   * With it, the reply is streamed: progress() returns the text written so far while the turn runs.
   */
  async turn(message: string, snapshot: Record<string, unknown>, lesson: unknown, mode: string, scope: string[], turnId?: string): Promise<CoachReply> {
    const history = this.history.slice(-12).map((h) => ({ role: h.role, text: h.text }));
    const request = { message, history, snapshot, lesson, mode, scope, lang: lang(), sessionId: this.sessionId, turnId, stream: !!turnId };
    return (await this.platform.execute(COACH_PROC, { request: JSON.parse(hideKeys(JSON.stringify(request))) }, COACH_NS || undefined)) as CoachReply;
  }

  private noProgress = false;

  /** What the coach has done so far in a turn ("Searching the docs…"). Null when unknown or the kit predates it. */
  async progress(turnId: string): Promise<CoachProgress | null> {
    if (this.noProgress) return null;
    try {
      return (await this.platform.execute('com.vantiq.academy.Coach.progress', { turnId }, COACH_NS || undefined)) as CoachProgress;
    } catch (e) {
      // An older kit has no Coach.progress: stop asking. Anything else (a slow server) just skips this poll.
      if (e instanceof PlatformError && (e.status === 404 || e.status === 400 || e.status === 403)) this.noProgress = true;
      return null;
    }
  }

  /** A learner's rating of an answer (Coach.feedback). Keys and tokens are blanked first, as in a question. */
  async feedback(f: Feedback): Promise<boolean> {
    return (await this.platform.execute('com.vantiq.academy.Coach.feedback', { feedback: JSON.parse(hideKeys(JSON.stringify(f))) }, COACH_NS || undefined)) === true;
  }

  async config(): Promise<AcademyConfig> {
    return (await this.platform.execute('com.vantiq.academy.Coach.config', {}, COACH_NS || undefined)) as AcademyConfig;
  }

  /** Audit log entry for a co-pilot action. Best effort: a logging failure never blocks the learner. */
  recordAction(e: AuditEntry): void {
    this.platform.execute('com.vantiq.academy.Coach.recordAction', { action: { ...e, sessionId: this.sessionId } }, COACH_NS || undefined).catch(() => undefined);
  }
}
