/**
 * The coach panel: lesson list, the current step, "Show me", hints, and chat with the coach.
 * Pure DOM; every piece of untrusted text is either escaped or passed through renderMarkdown.
 */
import type { Content, Lesson, Step, UiAction } from '../types';
import type { LessonEngine, EngineView } from '../engine/lesson';
import { expand } from '../engine/verify';
import type { Locator } from '../bridge/locator';
import type { Overlay } from '../bridge/overlay';
import type { Actuator } from '../bridge/actuator';
import type { Sensor } from '../bridge/sensor';
import type { Platform } from '../bridge/platform';
import type { AcademyConfig, CoachClient, Turn } from '../coach/client';
import { renderMarkdown } from './markdown';
import { ACADEMY_NS, AUTHOR_MODE, STORAGE_PREFIX } from '../config';
import type { Recorder } from '../author/recorder';
import { screen, type CoachMode } from '../copilot/policy';
import type { Copilot, Proposal } from '../copilot/apply';
import { diffStats, hunks, lineDiff } from '../copilot/diff';

export type Mode = CoachMode;
const CONSENT_KEY = `${STORAGE_PREFIX}.copilotConsent`;

export interface Gate {
  kind: 'loading' | 'login' | 'unreachable' | 'namespace' | 'notDeveloper';
  ns?: string;
}

type Child = Node | string | null | undefined | false;

function h(tag: string, attrs: Record<string, any> = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // only ever renderMarkdown output
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Starter questions while the chat is empty. */
const STARTERS = ['What is a schema type?', 'Where do I create a service?', 'What should I learn next?'];

export interface PanelDeps {
  content: Content;
  engine: LessonEngine;
  locator: Locator;
  overlay: Overlay;
  actuator: Actuator;
  sensor: Sensor;
  platform: Platform;
  coach: CoachClient;
  copilot: Copilot;
  recorder?: Recorder; // only with ?author=1
  vars: Record<string, string>;
  reloadIde: () => void;
}

export class Panel {
  mode: Mode = (localStorage.getItem(`${STORAGE_PREFIX}.mode`) as Mode) || 'guide';
  config: AcademyConfig | null = null;
  private consenting = false;
  private copilotSeg: HTMLElement | null = null;
  private gate: Gate | null = { kind: 'loading' };
  private gateEl: HTMLElement;
  private mainEl: HTMLElement;
  private chatLog: HTMLElement;
  private chatInput: HTMLTextAreaElement;
  private chatSend: HTMLButtonElement;
  private chatNote: HTMLElement;
  private suggestEl: HTMLElement;
  private lastSuggest: string | null = null;
  private compileChecks = new Map<string, { errors: number; at: number }>();
  private compileChecking = '';
  private statusEl: HTMLElement;
  private busy = false;
  private lastSpotStep = '';
  private confirming: null | (() => void) = null;

  constructor(private root: HTMLElement, private d: PanelDeps) {
    // Co-pilot needs the learner's consent and the administrator's switch (checked again in setConfig).
    if (this.mode === 'copilot' && !localStorage.getItem(CONSENT_KEY)) this.mode = 'demonstrate';
    this.gateEl = h('section', { class: 'ac-gate' });
    this.mainEl = h('section', { class: 'ac-main' });
    this.chatLog = h('div', { class: 'ac-chat-log', 'aria-live': 'polite' });
    this.chatInput = h('textarea', { class: 'ac-chat-input', rows: '2', placeholder: 'Ask the coach about Vantiq or this step…' }) as HTMLTextAreaElement;
    this.chatSend = h('button', { class: 'ac-btn ac-primary', onclick: () => void this.send() }, 'Ask') as HTMLButtonElement;
    this.chatNote = h('div', { class: 'ac-chat-note' });
    this.suggestEl = h('div', { class: 'ac-suggest', 'aria-label': 'Suggested questions' });
    this.statusEl = h('footer', { class: 'ac-status' });
    // Copy buttons on code blocks (rendered as HTML by renderMarkdown, so they cannot carry their own handlers).
    root.addEventListener('click', (e) => {
      const b = (e.target as Element | null)?.closest('.ac-copy') as HTMLElement | null;
      const el = b?.parentElement?.querySelector('code');
      if (!b || !el) return;
      void navigator.clipboard.writeText(el.textContent || '').then(
        () => {
          b.textContent = 'Copied';
          setTimeout(() => (b.textContent = 'Copy'), 1500);
        },
        () => {
          // No clipboard access (browser policy): select the code so Ctrl+C copies it.
          const range = document.createRange();
          range.selectNodeContents(el);
          document.getSelection()?.removeAllRanges();
          document.getSelection()?.addRange(range);
          this.d.overlay.toast('Code selected: press Ctrl+C to copy it.');
        },
      );
    });
    this.chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void this.send();
      }
    });
    root.append(
      this.header(),
      this.gateEl,
      this.mainEl,
      h('section', { class: 'ac-chat' }, h('div', { class: 'ac-chat-head' }, 'Ask the coach', h('button', { class: 'ac-link', onclick: () => this.clearChat() }, 'Clear')), this.chatLog, this.suggestEl, this.chatNote, h('div', { class: 'ac-chat-row' }, this.chatInput, this.chatSend)),
      this.statusEl,
    );
    d.engine.onChange((v) => {
      this.renderMain(v);
      this.renderSuggestions();
    });
    // The active pane is not part of the sensor's state, so look again now and then (cheap: redrawn only on change).
    setInterval(() => this.renderSuggestions(), 1500);
    d.recorder?.onChange(() => {
      if (!this.d.engine.view().lesson) this.renderMain(this.d.engine.view());
    });
    d.sensor.onState(() => {
      this.renderStatus();
      this.renderChatAvailability();
    });
    this.renderChat();
  }

  private header(): HTMLElement {
    const seg = (m: Mode, label: string, title: string) =>
      h('button', { class: `ac-seg${this.mode === m ? ' on' : ''}`, 'data-mode': m, title, onclick: () => this.setMode(m) }, label);
    this.copilotSeg = seg('copilot', 'Co-pilot', 'The coach may also propose changes to your resources; you approve each one');
    this.copilotSeg.hidden = true;
    return h(
      'header',
      { class: 'ac-head' },
      h('div', { class: 'ac-brand' }, h('span', { class: 'ac-logo' }, 'V'), h('div', {}, h('div', { class: 'ac-title' }, 'Vantiq Academy'), h('div', { class: 'ac-sub' }, 'Your coach inside the IDE'))),
      h(
        'div',
        { class: 'ac-modes', role: 'group', 'aria-label': 'Coach mode' },
        seg('guide', 'Guide', 'The coach points; you do every click'),
        seg('demonstrate', 'Show me', 'The coach may click and type in the IDE to demonstrate a step'),
        this.copilotSeg,
      ),
      h('button', { class: 'ac-icon', title: 'Collapse the coach', onclick: () => document.body.classList.toggle('ac-collapsed') }, '⇥'),
    );
  }

  private copilotAvailable(): boolean {
    return !!this.config && this.config.llmEnabled && this.config.copilotEnabled;
  }

  private setMode(m: Mode): void {
    if (m === 'copilot' && !this.copilotAvailable()) return;
    if (m === 'copilot' && !localStorage.getItem(CONSENT_KEY)) {
      this.consenting = true;
      this.renderMain(this.d.engine.view());
      return;
    }
    this.consenting = false;
    this.mode = m;
    localStorage.setItem(`${STORAGE_PREFIX}.mode`, m);
    this.root.querySelectorAll('.ac-seg').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.mode === m));
    this.renderMain(this.d.engine.view());
  }

  /** Academy settings from the server: hide Co-pilot when it is off, disable chat when the AI coach is off. */
  setConfig(cfg: AcademyConfig): void {
    this.config = cfg;
    if (this.copilotSeg) this.copilotSeg.hidden = !this.copilotAvailable();
    if (this.mode === 'copilot' && !this.copilotAvailable()) this.setMode('demonstrate');
    this.renderChatAvailability();
  }

  private consentCard(): HTMLElement {
    return h(
      'div',
      { class: 'ac-card ac-consent' },
      h('h3', {}, 'Turn on Co-pilot?'),
      h(
        'div',
        {
          html: renderMarkdown(
            [
              'In Co-pilot mode the coach can also **propose changes to your own resources**, for example fixing a procedure that does not compile.',
              '',
              '- You see every change as a diff, and nothing is written until you click **Apply**. You can undo an applied change.',
              `- The coach can only change resources named \`${this.d.vars.learnerPkg}.*\` and those of the lesson you are in, never the Academy itself, secrets or users.`,
              '- Every change you apply or reject is logged in this namespace.',
              '- To answer you, your question, what the IDE shows and the resources the coach looks at are sent to Anthropic’s Claude model.',
            ].join('\n'),
          ),
        },
      ),
      h(
        'div',
        { class: 'ac-row' },
        h('button', { class: 'ac-btn ac-primary', onclick: () => {
          localStorage.setItem(CONSENT_KEY, new Date().toISOString());
          this.setMode('copilot');
        } }, 'Turn on Co-pilot'),
        h('button', { class: 'ac-btn', onclick: () => {
          this.consenting = false;
          this.renderMain(this.d.engine.view());
        } }, 'Not now'),
      ),
    );
  }

  /** Resource names the co-pilot may change right now: the learner's package plus the active lesson's. */
  scope(): string[] {
    const l = this.d.engine.view().lesson;
    return [`${this.d.vars.learnerPkg}.*`, ...(l?.writes || []).map((w) => expand(w, this.d.vars))];
  }

  setGate(g: Gate | null): void {
    this.gate = g;
    this.gateEl.replaceChildren();
    this.gateEl.classList.toggle('on', !!g);
    this.root.classList.toggle('ac-gated', !!g);
    if (g) {
      this.gateEl.append(this.gateCard(g));
      if (g.kind === 'namespace') this.d.overlay.spotlight('nav.namespace', `Switch to ${ACADEMY_NS}`);
    } else if (this.lastSpotStep === '') this.d.overlay.clear();
    this.renderMain(this.d.engine.view());
    this.renderChat(); // proposal buttons are disabled while a gate is up
    this.renderChatAvailability();
  }

  /** Redraw the conversation (the coach client switched to another namespace's or user's history). */
  refreshChat(): void {
    this.renderChat();
  }

  private gateCard(g: Gate): HTMLElement {
    switch (g.kind) {
      case 'loading':
        return h('div', { class: 'ac-card' }, h('div', { class: 'ac-spinner' }), h('p', {}, 'Loading the Vantiq IDE…'));
      case 'login':
        return h(
          'div',
          { class: 'ac-card' },
          h('h3', {}, 'Sign in to Vantiq'),
          h('p', {}, 'Sign in with the form on the left. If you use Google, Microsoft, GitHub or Apple and the button does nothing inside this page, sign in in a separate tab instead; this page picks it up automatically.'),
          h('div', { class: 'ac-row' }, h('a', { class: 'ac-btn', href: '/ui/ide/index.html', target: '_blank', rel: 'noopener' }, 'Open the IDE in a new tab'), h('button', { class: 'ac-btn', onclick: () => this.d.reloadIde() }, 'I signed in')),
        );
      case 'unreachable':
        return h(
          'div',
          { class: 'ac-card' },
          h('h3', {}, 'The IDE left this page'),
          h('p', {}, 'The frame moved to another site, usually an external sign-in page that cannot run inside this page.'),
          h('div', { class: 'ac-row' }, h('a', { class: 'ac-btn', href: '/ui/ide/index.html', target: '_blank', rel: 'noopener' }, 'Sign in in a new tab'), h('button', { class: 'ac-btn ac-primary', onclick: () => this.d.reloadIde() }, 'Reload the IDE')),
        );
      case 'namespace':
        return h(
          'div',
          { class: 'ac-card' },
          h('h3', {}, 'Switch namespace'),
          h('p', { html: renderMarkdown(`The Academy is installed in **${ACADEMY_NS}**, and your IDE is in **${g.ns || 'another namespace'}**. Click the namespace name in the top-right corner of the IDE (highlighted) and switch to **${ACADEMY_NS}**.`) }),
          h('div', { class: 'ac-row' }, h('button', { class: 'ac-btn ac-primary', onclick: () => void this.switchNamespace() }, 'Switch for me')),
        );
      case 'notDeveloper':
        return h('div', { class: 'ac-card' }, h('h3', {}, 'Developer access needed'), h('p', {}, `You can read this namespace but not create resources in it. Ask an administrator of ${ACADEMY_NS} to give you Developer access.`));
    }
  }

  /** Open the IDE's Change Namespace dialog and pick the Academy namespace, the way the learner would. */
  private async switchNamespace(): Promise<void> {
    const run = (a: UiAction) => this.d.actuator.run(a);
    let r = await run({ type: 'click', target: 'nav.namespace' });
    if (r.ok) r = await run({ type: 'fill', target: 'dialog.namespace.filter', value: ACADEMY_NS });
    if (r.ok) {
      await sleep(500);
      r = await run({ type: 'click', target: `dialog.namespace.pick:${ACADEMY_NS}` });
    }
    if (!r.ok) this.d.overlay.toast(`I couldn't switch for you (${r.error}). Pick ${ACADEMY_NS} in the Change Namespace dialog.`);
  }

  // ----- lessons -----

  private renderMain(v: EngineView): void {
    this.mainEl.replaceChildren(v.lesson ? this.lessonView(v) : this.homeView(v));
    if (this.consenting) this.mainEl.prepend(this.consentCard());
    if (!v.lesson) {
      if (this.lastSpotStep && !this.gate) this.d.overlay.clear();
      this.lastSpotStep = '';
      return;
    }
    const step = v.step;
    const key = `${v.lesson.id}/${v.index}`;
    if (step && key !== this.lastSpotStep && !this.gate) {
      this.lastSpotStep = key;
      if (step.anchor) this.d.overlay.spotlight(step.anchor, step.title);
      else this.d.overlay.clear();
    }
  }

  private lessonStatus(l: Lesson, v: EngineView): string {
    const p = v.progress[l.id];
    if (!p) return 'Not started';
    if (p.done) return 'Done ✓';
    return `Step ${Math.min(p.step + 1, l.steps.length)} of ${l.steps.length}`;
  }

  /** Author tools (?author=1): record a task in the IDE and get anchors plus a lesson skeleton as YAML. */
  private recorderCard(): HTMLElement | null {
    const r = this.d.recorder;
    if (!AUTHOR_MODE || !r) return null;
    const card = h('div', { class: 'ac-card ac-author' }, h('h3', {}, 'Lesson recorder'));
    if (r.recording) {
      card.append(
        h('p', {}, `Recording: ${r.actions.length} action${r.actions.length === 1 ? '' : 's'}. Do the task in the IDE, then stop.`),
        h('ol', { class: 'ac-rec-list' }, ...r.actions.slice(-6).map((a) => h('li', {}, `${a.kind === 'fill' ? `Fill ${a.anchor} = ${a.value}` : `Click ${a.anchor}`}${a.outcome.length ? ` → ${a.outcome.map((o) => Object.entries(o)[0].join(' ')).join(', ')}` : ''}`))),
        h('div', { class: 'ac-row' }, h('button', { class: 'ac-btn ac-primary', onclick: () => r.stop() }, 'Stop')),
      );
    } else if (r.actions.length) {
      const yaml = r.yaml();
      const area = h('textarea', { class: 'ac-yaml', readonly: 'readonly', rows: '14' }) as HTMLTextAreaElement;
      area.value = yaml;
      const unverified = r.newAnchors.filter((n) => !n.verified || n.note).length;
      card.append(
        h('p', {}, `${r.actions.length} actions → ${r.steps().length} steps, ${r.newAnchors.length} new anchor${r.newAnchors.length === 1 ? '' : 's'}${unverified ? ` (${unverified} to check)` : ''}.`),
        area,
        h(
          'div',
          { class: 'ac-row' },
          h('button', { class: 'ac-btn ac-primary', onclick: () => void navigator.clipboard.writeText(yaml).then(() => this.d.overlay.toast('Copied the YAML')) }, 'Copy YAML'),
          h('button', { class: 'ac-btn', onclick: () => r.start() }, 'Record again'),
        ),
      );
    } else {
      card.append(
        h('p', {}, 'Click Record, do a task in the IDE the way a learner should, then Stop. Each click and field becomes a step with its check and Show me action. New controls get a proposed anchor.'),
        h('div', { class: 'ac-row' }, h('button', { class: 'ac-btn ac-primary', disabled: !!this.gate, onclick: () => r.start() }, 'Record')),
      );
    }
    return card;
  }

  private homeView(v: EngineView): HTMLElement {
    const c = this.d.content;
    const wrap = h('div', { class: 'ac-home' });
    const rec = this.recorderCard();
    if (rec) wrap.append(rec);
    const anyProgress = Object.keys(v.progress).length > 0;
    wrap.append(
      h(
        'div',
        { class: 'ac-intro', html: renderMarkdown(anyProgress ? 'Welcome back. Pick up where you left off, or ask the coach anything below.' : 'Learn Vantiq by doing real work in this IDE. Each lesson points at the exact control to use and checks your work as you go. Ask the coach any question at the bottom of this panel.') },
      ),
    );
    for (const t of c.tracks) {
      wrap.append(h('h3', { class: 'ac-track' }, t.title));
      for (const id of t.lessons) {
        const l = c.lessons.find((x) => x.id === id);
        if (!l) continue;
        const p = v.progress[l.id];
        const label = !p ? 'Start' : p.done ? 'Review' : 'Resume';
        wrap.append(
          h(
            'div',
            { class: `ac-lesson${p?.done ? ' done' : ''}` },
            h('div', { class: 'ac-lesson-top' }, h('strong', {}, l.title), h('span', { class: 'ac-meta' }, `${l.minutes ? `${l.minutes} min · ` : ''}${this.lessonStatus(l, v)}`)),
            h('p', {}, l.summary),
            h('button', { class: 'ac-btn ac-primary', disabled: !!this.gate, onclick: () => this.d.engine.start(l.id, !!p?.done) }, label),
          ),
        );
      }
    }
    return wrap;
  }

  private text(s: string): string {
    const withLabels = s.replace(/\{\{label:([\w.-]+)\}\}/g, (_, a) => this.d.locator.label(a));
    return expand(withLabels, this.d.vars).replace(/\{\{ns\}\}/g, this.d.vars.ns || '').replace(/\{\{user\}\}/g, this.d.vars.user || '');
  }

  private lessonView(v: EngineView): HTMLElement {
    const l = v.lesson!;
    const total = l.steps.length;
    const wrap = h('div', { class: 'ac-lesson-view' });
    // Width via CSSOM: the page CSP forbids inline style attributes.
    const bar = h('div', { class: 'ac-bar' });
    bar.style.width = `${Math.round((Math.min(v.index, total) / total) * 100)}%`;
    wrap.append(
      h('div', { class: 'ac-crumbs' }, h('button', { class: 'ac-link', onclick: () => this.d.engine.exit() }, '← All lessons'), h('span', { class: 'ac-meta' }, l.title)),
      h('div', { class: 'ac-progress' }, bar),
    );
    if (v.index >= total) {
      const t = this.d.content.tracks.find((x) => x.lessons.includes(l.id));
      const nextId = t ? t.lessons[t.lessons.indexOf(l.id) + 1] : undefined;
      wrap.append(
        h(
          'div',
          { class: 'ac-card ac-done' },
          h('h3', {}, 'Lesson complete ✓'),
          h('p', {}, `Nice work: you finished “${l.title}”.`),
          h(
            'div',
            { class: 'ac-row' },
            nextId ? h('button', { class: 'ac-btn ac-primary', onclick: () => this.d.engine.start(nextId) }, 'Next lesson') : null,
            h('button', { class: 'ac-btn', onclick: () => this.d.engine.exit() }, 'All lessons'),
          ),
        ),
      );
      return wrap;
    }
    if (l.requires?.developer && this.d.sensor.state.frame === 'ready' && !this.d.sensor.state.developer) {
      wrap.append(this.gateCard({ kind: 'notDeveloper' }));
    }
    const step = v.step as Step;
    const verified = v.status === 'verified';
    const hasVerify = !!(step.verify && step.verify.length);
    const card = h(
      'div',
      { class: `ac-card ac-step${verified ? ' ok' : ''}` },
      h('div', { class: 'ac-step-head' }, h('span', { class: 'ac-meta' }, `Step ${v.index + 1} of ${total}`), verified ? h('span', { class: 'ac-pill ok' }, '✓ Done') : hasVerify ? h('span', { class: 'ac-pill' }, 'Waiting for you') : null),
      step.title ? h('h3', {}, step.title) : null,
      h('div', { class: 'ac-step-text', html: renderMarkdown(this.text(step.text)) }),
    );
    if (v.hintLevel > 0 && step.hints?.length) {
      const hints = step.hints.slice(0, v.hintLevel);
      card.append(h('div', { class: 'ac-hints' }, ...hints.map((x) => h('div', { class: 'ac-hint', html: renderMarkdown(`💡 ${this.text(x)}`) }))));
    }
    if (step.kb?.length) {
      card.append(h('div', { class: 'ac-sources' }, 'From the docs: ', ...step.kb.map((k) => h('span', { class: 'ac-chip', title: k.uri }, k.note || k.uri.split('/').pop() || k.uri))));
    }
    const canShow = step.assist !== 'none' && !!(step.demo?.length || step.anchor);
    card.append(
      h(
        'div',
        { class: 'ac-row' },
        canShow ? h('button', { class: 'ac-btn', disabled: !!this.gate || this.busy, onclick: () => void this.showMe(step) }, this.mode !== 'guide' ? 'Show me (do it)' : 'Show me where') : null,
        step.hints?.length && v.hintLevel < step.hints.length ? h('button', { class: 'ac-btn', onclick: () => this.d.engine.hint() }, 'Hint') : null,
        h('span', { class: 'ac-grow' }),
        v.index > 0 ? h('button', { class: 'ac-btn ac-ghost', onclick: () => this.d.engine.back() }, 'Back') : null,
        h('button', { class: `ac-btn ${hasVerify && !verified ? 'ac-ghost' : 'ac-primary'}`, onclick: () => this.d.engine.next() }, hasVerify && !verified ? 'Skip' : v.index + 1 >= total ? 'Finish' : 'Next'),
      ),
    );
    wrap.append(card);
    if (l.reset?.length) {
      wrap.append(
        h(
          'div',
          { class: 'ac-foot' },
          this.confirming
            ? h('span', { class: 'ac-confirm' }, 'Delete what this lesson created and start over? ', h('button', { class: 'ac-link danger', onclick: () => void this.resetLesson(l) }, 'Yes, reset'), ' ', h('button', { class: 'ac-link', onclick: () => this.cancelConfirm() }, 'Cancel'))
            : h('button', { class: 'ac-link', onclick: () => this.askReset() }, 'Reset lesson'),
        ),
      );
    }
    return wrap;
  }

  private askReset(): void {
    this.confirming = () => undefined;
    this.renderMain(this.d.engine.view());
  }

  private cancelConfirm(): void {
    this.confirming = null;
    this.renderMain(this.d.engine.view());
  }

  private async resetLesson(l: Lesson): Promise<void> {
    this.confirming = null;
    const removed: string[] = [];
    for (const r of l.reset || []) {
      const id = expand(r.id, this.d.vars);
      try {
        if (await this.d.platform.get(r.kind, id)) {
          await this.d.platform.remove(r.kind, id, this.d.vars.ns);
          removed.push(id);
        }
      } catch (e) {
        this.d.overlay.toast(`Could not delete ${id}: ${(e as Error).message}`);
      }
    }
    this.d.overlay.toast(removed.length ? `Deleted ${removed.join(', ')}. Close any pane still showing it.` : 'Nothing to delete. Starting over.');
    this.d.engine.start(l.id, true);
  }

  /** Guide mode: point at each target in turn. Show-me mode: perform the demo actions in the IDE. */
  private async showMe(step: Step): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.d.engine.track('showMe');
    this.renderMain(this.d.engine.view());
    const demo: UiAction[] = step.demo?.length ? step.demo : step.anchor ? [{ type: 'highlight', target: step.anchor, note: step.title }] : [];
    try {
      for (const a0 of demo) {
        const a: UiAction = { ...a0, value: a0.value !== undefined ? expand(a0.value, this.d.vars) : undefined };
        if (this.mode === 'guide' || a.type === 'highlight') {
          if (!a.target) continue;
          const note = a.note || (a.type === 'fill' ? `Type: ${a.value}` : a.type === 'click' ? `Click ${this.d.locator.label(a.target)}` : undefined);
          this.d.overlay.spotlight(a.target, note);
          await sleep(1900);
        } else {
          const r = await this.d.actuator.run(a);
          if (!r.ok) {
            this.d.overlay.toast(`I couldn't do that step for you (${r.error}). Try it yourself; the highlight shows where.`);
            break;
          }
        }
      }
    } finally {
      this.busy = false;
      if (step.anchor) this.d.overlay.spotlight(step.anchor, step.title);
      this.renderMain(this.d.engine.view());
      // The IDE changed while we were busy, which disabled the chat; enable it again now.
      this.renderChatAvailability();
    }
  }

  // ----- chat -----

  private renderChat(): void {
    this.chatLog.replaceChildren();
    const hist = this.d.coach.history;
    for (const t of hist) {
      if (t.role === 'observed') continue;
      if (t.role === 'learner') this.chatLog.append(h('div', { class: 'ac-msg me' }, t.text));
      else {
        this.chatLog.append(
          h('div', { class: 'ac-msg coach' }, h('div', { html: renderMarkdown(t.text) }), t.cite?.length ? h('div', { class: 'ac-sources' }, 'Sources: ', ...t.cite.map((u) => h('span', { class: 'ac-chip', title: u }, u.split('/').pop() || u))) : null),
        );
        for (const p of t.proposals || []) this.chatLog.append(this.proposalCard(p));
      }
    }
    this.chatLog.scrollTop = this.chatLog.scrollHeight;
    this.renderSuggestions();
  }

  /**
   * Up to three questions above the chat box. Context first: a procedure open with compile errors, an open dialog,
   * the current lesson step, the resource open in the active pane. With an empty chat, general starters fill the rest.
   */
  private renderSuggestions(): void {
    const ready = !this.chatSend.disabled && !this.busy;
    // Not the questions the learner just asked.
    const asked = new Set(this.d.coach.history.filter((t) => t.role === 'learner').slice(-3).map((t) => t.text.trim()));
    const qs = ready ? this.contextQuestions().filter((q) => !asked.has(q)) : [];
    if (ready && !this.d.coach.history.length) for (const q of STARTERS) if (qs.length < 3 && !qs.includes(q)) qs.push(q);
    const shown = qs.slice(0, 3);
    const key = shown.join('\n');
    if (key === this.lastSuggest) return;
    this.lastSuggest = key;
    this.suggestEl.replaceChildren(...shown.map((q) => h('button', { class: 'ac-chip ac-q', onclick: () => void this.send(q) }, q)));
    this.suggestEl.hidden = !shown.length;
  }

  private contextQuestions(): string[] {
    const out: string[] = [];
    const title = ((this.d.locator.activePane()?.querySelector('.titleBarTextCell') as HTMLElement | null)?.innerText || '').trim();
    // Resource panes are titled "<Kind>: <full name>", e.g. "Procedure: my.app.averageOf" (English IDE).
    const m = title.match(/^([A-Za-z][A-Za-z ]*):\s*([\w.$-]+)$/);
    const kind = m?.[1] || '';
    const name = m?.[2] || '';
    const short = name.split('.').pop() || name;
    if (kind === 'Procedure' && name && this.compileErrorsOf(name) > 0) out.push(`Why doesn't ${short} compile?`);
    if (this.d.sensor.state.modals.length) out.push('What do the fields in this dialog mean?');
    const v = this.d.engine.view();
    if (v.lesson && v.step && v.status !== 'verified') out.push('Explain this step another way');
    if (name && !out.some((q) => q.includes(short))) out.push(`Explain ${short}`);
    return out;
  }

  /** Compile errors of a procedure, from the server; 0 until known. Re-read after 10 s, one request at a time. */
  private compileErrorsOf(name: string): number {
    const c = this.compileChecks.get(name);
    if ((!c || Date.now() - c.at > 10000) && !this.compileChecking) {
      this.compileChecking = name;
      void this.d.platform
        .get('procedures', name)
        .then((p) => this.compileChecks.set(name, { errors: ((p?.vailErrors || []) as { severity?: string }[]).filter((e) => (e.severity || 'ERROR') === 'ERROR').length, at: Date.now() }))
        .catch(() => this.compileChecks.set(name, { errors: 0, at: Date.now() }))
        .finally(() => {
          this.compileChecking = '';
          this.renderSuggestions();
        });
    }
    return c?.errors ?? 0;
  }

  // ----- co-pilot proposals -----

  private proposalCard(p: Proposal): HTMLElement {
    const a = p.action;
    const op = a.op || 'update';
    const verb = op === 'create' ? 'Create' : op === 'delete' ? 'Delete' : 'Change';
    const card = h(
      'div',
      { class: `ac-proposal ${p.status}` },
      h('div', { class: 'ac-proposal-head' }, h('span', { class: `ac-pill op-${op}` }, verb), h('code', { title: a.resource }, a.id || '?'), h('span', { class: 'ac-meta' }, a.resource || '')),
      a.summary ? h('div', { class: 'ac-proposal-sum', html: renderMarkdown(a.summary) }) : null,
    );
    if (p.prepared && op !== 'delete') {
      const lines = lineDiff(p.before || '', p.after || '');
      if (lines) {
        const shown = hunks(lines);
        const st = diffStats(lines);
        const pre = h('pre', { class: 'ac-diff' });
        for (const l of shown) pre.append(h('div', { class: l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : l.kind === '…' ? 'gap' : 'ctx' }, `${l.kind === '…' ? '  ' : `${l.kind} `}${l.text}`));
        card.append(h('div', { class: 'ac-meta' }, p.before ? `+${st.added} −${st.removed} lines` : 'New resource'), pre);
      } else card.append(h('pre', { class: 'ac-diff' }, p.after || ''));
    } else if (!p.prepared && p.status === 'pending' && !p.message) card.append(h('div', { class: 'ac-meta' }, 'Loading the current version…'));
    const statusText: Record<string, string> = { applying: 'Applying…', applied: 'Applied ✓', rejected: 'Rejected', failed: 'Not applied', blocked: 'Blocked', undone: 'Undone' };
    if (p.status !== 'pending') card.append(h('div', { class: `ac-proposal-status ${p.status}` }, statusText[p.status] || p.status));
    if (p.message) card.append(h('div', { class: 'ac-proposal-msg' }, p.message));
    if (p.compileErrors?.length && p.status === 'applied') card.append(h('ul', { class: 'ac-proposal-errs' }, ...p.compileErrors.map((e) => h('li', {}, e))));
    const locked = !!this.gate || this.busy;
    if (p.status === 'pending')
      card.append(
        h(
          'div',
          { class: 'ac-row' },
          h('button', { class: `ac-btn ${op === 'delete' ? 'ac-danger' : 'ac-primary'}`, disabled: locked || !p.prepared, onclick: () => void this.applyProposal(p) }, op === 'delete' ? 'Delete' : 'Apply'),
          h('button', { class: 'ac-btn', disabled: locked, onclick: () => this.rejectProposal(p) }, 'Reject'),
        ),
      );
    if (p.status === 'applied') card.append(h('div', { class: 'ac-row' }, h('button', { class: 'ac-btn ac-ghost', disabled: locked, onclick: () => void this.undoProposal(p) }, 'Undo')));
    return card;
  }

  /** Tell the coach what happened, so its next turn knows (replayed as an "observed" transcript line). */
  private observe(p: Proposal, what: string): void {
    const errs = p.compileErrors?.length ? ` Remaining compile errors: ${p.compileErrors.join('; ')}.` : '';
    this.d.coach.add({ role: 'observed', text: `Learner ${what} the proposed ${p.action.op || 'update'} of ${p.action.resource} ${p.action.id}.${p.message ? ` ${p.message}` : ''}${errs}` });
  }

  private async applyProposal(p: Proposal): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.renderChat();
    try {
      await this.d.copilot.apply(p, this.scope());
    } finally {
      this.busy = false;
      this.compileChecks.clear(); // the fix may have changed what compiles
      this.d.coach.save();
      if (p.status === 'applied' || p.status === 'failed' || p.status === 'blocked') this.observe(p, p.status === 'applied' ? 'applied' : `tried to apply (${p.status})`);
      if (p.message) this.d.overlay.toast(p.message);
      this.renderChat();
      this.renderChatAvailability();
    }
  }

  private rejectProposal(p: Proposal): void {
    this.d.copilot.reject(p);
    this.d.coach.save();
    this.observe(p, 'rejected');
    this.renderChat();
  }

  private async undoProposal(p: Proposal): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.renderChat();
    try {
      await this.d.copilot.undo(p, this.scope());
    } finally {
      this.busy = false;
      this.compileChecks.clear();
      this.d.coach.save();
      if (p.status === 'undone') this.observe(p, 'undid');
      if (p.message) this.d.overlay.toast(p.message);
      this.renderChat();
      this.renderChatAvailability();
    }
  }

  private clearChat(): void {
    this.d.coach.clear();
    this.renderChat();
  }

  private renderChatAvailability(): void {
    const s = this.d.sensor.state;
    const off = this.config?.llmEnabled === false;
    const ok = s.frame === 'ready' && s.namespace === ACADEMY_NS && !off;
    this.chatInput.disabled = !ok || this.busy;
    this.chatSend.disabled = !ok || this.busy;
    this.chatNote.textContent = ok
      ? ''
      : s.frame !== 'ready'
        ? 'The coach is available once the IDE is signed in.'
        : s.namespace !== ACADEMY_NS
          ? `The coach runs in ${ACADEMY_NS}; switch the IDE there to chat.`
          : 'The AI coach is turned off by your administrator. The lessons still work.';
    this.renderSuggestions();
  }

  /** Record a proposal that policy blocked (here or on the server), for the audit log. */
  private auditBlocked(a: UiAction & { droppedBecause?: string }): void {
    if (a.type !== 'proposeChange') return;
    this.d.coach.recordAction({ op: a.op || '', kind: a.resource || '', resourceId: a.id || '', summary: a.summary, status: 'blocked', error: a.droppedBecause });
  }

  async send(text?: string): Promise<void> {
    const message = (text ?? this.chatInput.value).trim();
    if (!message || this.busy) return;
    this.chatInput.value = '';
    this.busy = true;
    this.renderChatAvailability();
    this.d.engine.track('ask'); // a question asked during a step is a sign the step is hard (no-op outside a lesson)
    this.d.coach.add({ role: 'learner', text: message });
    this.renderChat();
    const think = this.thinkingBubble();
    const thinking = think.el;
    this.chatLog.append(thinking);
    this.chatLog.scrollTop = this.chatLog.scrollHeight;
    // Everything in this exchange happens in the namespace it started in; a switch stops it.
    const startNs = this.d.sensor.state.namespace;
    try {
      let msg = message;
      for (let hop = 0; hop < 3; hop++) {
        const v = this.d.engine.view();
        const assist = v.step?.assist || 'full';
        const lesson = v.lesson && v.step ? { id: v.lesson.id, title: v.lesson.title, step: v.index + 1, of: v.lesson.steps.length, text: this.text(v.step.text), assist, verified: v.status === 'verified' } : null;
        const mode = this.mode;
        const scope = this.scope();
        const turnId = crypto.randomUUID();
        think.follow(turnId);
        const reply = await this.d.coach.turn(msg, this.d.sensor.snapshot({ mode }), lesson, mode, scope, turnId);
        if (this.d.sensor.state.namespace !== startNs) {
          this.d.coach.add({ role: 'coach', text: `You switched to ${this.d.sensor.state.namespace || 'another namespace'}, so I stopped here and changed nothing.` });
          break;
        }
        // The server already screened the reply; screen again here with the same rules before anything runs.
        const { kept, dropped } = screen(reply.actions, mode, lesson ? assist : undefined, scope);
        for (const a of [...(reply.droppedActions || []), ...dropped]) this.auditBlocked(a);
        const proposals: Proposal[] = kept
          .filter((a) => a.type === 'proposeChange')
          .map((a) => ({ pid: crypto.randomUUID(), action: a, ns: startNs, status: 'pending' }));
        let turn: Turn | null = null;
        if (reply.say || proposals.length) turn = this.d.coach.add({ role: 'coach', text: reply.say || 'Here is what I propose:', cite: reply.cite, proposals: proposals.length ? proposals : undefined });
        this.renderChat();
        this.chatLog.append(thinking);
        const did: string[] = [...dropped, ...(reply.droppedActions || [])].map((a) => `${a.type} ${a.target || a.id || ''}: blocked (${a.droppedBecause})`);
        for (const a of kept) {
          if (a.type === 'proposeChange') continue;
          const r = await this.d.actuator.run(a);
          did.push(`${a.type} ${a.target || a.id || ''}: ${r.ok ? 'done' : r.error}`);
        }
        if (proposals.length) {
          await Promise.all(proposals.map((p) => this.d.copilot.prepare(p)));
          this.d.coach.save();
          this.renderChat();
          this.chatLog.append(thinking);
          if (turn) did.push(`${proposals.length} change(s) shown to the learner for approval`);
        }
        if (!reply.awaitResult || hop === 2) break;
        await sleep(600);
        const s = this.d.sensor.state;
        this.d.coach.add({ role: 'observed', text: `${did.join('; ')}. Now: dialogs [${s.modals.join(', ')}], menus [${s.menus.join(', ')}].` });
        msg = '';
      }
    } catch (e) {
      this.d.coach.add({ role: 'coach', text: `Sorry, I couldn't reach the coach (${(e as Error).message}). The lessons still work without it.` });
    } finally {
      think.stop();
      thinking.remove();
      this.busy = false;
      this.renderChat();
      this.renderChatAvailability();
    }
  }

  /**
   * The bubble shown while the coach works: elapsed time and what it is doing ("Searching the docs…", "Reading the
   * IDE guide"), polled from Coach.progress once a second. Lines from earlier hops of the same question stay listed.
   */
  private thinkingBubble(): { el: HTMLElement; follow: (turnId: string) => void; stop: () => void } {
    const time = h('span', { class: 'ac-think-time' });
    const list = h('ol', { class: 'ac-think-steps' });
    const el = h('div', { class: 'ac-msg coach thinking' }, h('div', { class: 'ac-think-head' }, h('div', { class: 'ac-spinner sm' }), h('span', {}, 'Looking into it…'), time), list);
    const started = Date.now();
    let turnId = '';
    let earlier: string[] = [];
    let current: string[] = [];
    let polling = false;
    const draw = () => {
      const all = [...earlier, ...current];
      if (list.childElementCount === all.length) return;
      const atBottom = this.chatLog.scrollHeight - this.chatLog.scrollTop - this.chatLog.clientHeight < 40;
      list.replaceChildren(...all.map((t, i) => h('li', { class: i === all.length - 1 ? 'now' : 'done' }, t)));
      if (atBottom) this.chatLog.scrollTop = this.chatLog.scrollHeight;
    };
    const timer = setInterval(() => {
      const s = Math.round((Date.now() - started) / 1000);
      time.textContent = s >= 2 ? `${s} s` : '';
      if (!turnId || polling) return;
      polling = true;
      const id = turnId;
      void this.d.coach
        .progress(id)
        .then((p) => {
          if (p && id === turnId) {
            current = p.steps.map((x) => x.text);
            draw();
          }
        })
        .finally(() => (polling = false));
    }, 1000);
    return {
      el,
      follow: (id) => {
        earlier = [...earlier, ...current];
        current = [];
        turnId = id;
      },
      stop: () => {
        clearInterval(timer);
        turnId = '';
      },
    };
  }

  private renderStatus(): void {
    const s = this.d.sensor.state;
    const parts = [s.namespace || '—', s.user, s.project ? `project ${s.project}` : 'no project open', this.d.sensor.ideVersion ? `IDE ${this.d.sensor.ideVersion}` : ''].filter(Boolean);
    this.statusEl.textContent = parts.join(' · ');
  }
}
