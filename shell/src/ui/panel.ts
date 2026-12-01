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
import type { CoachClient } from '../coach/client';
import { renderMarkdown } from './markdown';
import { ACADEMY_NS, STORAGE_PREFIX } from '../config';

export type Mode = 'guide' | 'demonstrate';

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

export interface PanelDeps {
  content: Content;
  engine: LessonEngine;
  locator: Locator;
  overlay: Overlay;
  actuator: Actuator;
  sensor: Sensor;
  platform: Platform;
  coach: CoachClient;
  vars: Record<string, string>;
  reloadIde: () => void;
}

export class Panel {
  mode: Mode = (localStorage.getItem(`${STORAGE_PREFIX}.mode`) as Mode) || 'guide';
  private gate: Gate | null = { kind: 'loading' };
  private gateEl: HTMLElement;
  private mainEl: HTMLElement;
  private chatLog: HTMLElement;
  private chatInput: HTMLTextAreaElement;
  private chatSend: HTMLButtonElement;
  private chatNote: HTMLElement;
  private statusEl: HTMLElement;
  private busy = false;
  private lastSpotStep = '';
  private confirming: null | (() => void) = null;

  constructor(private root: HTMLElement, private d: PanelDeps) {
    this.gateEl = h('section', { class: 'ac-gate' });
    this.mainEl = h('section', { class: 'ac-main' });
    this.chatLog = h('div', { class: 'ac-chat-log', 'aria-live': 'polite' });
    this.chatInput = h('textarea', { class: 'ac-chat-input', rows: '2', placeholder: 'Ask the coach about Vantiq or this step…' }) as HTMLTextAreaElement;
    this.chatSend = h('button', { class: 'ac-btn ac-primary', onclick: () => void this.send() }, 'Ask') as HTMLButtonElement;
    this.chatNote = h('div', { class: 'ac-chat-note' });
    this.statusEl = h('footer', { class: 'ac-status' });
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
      h('section', { class: 'ac-chat' }, h('div', { class: 'ac-chat-head' }, 'Ask the coach', h('button', { class: 'ac-link', onclick: () => this.clearChat() }, 'Clear')), this.chatLog, this.chatNote, h('div', { class: 'ac-chat-row' }, this.chatInput, this.chatSend)),
      this.statusEl,
    );
    d.engine.onChange((v) => this.renderMain(v));
    d.sensor.onState(() => {
      this.renderStatus();
      this.renderChatAvailability();
    });
    this.renderChat();
  }

  private header(): HTMLElement {
    const seg = (m: Mode, label: string, title: string) =>
      h('button', { class: `ac-seg${this.mode === m ? ' on' : ''}`, 'data-mode': m, title, onclick: () => this.setMode(m) }, label);
    return h(
      'header',
      { class: 'ac-head' },
      h('div', { class: 'ac-brand' }, h('span', { class: 'ac-logo' }, 'V'), h('div', {}, h('div', { class: 'ac-title' }, 'Vantiq Academy'), h('div', { class: 'ac-sub' }, 'Your coach inside the IDE'))),
      h(
        'div',
        { class: 'ac-modes', role: 'group', 'aria-label': 'Coach mode' },
        seg('guide', 'Guide', 'The coach points; you do every click'),
        seg('demonstrate', 'Show me', 'The coach may click and type in the IDE to demonstrate a step'),
      ),
      h('button', { class: 'ac-icon', title: 'Collapse the coach', onclick: () => document.body.classList.toggle('ac-collapsed') }, '⇥'),
    );
  }

  private setMode(m: Mode): void {
    this.mode = m;
    localStorage.setItem(`${STORAGE_PREFIX}.mode`, m);
    this.root.querySelectorAll('.ac-seg').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.mode === m));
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
    this.renderChatAvailability();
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
        );
      case 'notDeveloper':
        return h('div', { class: 'ac-card' }, h('h3', {}, 'Developer access needed'), h('p', {}, `You can read this namespace but not create resources in it. Ask an administrator of ${ACADEMY_NS} to give you Developer access.`));
    }
  }

  // ----- lessons -----

  private renderMain(v: EngineView): void {
    this.mainEl.replaceChildren(v.lesson ? this.lessonView(v) : this.homeView(v));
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

  private homeView(v: EngineView): HTMLElement {
    const c = this.d.content;
    const wrap = h('div', { class: 'ac-home' });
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
        canShow ? h('button', { class: 'ac-btn', disabled: !!this.gate || this.busy, onclick: () => void this.showMe(step) }, this.mode === 'demonstrate' ? 'Show me (do it)' : 'Show me where') : null,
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
    }
  }

  // ----- chat -----

  private renderChat(): void {
    this.chatLog.replaceChildren();
    const hist = this.d.coach.history;
    if (!hist.length) {
      const ex = ['What is a schema type?', 'Where do I create a service?', 'What should I learn next?'];
      this.chatLog.append(h('div', { class: 'ac-suggest' }, ...ex.map((q) => h('button', { class: 'ac-chip ac-q', onclick: () => void this.send(q) }, q))));
    }
    for (const t of hist) {
      if (t.role === 'observed') continue;
      if (t.role === 'learner') this.chatLog.append(h('div', { class: 'ac-msg me' }, t.text));
      else
        this.chatLog.append(
          h('div', { class: 'ac-msg coach' }, h('div', { html: renderMarkdown(t.text) }), t.cite?.length ? h('div', { class: 'ac-sources' }, 'Sources: ', ...t.cite.map((u) => h('span', { class: 'ac-chip', title: u }, u.split('/').pop() || u))) : null),
        );
    }
    this.chatLog.scrollTop = this.chatLog.scrollHeight;
  }

  private clearChat(): void {
    this.d.coach.clear();
    this.renderChat();
  }

  private renderChatAvailability(): void {
    const s = this.d.sensor.state;
    const ok = s.frame === 'ready' && s.namespace === ACADEMY_NS;
    this.chatInput.disabled = !ok || this.busy;
    this.chatSend.disabled = !ok || this.busy;
    this.chatNote.textContent = ok ? '' : s.frame !== 'ready' ? 'The coach is available once the IDE is signed in.' : `The coach runs in ${ACADEMY_NS}; switch the IDE there to chat.`;
  }

  private allowed(a: UiAction): boolean {
    if (a.type === 'highlight' || a.type === 'callout') return true;
    const step = this.d.engine.view().step;
    if (step?.assist === 'none') return false;
    return this.mode === 'demonstrate' && (a.type === 'click' || a.type === 'fill' || a.type === 'openResource');
  }

  async send(text?: string): Promise<void> {
    const message = (text ?? this.chatInput.value).trim();
    if (!message || this.busy) return;
    this.chatInput.value = '';
    this.busy = true;
    this.renderChatAvailability();
    this.d.coach.add({ role: 'learner', text: message });
    this.renderChat();
    const thinking = h('div', { class: 'ac-msg coach thinking' }, h('div', { class: 'ac-spinner sm' }), 'Looking into it…');
    this.chatLog.append(thinking);
    this.chatLog.scrollTop = this.chatLog.scrollHeight;
    try {
      let msg = message;
      for (let hop = 0; hop < 3; hop++) {
        const v = this.d.engine.view();
        const lesson = v.lesson && v.step ? { id: v.lesson.id, title: v.lesson.title, step: v.index + 1, of: v.lesson.steps.length, text: this.text(v.step.text), assist: v.step.assist || 'full', verified: v.status === 'verified' } : null;
        const reply = await this.d.coach.turn(msg, this.d.sensor.snapshot({ mode: this.mode }), lesson, this.mode);
        if (reply.say) this.d.coach.add({ role: 'coach', text: reply.say, cite: reply.cite });
        this.renderChat();
        this.chatLog.append(thinking);
        const did: string[] = [];
        for (const a of reply.actions || []) {
          if (!this.allowed(a)) {
            did.push(`${a.type} ${a.target || ''}: not allowed in ${this.mode} mode`);
            continue;
          }
          const r = await this.d.actuator.run(a);
          did.push(`${a.type} ${a.target || ''}: ${r.ok ? 'done' : r.error}`);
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
      thinking.remove();
      this.busy = false;
      this.renderChat();
      this.renderChatAvailability();
    }
  }

  private renderStatus(): void {
    const s = this.d.sensor.state;
    const parts = [s.namespace || '—', s.user, s.project ? `project ${s.project}` : 'no project open', this.d.sensor.ideVersion ? `IDE ${this.d.sensor.ideVersion}` : ''].filter(Boolean);
    this.statusEl.textContent = parts.join(' · ');
  }
}
