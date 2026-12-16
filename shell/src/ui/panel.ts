/**
 * The coach panel: courses and labs, the lab in progress with its current step, "Show me" and "Do it", and chat with the
 * coach (which also gets the step's hints).
 * Pure DOM; every piece of untrusted text is either escaped or passed through renderMarkdown.
 */
import type { ProgressSync } from '../engine/progressSync';
import type { Condition, Content, DemoItem, Lab, Lesson, Path, Solution, SolutionOp, Step, UiAction, Unit, Video } from '../types';
import type { LessonEngine, EngineView, LessonProgress } from '../engine/lesson';
import { begun, chainOf, courseOf, currentUnit, labOf, labState, lessonOf, nextIn, pathNext, pathUnits, resourceOf, sectionName, unitAfter, unitItems, unitState, unitWork, unitsOf } from '../engine/labs';
import { expand, invalidateResources } from '../engine/verify';
import { applySolution, isAt, listInProject, outcomes, preview, sealWritten, setBack, startOf, undoSolution, unfinished, withFollowers, type SolutionApi, type Target, type Written } from '../engine/solutions';
import type { Locator } from '../bridge/locator';
import { isVisible } from '../bridge/locator';
import type { Overlay } from '../bridge/overlay';
import type { Actuator } from '../bridge/actuator';
import type { Sensor } from '../bridge/sensor';
import type { Platform } from '../bridge/platform';
import type { AcademyConfig, CoachClient, Turn } from '../coach/client';
import { hasKey } from '../coach/keys';
import { renderMarkdown } from './markdown';
import { clock, HOSTS, videoUrl, type Player } from './player';
import { COACH_NS, AUTHOR_MODE, STORAGE_PREFIX } from '../config';
import type { Recorder } from '../author/recorder';
import { screen, type CoachMode } from '../copilot/policy';
import type { Copilot, Proposal } from '../copilot/apply';
import { diffStats, hunks, lineDiff } from '../copilot/diff';
import { englishOf, lang, LANGUAGES, switchLang, tr, trParts, type Lang } from '../i18n';

export type Mode = CoachMode;
const CONSENT_KEY = `${STORAGE_PREFIX}.copilotConsent`;
/** The learner's training path (an id of content/courses.yaml `paths`). `?path=<id>` on the page sets it, for links sent to a cohort. */
const PATH_KEY = `${STORAGE_PREFIX}.path`;
const SHOWN_KEY = `${STORAGE_PREFIX}.pathsShown`; // other paths the learner brought back onto the home screen

/** "45 min", "2.5 h". */
const hours = (min: number) => (min < 60 ? tr('{n} min', { n: min }) : tr('{n} h', { n: Math.round((min / 60) * 2) / 2 }));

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

/** A lab's shared project, as "Reset all labs" and "Start this lab over" remove it: listed, and its name typed. */
interface SharedProject {
  name: string;
  pkg: string;
  resources: { kind: string; id: string }[];
  others: number | null; // other learners with progress in the lab
  checked: boolean;
  typed: string;
}

interface ResetAll {
  ns: string;
  loading: boolean;
  working: boolean;
  error: string;
  items: { kind: string; id: string; own: boolean; checked: boolean }[];
  projects: SharedProject[];
}

/** Whether the running section of a shared-project lab can start: the project exists, and the earlier sections are done. */
interface Readiness {
  lessonId: string;
  checking: boolean;
  exists: boolean; // the project
  partial: boolean; // some of its resources exist, though the project does not
  earlier: { lesson: Lesson; stepId: string; why: string }[];
  needs: { lesson: Lesson; stepId: string; why: string }[]; // unfinished sections of the labs this one needs
  goOn: boolean; // the learner chose to continue without the earlier sections, or without what the lab needs
}

/** "Finish this section for me", "Catch me up" and "Start this section over": what would be written, before the learner confirms. */
interface Rescue {
  title: string;
  lessons: Lesson[];
  finish: boolean; // the running section is one of them
  changes: { kind: string; id: string; what: 'change' | 'create' | 'remove' }[];
  back?: { targets: Target[]; later: Lesson[] }; // start over: the state to return to, and later sections whose work goes with it
  loading: boolean;
  working: string;
  error: string;
  unsaved?: boolean; // the error is about edits the coach can save
}

/** Kinds a tutorial project holds, dependents first. Rules and documents are mostly generated and go with these. */
const TUTORIAL_KINDS = ['clients', 'designmodels', 'collaborationtypes', 'services', 'sources', 'types', 'procedures'];
const GENERATED_KINDS = ['rules', 'documents'];
/** Does this check look at work in the project, rather than at what happens to be open in the IDE? */
const isWork = (c: Condition): boolean => !!(c.resource || c.handler || c.records || (c.not && isWork(c.not)) || c.any?.some(isWork));
const kindName = (kind: string) => ({ collaborationtypes: 'event handler', designmodels: 'design model' })[kind] || kind.replace(/s$/, '');

/** How long the IDE may take to open a project after it has loaded. */
const PROJECT_GRACE = 5000;

/** Starter questions while the chat is empty (a function: the language pack is loaded after this module). */
const starters = () => [tr('What is a schema type?'), tr('Where do I create a service?'), tr('What should I learn next?')];
const dialogQuestion = () => tr('What do the fields in this dialog mean?');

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
  progressSync: ProgressSync;
  player: Player;
  recorder?: Recorder; // only with ?author=1
  vars: Record<string, string>;
  reloadIde: () => void;
  openProject: (ns: string, project?: string) => void; // loads the IDE afresh there
}

export class Panel {
  // One mode for learning (the server's "demonstrate": the coach may click when asked) and Co-pilot. The old "guide"
  // mode was merged into it on 2026-12-03, now that every step has Show me and Do it.
  mode: Mode = localStorage.getItem(`${STORAGE_PREFIX}.mode`) === 'copilot' ? 'copilot' : 'demonstrate';
  config: AcademyConfig | null = null;
  private consenting = false;
  private copilotSeg: HTMLElement | null = null;
  private modesEl: HTMLElement | null = null;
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
  private busy = false;
  /** The open "Reset all labs" confirmation, with what the labs created and still exists. */
  private resetAllState: ResetAll | null = null;
  private lastSpotStep = '';
  private ready: Readiness | null = null;
  private comeBack: string | null = null; // the section that sent the learner to a lab it needs
  private goOnWithout = new Set<string>(); // labs whose `needs` the learner chose to skip, until the page reloads
  private rescue: Rescue | null = null;
  /** The section was opened and its work is there already: offer to do it for real. */
  private prior: { lessonId: string; found: boolean } | null = null;
  /** The open "Start this lab over" confirmation. */
  private over: { lab: Lab; ns: string; project: SharedProject | null; loading: boolean; working: boolean; error: string } | null = null;
  /** The last rescue, to undo it. */
  private rescued: { ns: string; project: string; lessonId: string; from: number; text: string; written: Written[]; progress?: Record<string, LessonProgress> } | null = null;
  private lastProject: string | null = null;
  private frameReadyAt = 0;
  private confirming: null | (() => void) = null;
  private providing = ''; // what the "Set it up for me" button says while it works
  /** Home: the labs whose section list is open, and the courses the learner opened or closed. */
  private pathId: string | null = null;
  private catOpen = new Map<string, boolean>(); // categories of the home screen folded or unfolded by the learner
  private openUnit: string | null = null; // the unit row unfolded on the home screen
  private unitCtx: string | null = null; // the unit the running section was opened from (a lecture can be in two)
  private autoNext = ''; // the video section whose end already moved the learner on
  private courseOpen = new Map<string, boolean>();
  private subEl: HTMLElement | null = null;
  private brandEl: HTMLElement | null = null;
  private chatHead: HTMLElement;
  private chatShown = true;
  private filter = '';
  /** In a lab: whether the sections before and after the current one are unfolded. */
  private unfolded = { lesson: '', before: false, after: false };

  constructor(private root: HTMLElement, private d: PanelDeps) {
    // Co-pilot needs the learner's consent and the administrator's switch (checked again in setConfig).
    if (this.mode === 'copilot' && !localStorage.getItem(CONSENT_KEY)) this.mode = 'demonstrate';
    this.gateEl = h('section', { class: 'ac-gate' });
    this.mainEl = h('section', { class: 'ac-main' });
    this.chatLog = h('div', { class: 'ac-chat-log', 'aria-live': 'polite' });
    this.pathId = this.initialPath();
    this.chatInput = h('textarea', { class: 'ac-chat-input', rows: '1', placeholder: tr('Ask the coach anything…'), 'aria-label': tr('Ask the coach') }) as HTMLTextAreaElement;
    this.chatHead = h('div', { class: 'ac-chat-head' });
    this.chatSend = h('button', { class: 'ac-btn ac-primary', onclick: () => void this.send() }, tr('Ask')) as HTMLButtonElement;
    this.chatNote = h('div', { class: 'ac-chat-note' });
    this.suggestEl = h('div', { class: 'ac-suggest', 'aria-label': tr('Suggested questions') });
    // A chip must not take the focus from the box: the chips beyond the first show only while the box has it.
    this.suggestEl.addEventListener('mousedown', (e) => {
      if ((e.target as Element | null)?.closest('.ac-q')) e.preventDefault();
    });
    // Copy buttons on code blocks (rendered as HTML by renderMarkdown, so they cannot carry their own handlers).
    root.addEventListener('click', (e) => {
      const b = (e.target as Element | null)?.closest('.ac-copy') as HTMLElement | null;
      const el = b?.parentElement?.querySelector('code');
      if (!b || !el) return;
      void navigator.clipboard.writeText(el.textContent || '').then(
        () => {
          b.textContent = tr('Copied');
          setTimeout(() => (b.textContent = tr('Copy')), 1500);
        },
        () => {
          // No clipboard access (browser policy): select the code so Ctrl+C copies it.
          const range = document.createRange();
          range.selectNodeContents(el);
          document.getSelection()?.removeAllRanges();
          document.getSelection()?.addRange(range);
          this.d.overlay.toast(tr('Code selected: press Ctrl+C to copy it.'));
        },
      );
    });
    // One line until the question needs more (up to about six).
    this.chatInput.addEventListener('input', () => this.fitInput());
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
      h('section', { class: 'ac-chat' }, this.chatHead, this.chatLog, this.chatNote, this.suggestEl, h('div', { class: 'ac-chat-row' }, this.chatInput, this.chatSend)),
    );
    d.engine.onChange((v) => {
      if (v.lesson) this.notePath(v.lesson.id);
      this.checkReady(v.lesson);
      this.checkPrior(v);
      this.renderMain(v);
      this.renderSuggestions();
    });
    // The active pane is not part of the sensor's state, so look again now and then (cheap: redrawn only on change).
    setInterval(() => this.renderSuggestions(), 1500);
    d.recorder?.onChange(() => {
      if (!this.d.engine.view().lesson) this.renderMain(this.d.engine.view());
    });
    d.sensor.onState((s) => {
      if (s.frame !== 'ready') this.frameReadyAt = 0;
      else if (!this.frameReadyAt) {
        this.frameReadyAt = Date.now();
        setTimeout(() => this.renderMain(this.d.engine.view()), PROJECT_GRACE + 100);
      }
      if (s.project !== this.lastProject) {
        // Another project was opened: is it the one the running section needs, and is everything there?
        this.lastProject = s.project;
        const l = this.d.engine.view().lesson;
        if (l && this.projectOf(l)) {
          if (s.project) this.checkReady(l, true);
          this.renderMain(this.d.engine.view());
        }
      }
      this.renderStatus();
      this.renderChatAvailability();
    });
    this.renderChat();
  }

  private header(): HTMLElement {
    const seg = (m: Mode, label: string, title: string) =>
      h('button', { class: `ac-seg${this.mode === m ? ' on' : ''}`, 'data-mode': m, title, onclick: () => this.setMode(m) }, label);
    this.copilotSeg = seg('copilot', tr('Co-pilot'), tr('The coach may also propose changes to your resources; you approve each one'));
    // With Co-pilot off there is nothing to choose, so the switch shows only where Co-pilot is available.
    this.modesEl = h(
      'div',
      { class: 'ac-modes', role: 'group', 'aria-label': tr('Coach mode') },
      seg('demonstrate', tr('Guide'), tr('The coach guides you: Show me points, Do it does the step, and the chat answers your questions')),
      this.copilotSeg,
    );
    this.modesEl.hidden = true;
    return h(
      'header',
      { class: 'ac-head' },
      (this.brandEl = h('div', { class: 'ac-brand' }, h('span', { class: 'ac-logo' }, 'V'), h('div', {}, h('div', { class: 'ac-title' }, tr('Vantiq Coach')), (this.subEl = h('div', { class: 'ac-sub' }, this.subtitle()))))),
      this.modesEl,
      this.languageMenu(),
      h('button', { class: 'ac-icon', title: tr('Collapse the coach'), onclick: () => document.body.classList.toggle('ac-collapsed') }, '⇥'),
    );
  }

  /** The page's language: each in its own name. Changing it reloads the page (and the IDE), after an unsaved-work check. */
  private languageMenu(): HTMLElement {
    const menu = h(
      'select',
      { class: 'ac-lang', 'aria-label': tr('Language'), title: tr('Language of the coach and the IDE') },
      ...LANGUAGES.map((l) => h('option', { value: l.id, selected: l.id === lang() ? 'selected' : false }, l.name)),
    ) as HTMLSelectElement;
    menu.addEventListener('change', () => {
      const unsaved = this.d.sensor.state.project ? this.unsavedInIde() : null;
      if (unsaved) {
        menu.value = lang();
        this.d.overlay.toast(tr('The page reloads in the new language, IDE included. {unsaved}', { unsaved }), 9000);
        return;
      }
      switchLang(menu.value as Lang);
    });
    return menu;
  }

  private subtitle(): string {
    const p = this.path();
    return p ? tr('{title} path', { title: p.title }) : tr('Hands-on training');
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

  /** Settings from the server: hide Co-pilot when it is off, disable chat when the AI coach is off. */
  setConfig(cfg: AcademyConfig): void {
    this.config = cfg;
    if (this.modesEl) this.modesEl.hidden = !this.copilotAvailable();
    if (this.mode === 'copilot' && !this.copilotAvailable()) this.setMode('demonstrate');
    this.renderChatAvailability();
    void this.ensureKb();
  }

  /**
   * A coach imported as a contribution brings its knowledge-base source switched off (its secret may come in after it):
   * once the token's secret is there, switch the source off and on with the learner's own session, which makes it read
   * the secret. Best effort: a learner who may not change sources keeps the coach without documentation lookups.
   */
  private kbTried = false;
  private async ensureKb(): Promise<void> {
    const s = this.config?.setup;
    if (this.kbTried || !s || s.kbToken !== true || s.kbActive !== false || !COACH_NS) return;
    this.kbTried = true;
    try {
      const def = await this.d.platform.get('sources', 'com.vantiq.academy.KbSource', COACH_NS);
      if (!def) return;
      const portable = Object.fromEntries(Object.entries(def).filter(([k]) => k !== '_id' && !k.startsWith('ars_')));
      await this.d.platform.upsert('sources', { ...portable, active: false }, COACH_NS);
      await this.d.platform.upsert('sources', { ...portable, active: true }, COACH_NS);
      this.config = { ...this.config!, setup: { ...s, kbActive: true } };
    } catch {
      /* not allowed here: the coach answers without the documentation */
    }
  }

  /** The AI coach waits for the Anthropic key: the labs work, and this card says how to add it. */
  private setupCard(): HTMLElement {
    const s = this.config?.setup;
    const needsKb = s?.kbToken === false;
    return h(
      'div',
      { class: 'ac-setup' },
      h('strong', {}, tr('Turn on the AI coach')),
      h('div', {
        html: renderMarkdown(
          needsKb
            ? tr('The labs work now. The AI coach needs two secrets in this namespace: **AcademyAnthropicKey**, your Anthropic API key, and **AcademyKbToken**, the token for Vantiq\'s documentation server (`Bearer <token>`, from Vantiq). Add them under **{label} ▸ {label2} ▸ {label3}**, then press Check again.', { label: this.d.locator.label('nav.admin'), label2: this.d.locator.label('nav.admin.advanced'), label3: this.d.locator.label('nav.admin.secrets') })
            : tr('The labs work now. The AI coach needs your Anthropic API key in this namespace, as a secret named **AcademyAnthropicKey**. Do it opens the form and fills in the name; the key itself is yours to paste. Then press Check again.'),
        ),
      }),
      h(
        'div',
        { class: 'ac-row' },
        h('button', { class: 'ac-btn', disabled: this.busy, onclick: () => void this.addKeySecret() }, tr('Do it')),
        h('button', { class: 'ac-btn ac-primary', disabled: this.busy, onclick: () => void this.checkSetup() }, tr('Check again')),
      ),
    );
  }

  /** Opens the secrets, a new one, and fills in its name; the value is the learner's (the actuator refuses secret fields). */
  private async addKeySecret(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.renderChatAvailability();
    try {
      for (const a of [
        { type: 'click', target: 'nav.admin.secrets' },
        { type: 'click', target: 'secrets.new' },
        { type: 'fill', target: 'secret.name', value: 'AcademyAnthropicKey' },
        { type: 'callout', target: 'secret.value', text: tr('Paste your Anthropic API key here, then Save') },
      ] as UiAction[]) {
        const r = await this.d.actuator.run(a);
        if (!r.ok) {
          this.d.overlay.toast(tr('I couldn\'t do that step for you: {why}. Try it yourself; the highlight shows where.{rescue}', { why: r.error, rescue: '' }), 10000);
          break;
        }
      }
    } finally {
      this.busy = false;
      this.renderChatAvailability();
    }
  }

  /** After the secrets were added: read the settings again, switch the knowledge-base source on, redraw. */
  private async checkSetup(): Promise<void> {
    try {
      this.kbTried = false;
      this.setConfig(await this.d.coach.config());
      await this.ensureKb();
      this.renderChatAvailability();
      if (this.config?.setup?.anthropicKey === false) this.d.overlay.toast(tr('There is no secret named AcademyAnthropicKey in this namespace yet.'), 6000);
    } catch (e) {
      this.d.overlay.toast(tr('I could not read the settings: {message}', { message: (e as Error).message }), 8000);
    }
  }

  private consentCard(): HTMLElement {
    return h(
      'div',
      { class: 'ac-card ac-consent' },
      h('h3', {}, tr('Turn on Co-pilot?')),
      h(
        'div',
        {
          html: renderMarkdown(
            [
              tr('In Co-pilot mode the coach can also **propose changes to your own resources**, for example fixing a procedure that does not compile.'),
              '',
              tr('- You see every change as a diff, and nothing is written until you click **Apply**. You can undo an applied change.'),
              tr('- The coach can only change resources named `{learnerPkg}.*` and those of the lab you are in, never the coach itself, secrets or users.', { learnerPkg: this.d.vars.learnerPkg }),
              tr('- Every change you apply or reject is logged in this namespace.'),
              tr('- To answer you, your question, what the IDE shows and the resources the coach looks at are sent to Anthropic’s Claude model.'),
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
        } }, tr('Turn on Co-pilot')),
        h('button', { class: 'ac-btn', onclick: () => {
          this.consenting = false;
          this.renderMain(this.d.engine.view());
        } }, tr('Not now')),
      ),
    );
  }

  /** Resource names the co-pilot may change right now: the learner's package plus the active section's. */
  scope(): string[] {
    const l = this.d.engine.view().lesson;
    return [`${this.d.vars.learnerPkg}.*`, ...(l?.writes || []).map((w) => expand(w, this.d.vars))];
  }

  setGate(g: Gate | null): void {
    this.gate = g;
    this.gateEl.replaceChildren();
    this.gateEl.classList.toggle('on', !!g);
    this.root.classList.toggle('ac-gated', !!g);
    if (g && g.kind !== 'loading') this.d.player.close(); // the learner has to see the sign-in page or the IDE
    if (g) {
      this.gateEl.append(this.gateCard(g));
      if (g.kind === 'namespace') this.d.overlay.spotlight('nav.namespace', `Switch to ${COACH_NS}`);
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
        return h('div', { class: 'ac-card' }, h('div', { class: 'ac-spinner' }), h('p', {}, tr('Loading the Vantiq IDE…')));
      case 'login':
        return h(
          'div',
          { class: 'ac-card' },
          h('h3', {}, tr('Sign in to Vantiq')),
          h('p', {}, tr('Sign in with the form on the left. If you use Google, Microsoft, GitHub or Apple and the button does nothing inside this page, sign in in a separate tab instead; this page picks it up automatically.')),
          h('div', { class: 'ac-row' }, h('a', { class: 'ac-btn', href: '/ui/ide/index.html', target: '_blank', rel: 'noopener' }, tr('Open the IDE in a new tab')), h('button', { class: 'ac-btn', onclick: () => this.d.reloadIde() }, tr('I signed in'))),
        );
      case 'unreachable':
        return h(
          'div',
          { class: 'ac-card' },
          h('h3', {}, tr('The IDE left this page')),
          h('p', {}, tr('The frame moved to another site, usually an external sign-in page that cannot run inside this page.')),
          h('div', { class: 'ac-row' }, h('a', { class: 'ac-btn', href: '/ui/ide/index.html', target: '_blank', rel: 'noopener' }, tr('Sign in in a new tab')), h('button', { class: 'ac-btn ac-primary', onclick: () => this.d.reloadIde() }, tr('Reload the IDE'))),
        );
      case 'namespace': {
        // A lab that has the learner work in this namespace too can go on here (after a reload, nothing is open yet).
        const v = this.d.engine.view();
        const unit = currentUnit(this.d.content, v.progress);
        const next = unit && nextIn(this.d.content, unit, v.progress);
        const lab = next ? labOf(this.d.content, next) : undefined;
        const here = !!(unit && lab && next && g.ns && lab.namespaces?.some((x) => expand(x, this.d.vars) === g.ns));
        return h(
          'div',
          { class: 'ac-card' },
          h('h3', {}, here ? tr('Go on with your lab here') : tr('Switch namespace')),
          h('p', { html: renderMarkdown(here ? tr('Your IDE is in **{ns}**, one of the namespaces of “{title}”. Go on with it here, or switch back to **{COACH_NS}**.', { ns: g.ns, title: lab!.title, COACH_NS }) : tr('Vantiq Coach is installed in **{COACH_NS}**, and your IDE is in **{ns}**. Click the namespace name in the top-right corner of the IDE (highlighted) and switch to **{COACH_NS}**.', { COACH_NS, ns: g.ns || tr('another namespace') })) }),
          h(
            'div',
            { class: 'ac-row' },
            here ? h('button', { class: 'ac-btn ac-primary', onclick: () => this.startIn(unit!, next!) }, tr('Go on here')) : null,
            h('button', { class: here ? 'ac-btn' : 'ac-btn ac-primary', onclick: () => this.switchNamespace() }, tr('Switch for me')),
          ),
        );
      }
      case 'notDeveloper':
        return h('div', { class: 'ac-card' }, h('h3', {}, tr('Developer access needed')), h('p', {}, tr('You can read this namespace but not create resources in it. Ask an administrator of {COACH_NS} to give you Developer access.', { COACH_NS })));
    }
  }

  /** Load the IDE in the coach's namespace. Edits that are not saved would be lost, so those come first. */
  private async switchNamespace(): Promise<void> {
    await this.projectSaved();
    const unsaved = this.d.sensor.state.project ? this.unsavedInIde() : null;
    if (unsaved) return this.d.overlay.toast(unsaved, 9000);
    // Back to the lab's project when the learner is in one that has one; otherwise the namespace's last project.
    const l = this.d.engine.view().lesson;
    const p = l && this.projectOf(l);
    this.d.openProject(COACH_NS, p && this.ready?.exists && this.ready.earlier !== undefined ? p.name : undefined);
  }

  // ----- labs -----

  private renderMain(v: EngineView): void {
    this.mainEl.replaceChildren(v.lesson ? this.lessonView(v) : this.homeView(v));
    if (this.consenting) this.mainEl.prepend(this.consentCard());
    const blocker = v.lesson ? this.blocker(v.lesson) : null;
    this.d.engine.setBlocked(!!blocker || !!this.rescue || !!this.over || this.offersRedo(v));
    // No step on screen (home, section finished, a card in its place): nothing to point at.
    if (!v.lesson || !v.step || blocker || this.over || this.offersRedo(v)) {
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

  // ----- sections in a shared project: is everything in place, and the way back when it is not -----

  /** The shared project a section works in; the videos need none. */
  private projectOf(l: Lesson): Lab['project'] {
    return l.kind === 'video' ? undefined : labOf(this.d.content, l.id)?.project;
  }

  /** A section's solution, with the learner's own values in it (their user id in an MQTT topic). */
  private solution(id: string): Solution {
    const s = this.d.content.solutions[id];
    return s && JSON.parse(expand(JSON.stringify(s), this.d.vars));
  }

  /** Platform calls pinned to one namespace. */
  private api(ns: string): SolutionApi {
    const p = this.d.platform;
    return { get: (k, id, other) => p.get(k, id, other || ns), upsert: (k, def) => (k === 'procedures' ? p.saveProcedure((def as { script: string }).script, ns) : k === 'rules' ? p.saveRule((def as { script: string }).script, ns) : p.upsert(k, def, ns)), remove: (k, id) => p.remove(k, id, ns), records: (t, n) => p.records(t, n, ns), addRecords: (t, rows) => p.addRecords(t, rows, ns), entries: (i) => p.entries(i, ns), addEntries: (i, rows) => p.addEntries(i, rows, ns) };
  }

  /** Look at the server once per section start (and again with `again`): the project, and the earlier sections' work. */
  private checkReady(l: Lesson | null, again = false): void {
    const lab = l && labOf(this.d.content, l.id);
    const project = l && this.projectOf(l);
    const needed = l?.kind === 'video' ? [] : (lab?.needs || []).flatMap((id) => this.d.content.labs.find((x) => x.id === id)!.sections).map((id) => lessonOf(this.d.content, id));
    if (!l || !lab || !(project || needed.length)) {
      this.ready = null;
      this.rescue = null;
      return;
    }
    if (this.ready?.lessonId === l.id && !again) return;
    if (this.ready?.lessonId !== l.id) this.rescue = null;
    const r: Readiness = { lessonId: l.id, checking: true, exists: true, partial: false, earlier: [], needs: [], goOn: this.ready?.lessonId === l.id && this.ready.goOn };
    // While re-checking, keep showing what was known instead of flashing "checking".
    if (this.ready?.lessonId === l.id) Object.assign(r, { checking: this.ready.checking, exists: this.ready.exists, partial: this.ready.partial, earlier: this.ready.earlier, needs: this.ready.needs });
    this.ready = r;
    const ns = this.d.sensor.state.namespace || this.d.vars.ns;
    void (async () => {
      const api = this.api(ns);
      // What a needed lab made is in the coach's namespace, even while this lab has the learner in another one.
      const needs = await unfinished(this.api(this.d.vars.coachNs || ns), needed.filter((x) => outcomes(x).length), this.d.vars);
      if (!project) return { needs };
      const { name, package: pkg } = project;
      const exists = !!(await api.get('projects', name));
      const partial = !exists && (await this.d.platform.listPackage('services', pkg, ns)).length > 0;
      const before = this.sectionsBefore(lab, l).filter((x) => outcomes(x).length);
      const earlier = exists ? await unfinished(api, before, this.d.vars) : [];
      return { exists, partial, earlier, needs };
    })()
      .then((found) => Object.assign(r, found))
      .catch(() => undefined) // offline or signed out: the gate says so; do not hold the learner back for this
      .finally(() => {
        r.checking = false;
        if (this.ready === r) this.renderMain(this.d.engine.view());
      });
  }

  /** Is this section's work there already, from an earlier run or a colleague? Looked up once, as the section opens. */
  private checkPrior(v: EngineView): void {
    const l = v.lesson;
    if (!l || l.kind === 'video') {
      this.prior = null;
      this.over = null;
      return;
    }
    if (this.prior?.lessonId === l.id) return;
    const p = { lessonId: l.id, found: false };
    this.prior = p;
    this.over = null;
    if (v.index > 0 || !this.redoOf(l)) return;
    const ns = this.d.sensor.state.namespace || this.d.vars.ns;
    void (async () => {
      // Finished work, not some of it: a learner who made the first resource and reloaded is not offered a reset.
      if (outcomes(l).length) {
        if ((await unfinished(this.api(ns), [l], this.d.vars)).length) return false;
        // The records a section enters (a pump typed in by hand, an import) are its work as much as its resources.
        for (const s of l.steps.filter((x) => x.outcome !== false))
          for (const c of (s.verify || []).filter((x) => x.records)) if (!(await this.d.engine.check(c).catch(() => true))) return false;
        return true;
      }
      if (this.redoOf(l) !== 'reset') return false;
      for (const x of l.reset || []) if (await this.d.platform.get(x.kind, expand(x.id, this.d.vars), ns)) return true;
      return false;
    })()
      .then((found) => {
        p.found = found;
        if (found && this.prior === p) this.renderMain(this.d.engine.view());
      })
      .catch(() => undefined);
  }

  /** The offer is about starting, so it stands in for the first step only. */
  private offersRedo(v: EngineView): boolean {
    return !!this.prior?.found && v.index === 0 && this.prior.lessonId === v.lesson?.id;
  }

  /** How a learner can do a section for real when its work is there already. */
  private redoOf(l: Lesson): 'startOver' | 'setBack' | 'reset' | null {
    if (l.steps.some((s) => s.assist === 'none')) return null;
    const lab = labOf(this.d.content, l.id);
    if (!lab?.project) return l.reset?.length ? 'reset' : null;
    if (chainOf(this.d.content, lab)[0] === l.id) return 'startOver'; // it brings the project in
    return this.d.content.solutions[l.id] ? 'setBack' : null;
  }

  private redo(l: Lesson): void {
    const how = this.redoOf(l);
    if (how === 'startOver') void this.openStartOver(labOf(this.d.content, l.id)!);
    if (how === 'setBack') void this.openSetBack(l);
    if (how === 'reset') {
      if (this.prior) this.prior.found = false; // the confirmation is under the step
      this.askReset();
      this.mainEl.querySelector('.ac-confirm')?.scrollIntoView({ block: 'nearest' });
    }
  }

  private priorCard(l: Lesson): HTMLElement {
    const project = this.projectOf(l);
    return h(
      'div',
      { class: 'ac-card ac-prior' },
      h('h3', {}, tr('This section’s work is already here')),
      h(
        'p',
        {},
        project
          ? tr('It is in {project} from an earlier run, or a colleague did it. Do you want to do it yourself, or read through how it is done?', { project: project.name })
          : tr('It is in this namespace from an earlier run. Do you want to do it yourself, or read through how it is done?'),
      ),
      h(
        'div',
        { class: 'ac-row' },
        h('button', { class: 'ac-btn ac-primary', disabled: !!this.gate || this.busy, onclick: () => this.redo(l) }, tr('Do it myself…')),
        h('button', { class: 'ac-btn', onclick: () => {
          if (this.prior) this.prior.found = false;
          this.renderMain(this.d.engine.view());
        } }, tr('Read through it')),
      ),
    );
  }

  private sectionsBefore(lab: Lab, l: Lesson): Lesson[] {
    const chain = chainOf(this.d.content, lab);
    return chain.slice(0, chain.indexOf(l.id)).map((id) => lessonOf(this.d.content, id));
  }

  /** Why the running section cannot go on as things are, or null. */
  private blocker(l: Lesson): 'needs' | 'checking' | 'noProject' | 'otherProject' | 'earlier' | null {
    const project = this.projectOf(l);
    const r = this.ready;
    if (!r || r.lessonId !== l.id || this.d.sensor.state.frame !== 'ready') return null;
    if (r.checking) return 'checking';
    if (r.needs.length && !r.goOn && !this.goOnWithout.has(labOf(this.d.content, l.id)?.id || '')) return 'needs';
    if (!project) return null;
    const first = chainOf(this.d.content, labOf(this.d.content, l.id)!)[0] === l.id;
    if (!r.exists) return first && !r.partial ? null : 'noProject'; // the first section imports it
    const open = this.d.sensor.state.project;
    if (!open && Date.now() - this.frameReadyAt < PROJECT_GRACE) return 'checking'; // the IDE opens its last project a moment after it loads
    if (open !== project.name) return 'otherProject';
    return r.earlier.length && !r.goOn ? 'earlier' : null;
  }

  private blockerCard(l: Lesson, why: NonNullable<ReturnType<Panel['blocker']>>): HTMLElement {
    const lab = labOf(this.d.content, l.id)!;
    const p = lab.project!;
    const locked = !!this.gate || this.busy;
    const card = h('div', { class: 'ac-card ac-blocker' });
    const missing = this.ready?.earlier || [];
    if (why === 'checking') card.append(h('div', { class: 'ac-row' }, h('div', { class: 'ac-spinner sm' }), h('span', {}, tr('Checking {name}…', { name: p?.name || tr('what this lab needs') }))));
    if (why === 'needs') {
      const first = this.ready!.needs[0];
      const other = labOf(this.d.content, first.lesson.id)!;
      card.append(
        h('h3', {}, tr('First: {title}', { title: other.title })),
        h('p', {}, tr('{summary} You do it once, for all the labs that need it. It takes about {minutes} minutes, and I bring you back here afterwards.', { summary: other.summary, minutes: labState(this.d.content, other, this.d.engine.view().progress).minutes })),
        h('div', { class: 'ac-meta', title: first.why }, tr('Not done: {title}', { title: first.lesson.steps.find((x) => x.id === first.stepId)?.title || first.stepId })),
        h(
          'div',
          { class: 'ac-row' },
          h('button', { class: 'ac-btn ac-primary', disabled: locked, onclick: () => {
            this.comeBack = l.id;
            this.d.engine.start(first.lesson.id, true);
          } }, tr('Do it now')),
          h('button', { class: 'ac-btn', onclick: () => this.checkReady(l, true) }, tr('Check again')),
          h('button', { class: 'ac-btn ac-ghost', onclick: () => {
            this.ready!.goOn = true;
            this.goOnWithout.add(lab.id); // not asked again at the lab's next section
            this.renderMain(this.d.engine.view());
          } }, tr('Continue anyway')),
        ),
      );
    }
    if (why === 'noProject')
      card.append(
        h('h3', {}, tr('{name} is not in this namespace yet', { name: p.name })),
        h('p', {}, this.ready?.partial ? tr('Some of its resources are here, but the project itself is missing. I can put the project back and leave everything that exists as it is.') : tr('The lab’s first section brings it in. Do that first, or let me create it and bring you to this section.')),
        h(
          'div',
          { class: 'ac-row' },
          this.ready?.partial ? null : h('button', { class: 'ac-btn ac-primary', onclick: () => this.d.engine.start(chainOf(this.d.content, lab)[0]) }, tr('Go to the first section')),
          h('button', { class: `ac-btn${this.ready?.partial ? ' ac-primary' : ''}`, disabled: locked, onclick: () => void this.openRescue(l, false) }, this.ready?.partial ? tr('Put it back…') : tr('Catch me up…')),
        ),
      );
    if (why === 'otherProject') {
      const open = this.d.sensor.state.project;
      card.append(
        h('h3', {}, tr('Open {name}', { name: p.name })),
        h('p', { html: renderMarkdown(tr('This lab works in **{name}**, and your IDE has {project} open. From another project the lab\'s Design Model opens **empty**. If you see an empty canvas with a Save button, close it and answer **No**: saving it could replace your work.', { name: p.name, project: open ? `**${open}**` : tr('no project') })) }),
        h('div', { class: 'ac-row' }, h('button', { class: 'ac-btn ac-primary', disabled: locked, onclick: () => this.openLabProject(p.name) }, tr('Open it for me'))),
      );
    }
    if (why === 'earlier')
      card.append(
        h('h3', {}, missing.length === 1 ? tr('An earlier section is not finished') : tr('{count} earlier sections are not finished', { count: missing.length })),
        h('p', {}, tr('This section builds on them, so its steps may not work yet:')),
        h('ul', { class: 'ac-missing' }, ...missing.map((m) => h('li', {}, h('button', { class: 'ac-link', onclick: () => this.d.engine.start(m.lesson.id, true) }, m.lesson.title), h('div', { class: 'ac-meta', title: m.why }, tr('Not done: {title}', { title: m.lesson.steps.find((x) => x.id === m.stepId)?.title || m.stepId }))))),
        h(
          'div',
          { class: 'ac-row' },
          h('button', { class: 'ac-btn ac-primary', disabled: locked, onclick: () => void this.openRescue(l, false) }, tr('Catch me up…')),
          h('button', { class: 'ac-btn', onclick: () => this.d.engine.start(missing[0].lesson.id, true) }, lab.sections.includes(missing[0].lesson.id) ? tr('Go to {sectionName}', { sectionName: sectionName(this.d.content, missing[0].lesson.id) }) : tr('Go to the first one')),
          h('button', { class: 'ac-btn ac-ghost', onclick: () => {
            if (this.ready) this.ready.goOn = true;
            this.renderMain(this.d.engine.view());
          } }, tr('Continue anyway')),
        ),
      );
    return card;
  }

  private async openLabProject(name: string): Promise<void> {
    await this.projectSaved();
    const unsaved = this.d.sensor.state.project ? this.unsavedInIde() : null;
    if (unsaved) return this.d.overlay.toast(unsaved, 9000);
    this.d.openProject(this.d.sensor.state.namespace, name);
  }

  /** Can the coach finish this section? Not where a step is the learner's own assessment. */
  private canFinish(l: Lesson): boolean {
    return !!this.d.content.solutions[l.id] && !l.steps.some((s) => s.assist === 'none');
  }

  /** Show what would be written; nothing happens until the learner confirms. */
  private async openRescue(l: Lesson, finish: boolean): Promise<void> {
    const lab = labOf(this.d.content, l.id);
    if (!lab?.project || this.busy || this.gate) return;
    const s: Rescue = { title: finish ? tr('Finish “{title}” for you?', { title: l.title }) : tr('Catch up?'), lessons: [], finish, changes: [], loading: true, working: '', error: '' };
    this.rescue = s;
    this.renderMain(this.d.engine.view());
    try {
      const api = this.api(this.d.sensor.state.namespace);
      const missing = await unfinished(api, this.sectionsBefore(lab, l).filter((x) => outcomes(x).length), this.d.vars);
      const before = this.sectionsBefore(lab, l).map((x) => x.id);
      const run = withFollowers(before, missing.map((m) => m.lesson.id), this.d.content.solutions);
      s.lessons = [...run.map((id) => lessonOf(this.d.content, id)), ...(finish ? [l] : [])].filter((x) => this.canFinish(x));
      s.changes = (await preview(api, s.lessons.map((x) => this.solution(x.id)))).map((c) => ({ kind: c.kind, id: c.id, what: c.create ? 'create' : 'change' }));
      if (!s.lessons.length) s.error = tr('Nothing is missing: the earlier sections are done.');
    } catch (e) {
      s.error = tr('I could not look at the project: {message}', { message: (e as Error).message });
    }
    s.loading = false;
    if (this.rescue === s) this.renderMain(this.d.engine.view());
  }

  /** Back to the start of a section, so the learner can do it: show what that would change first. */
  private async openSetBack(l: Lesson): Promise<void> {
    const lab = labOf(this.d.content, l.id);
    if (!lab?.project || this.busy || this.gate) return;
    const s: Rescue = { title: tr('Start “{title}” over?', { title: l.title }), lessons: [], finish: false, changes: [], loading: true, working: '', error: '', back: { targets: [], later: [] } };
    this.rescue = s;
    this.renderMain(this.d.engine.view());
    try {
      const api = this.api(this.d.sensor.state.namespace);
      const chain = chainOf(this.d.content, lab);
      const at = chain.indexOf(l.id);
      const targets = startOf(chain.map((id) => this.solution(id)), at);
      for (const t of targets) {
        const now = await api.get(t.kind, t.id);
        if (!isAt(t, now)) s.changes.push({ kind: t.kind, id: t.id, what: !t.def ? 'remove' : now ? 'change' : 'create' });
      }
      const after = chain.slice(at + 1).map((id) => lessonOf(this.d.content, id)).filter((x) => outcomes(x).length);
      const open = await unfinished(api, after, this.d.vars);
      s.back = { targets, later: after.filter((x) => !open.some((o) => o.lesson === x)) };
      if (!s.changes.length) s.error = tr('There is nothing to set back: the project is where this section starts.');
    } catch (e) {
      s.error = tr('I could not look at the project: {message}', { message: (e as Error).message });
    }
    s.loading = false;
    if (this.rescue === s) this.renderMain(this.d.engine.view());
  }

  private closeRescue(): void {
    this.rescue = null;
    this.renderMain(this.d.engine.view());
  }

  private rescueCard(s: Rescue): HTMLElement {
    const p = this.projectOf(this.d.engine.view().lesson!);
    const card = h('div', { class: 'ac-card ac-rescue' }, h('h3', {}, s.title));
    if (s.loading) card.append(h('p', { class: 'ac-meta' }, tr('Looking at what is there…')));
    else if (s.lessons.length || s.changes.length) {
      if (s.back) {
        card.append(h('p', {}, tr('I will set the project back to where this section starts, so that you can do the work yourself.')));
        if (s.back.later.length) card.append(h('p', {}, tr('These later sections build on it, so their work goes back too:')), h('ul', { class: 'ac-missing' }, ...s.back.later.map((x) => h('li', {}, x.title))));
      } else card.append(h('p', {}, tr('I will bring these sections to their finished state:')), h('ul', { class: 'ac-missing' }, ...s.lessons.map((x) => h('li', {}, h('strong', {}, x.title), h('div', { class: 'ac-meta' }, this.d.content.solutions[x.id].summary)))));
      const list = (title: string, items: Rescue['changes']) =>
        items.length ? [h('p', { class: 'ac-reset-head' }, title), h('ul', { class: 'ac-reset-list' }, ...items.map((c) => h('li', {}, h('code', {}, c.id), h('span', { class: 'ac-meta' }, ` ${kindName(c.kind)}`))))] : [];
      const of = (what: string) => s.changes.filter((c) => c.what === what);
      card.append(...list(s.back ? tr('Goes back to how it was:') : tr('Changes or replaces:'), of('change')), ...list(tr('Creates:'), of('create')), ...list(tr('Deletes:'), of('remove')));
      card.append(h('p', { class: 'ac-meta' }, tr('{name} is shared by everyone in this namespace, so they see these changes too. The IDE reloads afterwards. You can undo it.', { name: p?.name })));
    }
    if (s.error) card.append(h('p', { class: 'ac-reset-error' }, s.error));
    if (s.working) {
      card.append(h('div', { class: 'ac-row' }, h('div', { class: 'ac-spinner sm' }), h('span', {}, s.working)));
      card.append(h('p', { class: 'ac-meta' }, tr('This can take a minute or two. The IDE may ask whether to reload the project: leave that question, I reload it at the end.')));
    }
    card.append(
      h(
        'div',
        { class: 'ac-row' },
        s.unsaved ? h('button', { class: 'ac-btn ac-primary', disabled: !!this.gate || !!s.working, onclick: () => void this.saveThenRescue(s) }, tr('Save and go on')) : null,
        (s.back ? s.changes.length : s.lessons.length) && !s.unsaved ? h('button', { class: 'ac-btn ac-primary', disabled: !!this.gate || s.loading || !!s.working, onclick: () => void this.runRescue(s) }, s.back ? tr('Set it back') : s.finish ? tr('Finish it for me') : tr('Catch me up')) : null,
        h('button', { class: 'ac-btn', disabled: !!s.working, onclick: () => this.closeRescue() }, tr('Cancel')),
      ),
    );
    return card;
  }

  /** Wait until the IDE is loaded again with this project open. */
  private async waitForProject(name: string, ms = 45000): Promise<boolean> {
    const end = Date.now() + ms;
    await sleep(1500);
    while (Date.now() < end) {
      const s = this.d.sensor.state;
      if (s.frame === 'ready' && s.project === name) {
        await sleep(1500);
        return true;
      }
      await sleep(300);
    }
    return false;
  }

  /** Are all unsaved edits in editors of this project, so that saving them is safe? (The IDE repairs a Design Model itself as it opens one.) */
  private canSaveOpen(project: string): boolean {
    const s = this.d.sensor.state;
    return !s.modals.length && s.project === project && !!s.unsaved.length && s.unsaved.every((u) => u.includes('/'));
  }

  private async saveThenRescue(s: Rescue): Promise<void> {
    if (s.working || this.busy || this.gate) return;
    this.busy = true;
    let error = '';
    for (const key of [...this.d.sensor.state.unsaved]) {
      s.working = tr('Saving {split}…', { split: key.split('/').pop() });
      this.renderMain(this.d.engine.view());
      const i = key.indexOf('/');
      let r = await this.d.actuator.run({ type: 'openResource', resource: key.slice(0, i), id: key.slice(i + 1) });
      if (r.ok) r = await this.d.actuator.run({ type: 'click', target: 'pane.save' });
      if (!r.ok) error = tr('I could not save {split}: {error}. Nothing was changed.', { split: key.split('/').pop(), error: r.error });
      if (error) break;
    }
    await sleep(600);
    s.working = '';
    s.unsaved = false;
    this.busy = false;
    if (error) s.error = error;
    else return this.runRescue(s);
    this.renderMain(this.d.engine.view());
  }

  private async runRescue(s: Rescue): Promise<void> {
    const l = this.d.engine.view().lesson;
    const project = l && this.projectOf(l);
    if (!l || !project || s.working || this.busy || this.gate) return;
    const ns = this.d.sensor.state.namespace;
    await this.projectSaved();
    const unsaved = this.d.sensor.state.project ? this.unsavedInIde() : null;
    if (unsaved) {
      s.error = tr('Nothing was changed. {unsaved}', { unsaved });
      s.unsaved = this.canSaveOpen(project.name);
      return this.renderMain(this.d.engine.view());
    }
    this.busy = true;
    s.error = '';
    s.unsaved = false;
    const say = (text: string) => {
      s.working = text;
      this.renderMain(this.d.engine.view());
    };
    const api = this.api(ns);
    const written: Written[] = [];
    let failed = '';
    try {
      if (s.back) {
        say(tr('Setting the project back…'));
        await setBack(api, s.back.targets, written, project.name);
      }
      for (const x of s.lessons) {
        say(tr('Working on {title}…', { title: x.title }));
        await applySolution(api, this.solution(x.id), written, project.name);
      }
      say(tr('Checking the result…'));
      const still = await unfinished(api, s.lessons, this.d.vars);
      if (still.length) failed = tr('Some of it is still not right: {list}.', { list: still.map((x) => `${x.lesson.title}, “${x.lesson.steps.find((y) => y.id === x.stepId)?.title}”`).join('; ') });
    } catch (e) {
      failed = tr('I had to stop: {message}', { message: (e as Error).message });
    }
    await sealWritten(api, written).catch(() => undefined);
    for (const w of written) this.d.coach.recordAction({ op: !w.before ? 'create' : w.after === '' ? 'delete' : 'update', kind: w.kind, resourceId: w.id, summary: s.back ? `Start this section over: ${l.id}` : `${s.finish ? 'Finish this section' : 'Catch me up'}: ${s.lessons.map((x) => x.id).join(', ')}`, status: 'applied' });
    const sections = chainOf(this.d.content, labOf(this.d.content, l.id)!);
    const from = s.finish || s.back ? this.d.engine.view().index : -1;
    // Work that was taken back is no longer done.
    const progress = s.back && !failed ? this.d.engine.restartSections(sections.slice(sections.indexOf(l.id))) : undefined;
    const text = s.back ? tr('I set {section} back to its start.', { section: sectionName(this.d.content, l.id) }) : tr('I finished {sections} for you.', { sections: s.lessons.map((x) => `“${x.title}”`).join(', ') });
    this.rescued = written.length ? { ns, project: project.name, lessonId: l.id, from, text, written, progress } : this.rescued;
    invalidateResources();
    say(tr('Reloading the IDE…'));
    this.d.openProject(ns, project.name);
    const back = await this.waitForProject(project.name);
    const open = s.lessons.length ? this.d.content.solutions[s.lessons[s.lessons.length - 1].id].open : undefined;
    if (back && open) await this.d.actuator.run({ type: 'openResource', resource: open.kind, id: open.id });
    this.busy = false;
    this.rescue = null;
    if (s.finish && !failed) {
      this.d.engine.track('skip');
      this.d.engine.goTo(l.steps.length - 1);
    }
    if (s.back && !failed) {
      this.prior = { lessonId: l.id, found: false };
      this.d.engine.start(l.id, true);
    }
    this.checkReady(l, true);
    this.renderMain(this.d.engine.view());
    this.renderChatAvailability();
    this.d.overlay.toast(failed || (back ? (s.back ? tr('The project is back at the start of this section. Now it is yours to do.') : tr('Done. Have a look at what changed, then go on.')) : tr('Done, but the IDE did not open {name} again. Open it from the Projects menu.', { name: project.name })), failed ? 12000 : 6000);
  }

  private async undoRescue(): Promise<void> {
    const r = this.rescued;
    if (!r || this.busy || this.gate) return;
    if (this.d.sensor.state.namespace !== r.ns) return this.d.overlay.toast(tr('That was done in {ns}. Switch there to undo it.', { ns: r.ns }));
    const unsaved = this.unsavedInIde();
    if (unsaved) return this.d.overlay.toast(unsaved, 9000);
    this.busy = true;
    this.renderMain(this.d.engine.view());
    let left: string[];
    try {
      left = await undoSolution(this.api(r.ns), r.written);
      await listInProject(this.api(r.ns), r.project, r.written.filter((w) => w.before)); // what had been deleted left the project's list too
      if (r.progress) this.d.engine.restoreSections(r.progress);
    } catch (e) {
      left = [(e as Error).message];
    }
    this.rescued = null;
    invalidateResources();
    this.d.openProject(r.ns, r.project);
    await this.waitForProject(r.project);
    this.busy = false;
    const l = this.d.engine.view().lesson;
    if (l && l.id === r.lessonId && r.from >= 0) this.d.engine.goTo(r.from); // back to the step the learner was on
    if (l) this.checkReady(l, true);
    this.renderMain(this.d.engine.view());
    this.renderChatAvailability();
    this.d.overlay.toast(left.length ? tr('Undone, except {left}: changed since, so I left it alone.', { left: left.join(', ') }) : tr('Undone. Everything is as it was before.'), 8000);
  }

  /** Below a section: "Finish this section for me", and Undo after a rescue. */
  private rescueFoot(l: Lesson, more: Node[] = []): HTMLElement | null {
    const links: Node[] = [];
    if (this.canFinish(l) && this.d.engine.view().index < l.steps.length) links.push(h('button', { class: 'ac-link', disabled: this.busy || !!this.gate, onclick: () => void this.openRescue(l, true) }, tr('Finish this section for me…')));
    const how = this.redoOf(l);
    if (how === 'setBack' || how === 'startOver') links.push(h('button', { class: 'ac-link', disabled: this.busy || !!this.gate, onclick: () => this.redo(l) }, how === 'setBack' ? tr('Start this section over…') : tr('Start this lab over…')));
    // Only in the lab it was done in: "section 1" means nothing in another lab.
    if (this.rescued && labOf(this.d.content, this.rescued.lessonId)?.id === labOf(this.d.content, l.id)?.id) links.push(h('span', {}, `${this.rescued.text} `, h('button', { class: 'ac-link', disabled: this.busy || !!this.gate, onclick: () => void this.undoRescue() }, tr('Undo'))));
    links.push(...more);
    return links.length ? h('div', { class: 'ac-foot ac-rescue-foot' }, ...links) : null;
  }

  // ----- start a lab over: its project goes, so the import is there to do again -----

  private async openStartOver(lab: Lab): Promise<void> {
    if (this.busy || this.gate) return;
    const s: NonNullable<Panel['over']> = { lab, ns: this.d.sensor.state.namespace, project: null, loading: true, working: false, error: '' };
    this.over = s;
    this.renderMain(this.d.engine.view());
    try {
      s.project = await this.findProject(s.ns, lab);
      if (s.project) s.project.checked = true;
      else s.error = tr('{name} is not in this namespace, so there is nothing to remove. Start with the first section.', { name: lab.project?.name });
    } catch (e) {
      s.error = tr('I could not look at the project: {message}', { message: (e as Error).message });
    }
    s.loading = false;
    if (this.over === s) this.renderMain(this.d.engine.view());
  }

  private overCard(s: NonNullable<Panel['over']>): HTMLElement {
    const t = s.project;
    const card = h('div', { class: 'ac-card ac-reset-all' }, h('h3', {}, tr('Start {name} over?', { name: s.lab.project!.name })));
    if (s.loading) card.append(h('p', { class: 'ac-meta' }, tr('Looking at what is there…')));
    const locked = () => !!this.gate || s.loading || s.working || !t || t.typed.trim() !== t.name;
    const go = h('button', { class: 'ac-btn ac-danger', disabled: locked(), onclick: () => void this.startOver() }, s.working ? tr('Removing… (about a minute)') : tr('Remove the project and start over')) as HTMLButtonElement;
    if (t) card.append(h('p', {}, tr('The first section brings in {name}. To do that yourself, the project has to go first. Your progress in the labs that use it goes back to the start.', { name: t.name })), ...this.removalDetails(t, s.working, () => (go.disabled = locked())));
    if (s.error) card.append(h('p', { class: 'ac-reset-error' }, s.error));
    card.append(
      h('div', { class: 'ac-row' }, t ? go : null, h('button', { class: 'ac-btn', disabled: s.working, onclick: () => {
        this.over = null;
        this.renderMain(this.d.engine.view());
      } }, tr('Cancel'))),
    );
    return card;
  }

  private async startOver(): Promise<void> {
    const s = this.over;
    const t = s?.project;
    if (!s || !t || s.working || this.busy || this.gate || t.typed.trim() !== t.name) return;
    // Everything was listed for one namespace; deleting by name in another would hit different resources.
    if (this.d.sensor.state.namespace !== s.ns) s.error = tr('Nothing was removed: the IDE is no longer in {ns}.', { ns: s.ns });
    else s.error = this.unsavedInIde() || '';
    if (s.error) return this.renderMain(this.d.engine.view());
    s.working = true;
    this.renderMain(this.d.engine.view());
    let left: string[];
    try {
      left = await this.removeTutorial(t, s.ns);
    } catch (e) {
      left = [`${t.name} (${(e as Error).message})`];
    }
    invalidateResources();
    this.rescued = null; // its resources are gone: there is nothing left to undo
    // The IDE still holds the deleted project: load it afresh rather than let it save its old copy.
    this.d.reloadIde();
    s.working = false;
    if (left.length) {
      s.error = tr('Not everything could be removed: {left}.', { left: left.join(', ') });
      s.project = null;
      return this.renderMain(this.d.engine.view());
    }
    this.over = null;
    const chain = chainOf(this.d.content, s.lab);
    this.d.engine.restartSections(chain);
    this.ready = null; // look again: the project is gone
    this.prior = { lessonId: chain[0], found: false };
    this.d.engine.start(chain[0], true);
    this.mainEl.scrollTop = 0;
    this.d.overlay.toast(tr('{name} is removed. The first section brings it back.', { name: t.name }), 8000);
  }

  /** Author tools (?author=1): record a task in the IDE and get anchors plus a section skeleton as YAML. */
  private recorderCard(): HTMLElement | null {
    const r = this.d.recorder;
    if (!AUTHOR_MODE || !r) return null;
    const card = h('div', { class: 'ac-card ac-author' }, h('h3', {}, 'Lab recorder'));
    if (r.recording) {
      card.append(
        h('p', {}, `Recording: ${r.actions.length} action${r.actions.length === 1 ? '' : 's'}. Do the task in the IDE, then stop.`),
        h('ol', { class: 'ac-rec-list' }, ...r.actions.slice(-6).map((a) => h('li', {}, `${a.kind === 'fill' ? tr('Fill {anchor} = {value}', { anchor: a.anchor, value: a.value }) : tr('Click {anchor}', { anchor: a.anchor })}${a.outcome.length ? ` → ${a.outcome.map((o) => Object.entries(o)[0].join(' ')).join(', ')}` : ''}`))),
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
          h('button', { class: 'ac-btn ac-primary', onclick: () => void navigator.clipboard.writeText(yaml).then(() => this.d.overlay.toast(tr('Copied the YAML'))) }, 'Copy YAML'),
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

  // ----- home: the start courses, a category per training path, then the tutorials and the videos -----

  private initialPath(): string | null {
    const known = (id: string | null) => !!id && this.d.content.paths.some((p) => p.id === id);
    const asked = new URLSearchParams(location.search).get('path');
    if (known(asked)) localStorage.setItem(PATH_KEY, asked!);
    const kept = localStorage.getItem(PATH_KEY);
    return known(kept) ? kept : null;
  }

  private path(): Path | null {
    return this.d.content.paths.find((p) => p.id === this.pathId) || null;
  }

  /** The learner's path: its category opens first, and Continue follows its order. */
  private setPath(id: string): void {
    this.pathId = id;
    localStorage.setItem(PATH_KEY, id);
    this.saveShown(this.shownPaths().filter((x) => x !== id));
    if (this.subEl) this.subEl.textContent = this.subtitle();
  }

  /** "Make this my path" (also used by the demo drivers). */
  choosePath(id: string): void {
    this.setPath(id);
    this.catOpen.clear();
    this.courseOpen.clear();
    this.openUnit = null;
    this.renderMain(this.d.engine.view());
  }

  /** The other paths the learner chose to see besides their own (everyone takes one path; the others are optional). */
  private shownPaths(): string[] {
    let ids: unknown = [];
    try {
      ids = JSON.parse(localStorage.getItem(SHOWN_KEY) || '[]');
    } catch {
      ids = [];
    }
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id !== this.pathId && this.d.content.paths.some((p) => p.id === id)) : [];
  }

  private saveShown(ids: string[]): void {
    localStorage.setItem(SHOWN_KEY, JSON.stringify([...new Set(ids)]));
  }

  /** Bring another path back onto the home screen (open, so the learner sees what came), or put it away again. */
  private showPath(id: string, on: boolean): void {
    this.saveShown(on ? [...this.shownPaths(), id] : this.shownPaths().filter((x) => x !== id));
    this.catOpen.set(`path:${id}`, on);
    if (on) this.catOpen.set('others', false);
    this.renderMain(this.d.engine.view());
  }

  /** A learner without a path who starts a section that only one path has (GenAI Builder, Client Layouts...): that is their path. */
  private notePath(lessonId: string): void {
    if (this.pathId) return;
    const c = this.d.content;
    const units = unitsOf(c, lessonId);
    const owners = c.paths.filter((p) => pathUnits(c, p).some((u) => units.includes(u)));
    if (owners.length === 1) this.setPath(owners[0].id);
  }

  private homeName(): string {
    return tr('All courses');
  }

  /** The unit a section is shown in: the one it was opened from, else the first that has it in the learner's path, else the first. */
  private unitFor(lessonId: string): Unit | null {
    const c = this.d.content;
    const units = unitsOf(c, lessonId);
    const ctx = units.find((u) => u.id === this.unitCtx);
    if (ctx) return ctx;
    const path = this.path();
    const mine = path ? pathUnits(c, path) : [];
    return units.find((u) => mine.includes(u)) || units[0] || null;
  }

  /** Start a section of a unit, and remember the unit (a lecture can be in two). */
  /** A gate (sign-in, namespace) blocks starting lab work; a video plays without the IDE. */
  private blocks(id: string): boolean {
    return !!this.gate && lessonOf(this.d.content, id).kind !== 'video';
  }

  private startIn(unit: Unit, id: string, again = false): void {
    this.unitCtx = unit.id;
    this.d.engine.start(id, again);
  }

  /** The unit Continue opens: the one worked in last, else the next of the learner's path, else the next start course. */
  private focusUnit(v: EngineView, path: Path | null): Unit | null {
    const c = this.d.content;
    if (path) return pathNext(c, path, v.progress);
    const start = c.start.flatMap((id) => c.courses.find((x) => x.id === id)?.units || []);
    return currentUnit(c, v.progress) || start.find((u) => !unitState(c, u, v.progress).finished) || null;
  }

  private homeView(v: EngineView): HTMLElement {
    const c = this.d.content;
    const wrap = h('div', { class: 'ac-home' });
    const rec = this.recorderCard();
    if (rec) wrap.append(rec);
    const path = this.path();
    const unit = this.focusUnit(v, path);
    const next = unit && nextIn(c, unit, v.progress);
    if (!Object.keys(v.progress).length)
      wrap.append(h('div', { class: 'ac-intro', html: renderMarkdown(tr('Learn Vantiq by building real things in this IDE: each lab points at the control to use and checks your work as you go. Start with **Getting started**, then open your training path below.')) }));
    if (unit && next) wrap.append(this.continueCard(v, unit, next));
    else if (path) wrap.append(h('div', { class: 'ac-card ac-continue ac-done' }, h('h3', {}, tr('Path complete ✓')), h('p', {}, tr('You finished every lab of the {title} path. The tutorials below are there when you want more.', { title: path.title }))));
    else wrap.append(h('div', { class: 'ac-intro' }, tr('Open your training path below and start its first lesson.')));
    const list = h('div', {});
    const draw = () => list.replaceChildren(...(this.filter.trim() ? this.found(v, unit) : this.categories(v, path, unit)));
    const box = h('input', { type: 'search', class: 'ac-find', placeholder: tr('Find a course, lesson, lab or video…'), 'aria-label': tr('Find a course, lesson, lab or video'), value: this.filter }) as HTMLInputElement;
    box.addEventListener('input', () => {
      this.filter = box.value;
      draw();
    });
    draw();
    wrap.append(box, list, ...this.homeLinks(v));
    return wrap;
  }

  /** The title of an item of a unit: its lecture's title (LearnDash's), or the section's. */
  private itemTitle(unit: Unit, id: string): string {
    return unit.topics.find((t) => t.kind === 'video' && t.section === id)?.title || lessonOf(this.d.content, id).title;
  }

  /** The one big button of the home screen: where the learner left off, or what comes next. */
  private continueCard(v: EngineView, unit: Unit, next: string): HTMLElement {
    const c = this.d.content;
    const s = unitState(c, unit, v.progress);
    const course = courseOf(c, unit);
    const lab = labOf(c, next);
    const isVideo = lessonOf(c, next).kind === 'video';
    const labs = unit.topics.filter((t) => t.kind === 'lab').length;
    const videos = unit.topics.filter((t) => t.kind === 'video').length;
    const what = [
      videos ? (videos === 1 ? tr('1 video') : tr('{n} videos', { n: videos })) : '',
      labs ? (labs === 1 ? tr('1 lab') : tr('{n} labs', { n: labs })) : '',
      hours(s.minutes),
    ]
      .filter(Boolean)
      .join(' · ');
    return h(
      'div',
      { class: 'ac-card ac-continue' },
      h('div', { class: 'ac-kicker' }, s.started ? tr('Pick up where you left off') : tr('Up next')),
      h('h3', {}, s.started ? this.itemTitle(unit, next) : unit.title),
      h('div', { class: 'ac-meta' }, s.started ? [course.title, unit.title !== course.title ? unit.title : '', lab && !isVideo && lab.title !== unit.title ? lab.title : ''].filter(Boolean).join(' · ') : `${course.title} · ${what}`),
      h('div', { class: 'ac-row' }, h('button', { class: 'ac-btn ac-primary', disabled: this.blocks(next), onclick: () => this.startIn(unit, next) }, s.started ? tr('Resume') : isVideo ? tr('Watch') : tr('Start'))),
    );
  }

  /** The start courses (Getting started, the OpenAI key), a category per training path, then the courses of no path by group (Tutorials). */
  private categories(v: EngineView, path: Path | null, focus: Unit | null): HTMLElement[] {
    const c = this.d.content;
    const start = new Set(c.start);
    const out: HTMLElement[] = [this.startCategory(v, focus)];
    const pathCat = (p: Path, shown: boolean) => this.category(`path:${p.id}`, p.title, p.courses.filter((id) => !start.has(id)), v, focus, p, p.id === path?.id, shown);
    // A learner follows one path. Without one they see all five and pick; with one, only theirs and the ones they brought back.
    const shown = path ? this.shownPaths() : [];
    if (!path) {
      out.push(h('div', { class: 'ac-cat-hint', html: renderMarkdown(tr('**Pick your training path.** Open one and choose *Make this my path*: the other paths then move out of the way, and you can bring any of them back.')) }));
      for (const p of c.paths) out.push(pathCat(p, false));
    } else {
      out.push(pathCat(path, false));
      for (const p of c.paths) if (shown.includes(p.id)) out.push(pathCat(p, true));
    }
    const placed = new Set([...c.start, ...c.paths.flatMap((p) => p.courses)]);
    const groups = new Map<string, string[]>();
    for (const course of c.courses) if (!placed.has(course.id)) groups.set(course.group || 'More', [...(groups.get(course.group || 'More') || []), course.id]);
    for (const [g, ids] of groups) out.push(this.category(`group:${g}`, g, ids, v, focus, null, false, false));
    const hidden = path ? c.paths.filter((p) => p.id !== path.id && !shown.includes(p.id)) : [];
    if (path && hidden.length) out.push(this.otherPaths(hidden, path, v));
    return out;
  }

  /** Getting started: the lessons of the start courses (the IDE tour, agentic coding, the OpenAI key) under one heading, open while Continue points into it. */
  private startCategory(v: EngineView, focus: Unit | null): HTMLElement {
    const c = this.d.content;
    const units = c.start.flatMap((id) => c.courses.find((x) => x.id === id)?.units || []);
    const states = units.map((u) => unitState(c, u, v.progress));
    const done = states.filter((x) => x.finished).length;
    const open = this.catOpen.get('start') ?? (!!focus && units.includes(focus));
    const block = h(
      'section',
      { class: `ac-cat ac-start${open ? ' open' : ''}` },
      h(
        'button',
        {
          class: 'ac-cat-head',
          'aria-expanded': String(open),
          onclick: () => {
            this.catOpen.set('start', !open);
            this.renderMain(this.d.engine.view());
          },
        },
        h('span', { class: 'ac-chev' }, open ? '▾' : '▸'),
        h('span', { class: 'ac-grow' }, tr('Getting started')),
        h('span', { class: 'ac-meta' }, done === units.length ? tr('Done') : done ? tr('{done} of {count} lessons done', { done, count: units.length }) : tr('{count} lessons · {hours}', { count: units.length, hours: hours(states.reduce((n, x) => n + x.minutes, 0)) })),
      ),
    );
    if (open) block.append(h('ul', { class: 'ac-labs' }, ...units.map((u) => this.unitRow(u, v, u === focus))));
    return block;
  }

  /** The paths the learner does not follow, folded into one row: each can be shown again, or become their path. */
  private otherPaths(hidden: Path[], path: Path, v: EngineView): HTMLElement {
    const c = this.d.content;
    const open = this.catOpen.get('others') ?? false;
    const mine = new Set(pathUnits(c, path));
    const worked = (p: Path) => pathUnits(c, p).some((u) => !mine.has(u) && unitState(c, u, v.progress).started);
    const block = h(
      'section',
      { class: `ac-cat ac-others${open ? ' open' : ''}` },
      h(
        'button',
        {
          class: 'ac-cat-head',
          'aria-expanded': String(open),
          onclick: () => {
            this.catOpen.set('others', !open);
            this.renderMain(this.d.engine.view());
          },
        },
        h('span', { class: 'ac-chev' }, open ? '▾' : '▸'),
        h('span', { class: 'ac-grow' }, tr('Other training paths')),
        h('span', { class: 'ac-meta' }, tr('{count} hidden', { count: hidden.length })),
      ),
    );
    if (open)
      block.append(
        h('p', { class: 'ac-cat-sum' }, tr('You follow {title}. The other paths are optional: show one here when you want it.', { title: path.title })),
        h(
          'ul',
          { class: 'ac-others-list' },
          ...hidden.map((p) =>
            h(
              'li',
              {},
              h('div', { class: 'ac-grow' }, h('div', { class: 'ac-other-title' }, p.title, worked(p) ? h('span', { class: 'ac-pill' }, tr('Started')) : null), h('div', { class: 'ac-meta' }, p.summary)),
              h('div', { class: 'ac-other-acts' }, h('button', { class: 'ac-link', onclick: () => this.showPath(p.id, true) }, tr('Show')), h('button', { class: 'ac-link', onclick: () => this.choosePath(p.id) }, tr('Make it my path'))),
            ),
          ),
        ),
      );
    return block;
  }

  /** A category: a heading that folds its courses. Open at first: the learner's path, or the one with the unit they work in. */
  private category(key: string, title: string, ids: string[], v: EngineView, focus: Unit | null, p: Path | null, mine: boolean, shown: boolean): HTMLElement {
    const c = this.d.content;
    const units = [...new Set(ids.flatMap((id) => c.courses.find((x) => x.id === id)?.units || []))];
    const states = units.map((u) => unitState(c, u, v.progress));
    const done = states.filter((x) => x.finished).length;
    const open = this.catOpen.get(key) ?? (mine || (!p && !!focus && units.includes(focus)));
    const block = h(
      'section',
      { class: `ac-cat${open ? ' open' : ''}${mine ? ' mine' : ''}` },
      h(
        'button',
        {
          class: 'ac-cat-head',
          'aria-expanded': String(open),
          onclick: () => {
            this.catOpen.set(key, !open);
            this.renderMain(this.d.engine.view());
          },
        },
        h('span', { class: 'ac-chev' }, open ? '▾' : '▸'),
        h('span', { class: 'ac-grow' }, title, mine ? h('span', { class: 'ac-pill' }, tr('Your path')) : null),
        h('span', { class: 'ac-meta' }, done ? tr('{done} of {count} lessons done', { done, count: units.length }) : ids.length === 1 ? tr('1 course · {hours}', { hours: hours(states.reduce((n, x) => n + x.minutes, 0)) }) : tr('{count} courses · {hours}', { count: ids.length, hours: hours(states.reduce((n, x) => n + x.minutes, 0)) })),
      ),
    );
    if (open) {
      if (p) block.append(h('p', { class: 'ac-cat-sum' }, p.summary));
      block.append(h('ol', { class: 'ac-route' }, ...ids.map((id, i) => this.courseRow(id, v, p ? i + 1 : 0, focus))));
      if (p && !mine)
        block.append(
          h(
            'div',
            { class: 'ac-cat-acts' },
            h('button', { class: 'ac-link', onclick: () => this.choosePath(p.id) }, tr('Make this my path')),
            shown ? h('button', { class: 'ac-link', onclick: () => this.showPath(p.id, false) }, tr('Hide this path')) : null,
          ),
        );
    }
    return block;
  }

  /** Looking for something: the courses it occurs in, open, with the units it occurs in (or all, when the course itself matches). */
  private found(v: EngineView, focus: Unit | null): HTMLElement[] {
    const c = this.d.content;
    const find = this.filter.trim().toLowerCase();
    const hit = (text?: string) => !!text && text.toLowerCase().includes(find);
    const inLab = (id?: string) => {
      const lab = c.labs.find((l) => l.id === id);
      return !!lab && (hit(lab.title) || hit(lab.summary) || lab.sections.some((s) => hit(lessonOf(c, s).title) || hit(lessonOf(c, s).summary)));
    };
    const blocks: HTMLElement[] = [];
    let group = '';
    let ol: HTMLElement | null = null;
    for (const course of c.courses) {
      const units = course.units.filter((u) => hit(course.title) || hit(u.title) || u.topics.some((t) => hit(t.title) || (t.kind === 'lab' && inLab(t.lab))));
      if (!units.length) continue;
      if (!ol || (course.group && course.group !== group)) {
        if (course.group && course.group !== group) blocks.push(h('div', { class: 'ac-group' }, (group = course.group)));
        blocks.push((ol = h('ol', { class: 'ac-route' })));
      }
      ol.append(this.courseRow(course.id, v, 0, focus, units));
    }
    return blocks.length ? blocks : [h('p', { class: 'ac-meta' }, tr('Nothing found. Ask the coach below what covers it.'))];
  }

  /** Reset all labs, once there is something to reset. */
  private homeLinks(v: EngineView): HTMLElement[] {
    if (this.resetAllState) return [this.resetAllCard()];
    return Object.keys(v.progress).length ? [h('div', { class: 'ac-home-links' }, h('button', { class: 'ac-link', disabled: !!this.gate, onclick: () => void this.openResetAll() }, tr('Reset all labs…')))] : [];
  }

  /**
   * A course: a row that unfolds its units. Open at first: the one with the unit that comes next. `no` numbers the
   * courses of a path (0: not numbered); `found` lists only these units, unfolded (a search).
   */
  private courseRow(id: string, v: EngineView, no: number, focus: Unit | null, found?: Unit[]): HTMLElement {
    const c = this.d.content;
    const course = c.courses.find((x) => x.id === id)!;
    const units = found || course.units;
    const states = units.map((u) => unitState(c, u, v.progress));
    const done = states.filter((x) => x.finished).length;
    const all = done === units.length;
    const here = !!focus && units.includes(focus);
    const open = !!found || (this.courseOpen.get(id) ?? here);
    const mark = h('span', { class: `ac-sec-no${all ? ' done' : here ? ' now' : ''}${no ? '' : ' ring'}` }, all ? '✓' : no ? String(no) : '');
    const meta = all ? tr('Done') : states.some((x) => x.started) ? tr('{done} of {count} done', { done, count: units.length }) : hours(states.reduce((n, x) => n + x.minutes, 0));
    const li = h(
      'li',
      { class: `ac-course-item${open ? ' open' : ''}` },
      h(
        'button',
        {
          class: 'ac-course',
          'aria-expanded': String(open),
          onclick: () => {
            this.courseOpen.set(id, !open);
            this.renderMain(this.d.engine.view());
          },
        },
        mark,
        h('span', { class: 'ac-grow' }, course.title),
        h('span', { class: 'ac-meta' }, meta),
        h('span', { class: 'ac-chev' }, open ? '▾' : '▸'),
      ),
    );
    if (open) li.append(h('ul', { class: 'ac-labs' }, ...units.map((u) => this.unitRow(u, v, u === focus))));
    return li;
  }

  /** A unit (a LearnDash lesson): one line (done or not, title, time) that unfolds into its topics and its Start button. */
  private unitRow(unit: Unit, v: EngineView, isFocus: boolean): HTMLElement {
    const c = this.d.content;
    const s = unitState(c, unit, v.progress);
    const next = nextIn(c, unit, v.progress);
    const open = this.openUnit === unit.id;
    const lectures = !unit.topics.some((t) => t.kind === 'lab');
    const icon = h('span', { class: `ac-dot${s.finished ? ' done' : lectures ? ' play' : s.started ? ' part' : ''}`, 'aria-hidden': 'true' }, s.finished ? '✓' : lectures ? '▶' : '');
    const li = h(
      'li',
      { class: `ac-labrow${open ? ' open' : ''}${isFocus ? ' next' : ''}`, 'data-unit': unit.id },
      h(
        'button',
        {
          class: 'ac-labrow-head',
          'aria-expanded': String(open),
          title: s.finished ? tr('Done') : undefined,
          onclick: () => {
            this.openUnit = open ? null : unit.id;
            this.renderMain(this.d.engine.view());
          },
        },
        icon,
        h('span', { class: 'ac-grow' }, unit.title),
        h('span', { class: 'ac-meta' }, s.finished ? '' : s.started && !lectures ? tr('{done} of {total}', { done: s.done, total: s.total }) : hours(s.minutes)),
      ),
    );
    if (open) {
      const labs = unit.topics.filter((t) => t.kind === 'lab').map((t) => c.labs.find((l) => l.id === t.lab)!);
      li.append(
        h(
          'div',
          { class: 'ac-labrow-body' },
          this.unitOutline(unit, unitItems(c, unit), v),
          ...labs.filter((l) => l.links?.length).map((l) => this.portalLinks(l)),
          next ? h('div', { class: 'ac-row' }, h('button', { class: 'ac-btn ac-primary', disabled: this.blocks(next), onclick: () => this.startIn(unit, next) }, lectures ? tr('Watch') : s.started ? tr('Resume') : tr('Start'))) : null,
        ),
      );
    }
    return li;
  }

  /** Width via CSSOM: the page CSP forbids inline style attributes. */
  private bar(part: number): HTMLElement {
    const bar = h('div', { class: 'ac-bar' });
    bar.style.width = `${Math.round(Math.min(1, part) * 100)}%`;
    return h('div', { class: 'ac-progress' }, bar);
  }

  /** The lab's page on the Vantiq course portal. */
  private portalLinks(lab: Lab): HTMLElement {
    return h('div', { class: 'ac-portal' }, h('div', { class: 'ac-meta' }, tr('On the Vantiq course portal:')), ...(lab.links || []).map((x) => h('a', { href: x.url, target: '_blank', rel: 'noopener' }, `${x.title} ↗`)));
  }

  /** A video of a unit as a row: it starts at once, with the player open. */
  private videoRow(unit: Unit, id: string, title: string, v: EngineView, walkthrough = false): HTMLElement {
    const done = !!v.progress[id]?.done;
    const video = lessonOf(this.d.content, id).steps[0].video!;
    return h(
      'li',
      {},
      h(
        'button',
        {
          class: `ac-sec${walkthrough ? ' ac-walk' : ''}`,
          title: walkthrough ? tr('Optional: a recording of the lab being done') : undefined,
          onclick: () => {
            this.startIn(unit, id);
            this.d.player.open(video, () => this.d.engine.watched(video.id));
          },
        },
        h('span', { class: `ac-sec-no play${done ? ' done' : ''}` }, done ? '✓' : '▶'),
        h('span', { class: 'ac-grow' }, title),
        h('span', { class: 'ac-meta' }, clock(video.seconds)),
      ),
    );
  }

  /**
   * The topics of a unit as rows, limited to `ids`: lectures (▶, they play), and labs (their title, then the recordings of
   * the lab being done and its sections, which start, or start over once done).
   */
  private unitOutline(unit: Unit, ids: string[], v: EngineView): HTMLElement {
    const c = this.d.content;
    const list = h('ul', { class: 'ac-outline' });
    for (const t of unit.topics) {
      if (t.kind === 'video') {
        if (t.section && ids.includes(t.section)) list.append(this.videoRow(unit, t.section, t.title, v));
        continue;
      }
      const lab = c.labs.find((l) => l.id === t.lab);
      if (!lab) continue;
      const mine = [...(lab.walkthrough || []), ...lab.sections].filter((id) => ids.includes(id));
      if (!mine.length) continue;
      if (lab.title !== unit.title) list.append(h('li', { class: 'ac-topic-lab' }, h('span', { class: 'ac-kicker' }, tr('Lab')), h('span', {}, lab.title)));
      for (const id of mine) {
        const l = lessonOf(c, id);
        if (lab.walkthrough?.includes(id)) {
          list.append(this.videoRow(unit, id, l.title, v, true));
          continue;
        }
        const p = v.progress[id];
        const no = h('span', { class: `ac-sec-no${p?.done ? ' done' : ''}` }, p?.done ? '✓' : String(lab.sections.indexOf(id) + 1));
        const meta = h('span', { class: 'ac-meta' }, p && begun(p) ? tr('Step {n} of {count}', { n: Math.min(p.step + 1, l.steps.length), count: l.steps.length }) : tr('{minutes} min', { minutes: l.minutes }));
        list.append(
          p?.done
            ? h('li', { class: 'ac-sec' }, no, h('span', { class: 'ac-grow' }, l.title), h('button', { class: 'ac-link', disabled: !!this.gate, title: tr('Start “{title}” from its first step', { title: l.title }), onclick: () => {
                this.prior = null; // look again whether its work is there
                this.startIn(unit, id, true);
              } }, tr('Do again')))
            : h('li', {}, h('button', { class: 'ac-sec', disabled: !!this.gate, title: l.summary, onclick: () => this.startIn(unit, id) }, no, h('span', { class: 'ac-grow' }, l.title), meta)),
        );
      }
    }
    return list;
  }

  // ----- reset all labs -----

  private resetAllCard(): HTMLElement {
    const s = this.resetAllState;
    if (!s) return h('div', {});
    const locked = !!this.gate || s.loading || s.working;
    const count = Object.keys(this.d.engine.view().progress).length;
    const card = h('div', { class: 'ac-card ac-reset-all' }, h('h3', {}, tr('Reset all labs?')));
    card.append(
      h(
        'p',
        {},
        count === 1
          ? tr('Your progress in 1 section goes back to the start, in every browser you use.')
          : tr('Your progress in {count} sections goes back to the start, in every browser you use.', { count }),
      ),
    );
    if (s.loading) card.append(h('p', { class: 'ac-meta' }, tr('Looking for what the labs created…')));
    else if (s.items.length) {
      const group = (title: string, items: ResetAll['items']) => {
        if (!items.length) return;
        card.append(h('p', { class: 'ac-reset-head' }, title));
        for (const it of items) {
          const box = h('input', { type: 'checkbox', checked: it.checked, disabled: s.working, onchange: (e: Event) => (it.checked = (e.target as HTMLInputElement).checked) });
          card.append(h('label', { class: 'ac-reset-item' }, box, h('span', {}, h('code', {}, it.id), h('span', { class: 'ac-meta' }, ` ${kindName(it.kind)}`))));
        }
      };
      group(tr('Also delete what you created:'), s.items.filter((i) => i.own));
      // With the whole tutorial ticked, its resources are covered by that.
      group(tr('Shared by everyone in this namespace. Delete only if nobody else needs them:'), s.items.filter((i) => !i.own && !s.projects.some((t) => t.checked && i.id.startsWith(`${t.pkg}.`))));
    }
    const going = s.projects.filter((t) => t.checked);
    const ready = () => going.every((t) => t.typed.trim() === t.name);
    const go = h('button', { class: 'ac-btn ac-danger', disabled: locked || !ready(), onclick: () => void this.resetAll() }, s.working ? tr('Resetting…') : going.length ? (going.length === 1 ? tr('Reset all and remove the project') : tr('Reset all and remove {n} projects', { n: going.length })) : tr('Reset all')) as HTMLButtonElement;
    for (const t of s.projects) card.append(this.tutorialChoice(s, t, () => (go.disabled = locked || !ready())));
    if (going.length < s.projects.length) card.append(h('p', { class: 'ac-meta' }, tr('Work inside a project that stays is still there when you start again. The coach then offers to set it back.')));
    if (s.error) card.append(h('p', { class: 'ac-reset-error' }, s.error));
    card.append(
      h(
        'div',
        { class: 'ac-row' },
        go,
        h('button', { class: 'ac-btn', disabled: s.working, onclick: () => this.closeResetAll() }, tr('Cancel')),
      ),
    );
    return card;
  }

  /** The separate, unticked choice to remove the tutorial's shared project: what goes, who it affects, and its name to type. */
  private tutorialChoice(s: ResetAll, t: SharedProject, changed: () => void): HTMLElement {
    const box = h('input', {
      type: 'checkbox',
      checked: t.checked,
      disabled: s.working,
      onchange: (e: Event) => {
        t.checked = (e.target as HTMLInputElement).checked;
        t.typed = '';
        s.error = '';
        this.renderMain(this.d.engine.view());
      },
    });
    const wrap = h('div', { class: 'ac-reset-tutorial' }, h('label', { class: 'ac-reset-item' }, box, h('strong', {}, tr('Also remove {name}, for everyone in this namespace', { name: t.name }))));
    if (t.checked) wrap.append(...this.removalDetails(t, s.working, changed));
    return wrap;
  }

  /** What goes with a shared project, who it affects, and its name to type. */
  private removalDetails(t: SharedProject, working: boolean, changed: () => void): HTMLElement[] {
    const others =
      t.others === null
        ? tr('I could not check whether other learners are using it.')
        : t.others === 1
          ? tr('1 other learner has progress in this lab and would lose this project.')
          : t.others
            ? tr('{n} other learners have progress in this lab and would lose this project.', { n: t.others })
            : tr('No other learner has progress in this lab.');
    const name = h('input', { type: 'text', class: 'ac-reset-name', value: t.typed, disabled: working, 'aria-label': tr('Type {name} to confirm', { name: t.name }), autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
    name.addEventListener('input', () => {
      t.typed = name.value;
      changed();
    });
    return [
      h('p', { class: t.others === 0 ? '' : 'ac-reset-error' }, others),
      h('p', {}, tr('This deletes the project and these {count} resources, with everything the server generated from them. It cannot be undone. The lab’s first section brings in a fresh copy.', { count: t.resources.length })),
      h('ul', { class: 'ac-reset-list' }, ...t.resources.map((r) => h('li', {}, h('code', {}, r.id), h('span', { class: 'ac-meta' }, ` ${kindName(r.kind)}`)))),
      h('p', {}, ...trParts('Anything outside {pkg} stays, even if it was added to the project.', { pkg: h('code', {}, `${t.pkg}.*`) })),
      h('p', {}, ...trParts('Type {name} to confirm:', { name: h('code', {}, t.name) })),
      name,
    ];
  }

  /** What a lab's shared project holds, and how many other learners have progress in the lab. */
  private async findProject(ns: string, lab: Lab): Promise<SharedProject | null> {
    if (!lab?.project) return null;
    const { name, package: pkg } = lab.project;
    const resources: { kind: string; id: string }[] = [];
    for (const kind of TUTORIAL_KINDS) for (const id of await this.d.platform.listPackage(kind, pkg, ns)) resources.push({ kind, id });
    if (!resources.length && !(await this.d.platform.get('projects', name, ns))) return null;
    let others: number | null = null;
    try {
      const report = (await this.d.platform.execute('com.vantiq.academy.Progress.report', { days: 1 }, ns)) as { lessons?: { lessonId: string; started: number }[] };
      const mine = this.d.engine.view().progress;
      others = Math.max(0, ...(report.lessons || []).filter((l) => chainOf(this.d.content, lab).includes(l.lessonId)).map((l) => l.started - (mine[l.lessonId] ? 1 : 0)));
    } catch {
      others = null;
    }
    return { name, pkg, resources, others, checked: false, typed: '' };
  }

  /** The IDE saves the open project a moment after resources were added to it: wait for that (at most 15 s). */
  private async projectSaved(): Promise<void> {
    for (const t0 = Date.now(); this.d.sensor.projectSavePending() && Date.now() - t0 < 15000; ) await new Promise((r) => setTimeout(r, 500));
  }

  /** Unsaved work in the IDE that removing the project would destroy, or null. */
  private unsavedInIde(): string | null {
    const s = this.d.sensor.state;
    if (s.modals.length) return tr('Close the open dialog in the IDE first.');
    if (!s.unsaved.length) return this.d.sensor.projectSavePending() ? tr('The IDE is still saving the open project. Try again in a few seconds.') : null;
    // Panes behind other tabs count too. A Design Model opened from the wrong project is an empty canvas: not to be saved.
    const stray = !this.d.content.labs.some((x) => x.project?.name === s.project) && s.unsaved.some((u) => u.startsWith('designmodels/'));
    const what = s.unsaved.map((u) => (u.includes('/') ? `${u.split('/').pop()} (${kindName(u.split('/')[0])})` : u)).join(', ');
    return stray
      ? tr('The IDE has unsaved edits in {what}; its tab has a red dot. If that Design Model is an empty canvas, close it and answer No. Otherwise save or discard it first, then try again.', { what })
      : tr('The IDE has unsaved edits in {what}; its tab has a red dot. Save or discard them first, then try again.', { what });
  }

  /**
   * Delete the resources the confirmation listed, then the project. Several passes: some can only go after others.
   * Anything else in the package (created meanwhile, or not generated from the listed ones) is left alone and returned,
   * and the project is then kept.
   */
  private async removeTutorial(t: SharedProject, ns: string): Promise<string[]> {
    const listed = new Set(t.resources.map((r) => `${r.kind}/${r.id}`));
    let left: string[] = [];
    for (let pass = 0; pass < 4; pass++) {
      left = [];
      let deleted = 0;
      for (const kind of [...TUTORIAL_KINDS, ...GENERATED_KINDS])
        for (const id of await this.d.platform.listPackage(kind, t.pkg, ns)) {
          if (!listed.has(`${kind}/${id}`)) {
            left.push(id);
            continue;
          }
          try {
            await this.d.platform.remove(kind, id, ns);
            deleted++;
          } catch {
            left.push(id);
          }
        }
      if (!left.length || !deleted) break;
    }
    if (!left.length && (await this.d.platform.get('projects', t.name, ns))) {
      try {
        await this.d.platform.remove('projects', t.name, ns);
      } catch {
        left.push(t.name);
      }
    }
    return left;
  }

  private closeResetAll(): void {
    this.resetAllState = null;
    this.renderMain(this.d.engine.view());
  }

  private async openResetAll(): Promise<void> {
    const s: ResetAll = { ns: this.d.sensor.state.namespace, loading: true, working: false, error: '', items: [], projects: [] };
    this.resetAllState = s;
    this.renderMain(this.d.engine.view());
    this.mainEl.querySelector('.ac-reset-all')?.scrollIntoView({ block: 'nearest' });
    const own = `${this.d.vars.learnerPkg}.`;
    const seen = new Set<string>();
    for (const l of this.d.content.lessons)
      for (const r of l.reset || []) {
        const id = expand(r.id, this.d.vars);
        if (seen.has(`${r.kind}/${id}`)) continue;
        seen.add(`${r.kind}/${id}`);
        try {
          // Ticked only when it is the learner's own: the tutorial's resources belong to everyone in the namespace.
          if (await this.d.platform.get(r.kind, id, s.ns)) s.items.push({ kind: r.kind, id, own: id.startsWith(own), checked: id.startsWith(own) });
        } catch (e) {
          s.error = tr('Could not check {id}: {message}', { id, message: (e as Error).message });
        }
      }
    try {
      const seen = new Set<string>();
      for (const lab of this.d.content.labs) {
        if (!lab.project || seen.has(lab.project.name)) continue;
        seen.add(lab.project.name);
        const t = await this.findProject(s.ns, lab);
        if (t) s.projects.push(t);
      }
    } catch (e) {
      s.error = tr('Could not look up the labs’ projects: {message}', { message: (e as Error).message });
    }
    s.loading = false;
    if (this.resetAllState !== s) return;
    this.renderMain(this.d.engine.view());
    this.mainEl.querySelector('.ac-reset-all')?.scrollIntoView({ block: 'nearest' });
  }

  private async resetAll(): Promise<void> {
    const s = this.resetAllState;
    if (!s || s.working || s.loading || this.gate) return;
    // Everything was listed for one namespace; deleting by name in another would hit different resources.
    if (this.d.sensor.state.namespace !== s.ns) return this.closeResetAll();
    const going = s.projects.filter((t) => t.checked);
    if (going.some((t) => t.typed.trim() !== t.name)) return;
    const unsaved = going.length ? this.unsavedInIde() : null;
    if (unsaved) {
      s.error = tr('Nothing was reset. {unsaved}', { unsaved });
      return this.renderMain(this.d.engine.view());
    }
    s.working = true;
    s.error = '';
    this.renderMain(this.d.engine.view());
    try {
      await this.d.progressSync.resetAll();
    } catch (e) {
      s.working = false;
      s.error = tr('Nothing was reset: the server did not accept it ({message}).', { message: (e as Error).message });
      return this.renderMain(this.d.engine.view());
    }
    const removed: string[] = [];
    const failed: string[] = [];
    for (const it of s.items.filter((i) => i.checked && !going.some((t) => i.id.startsWith(`${t.pkg}.`)))) {
      try {
        await this.d.platform.remove(it.kind, it.id, s.ns);
        removed.push(it.id);
      } catch {
        failed.push(it.id);
      }
    }
    for (const t of going) {
      let left: string[];
      try {
        left = await this.removeTutorial(t, s.ns);
      } catch (e) {
        left = [`${t.name} (${(e as Error).message})`];
      }
      if (left.length) failed.push(...left);
      else removed.push(tr('{name} and its resources', { name: t.name }));
    }
    // The IDE may still hold a deleted project: load it afresh rather than let it save its old copy.
    if (going.length) this.d.reloadIde();
    this.closeResetAll();
    this.mainEl.scrollTop = 0;
    const said = [tr('All labs are back to the start.')];
    if (removed.length) said.push(going.length ? tr('Deleted {list}.', { list: removed.join(', ') }) : tr('Deleted {list}; close any pane still showing it.', { list: removed.join(', ') }));
    if (failed.length) said.push(tr('Could not delete {list}.', { list: failed.join(', ') }));
    this.d.overlay.toast(said.join(' '), 9000);
  }

  private text(s: string): string {
    const withLabels = s.replace(/\{\{label:([\w.-]+)\}\}/g, (_, a) => this.d.locator.label(a));
    return expand(withLabels, this.d.vars).replace(/\{\{ns\}\}/g, this.d.vars.ns || '').replace(/\{\{user\}\}/g, this.d.vars.user || '');
  }

  /** The unit (a LearnDash lesson) as one thing: what came before and what comes after folded up, the current item in between. */
  private lessonView(v: EngineView): HTMLElement {
    const c = this.d.content;
    const l = v.lesson!;
    const unit = this.unitFor(l.id);
    if (!unit) return h('div', { class: 'ac-lesson-view' }, ...this.sectionBody(v, null));
    const course = courseOf(c, unit);
    const s = unitState(c, unit, v.progress);
    const items = unitItems(c, unit);
    const at = items.indexOf(l.id);
    const isVideo = l.kind === 'video';
    const lab = labOf(c, l.id);
    if (this.unfolded.lesson !== l.id) this.unfolded = { lesson: l.id, before: false, after: false };
    // The section in progress counts by its steps, unless it was already done once.
    const part = !unitWork(c, unit).includes(l.id) || v.progress[l.id]?.done ? 0 : Math.min(v.index, l.steps.length) / l.steps.length;
    const wrap = h(
      'div',
      { class: 'ac-lesson-view' },
      h('div', { class: 'ac-crumbs' }, h('button', { class: 'ac-link', onclick: () => this.d.engine.exit() }, `← ${this.homeName()}`), h('span', { class: 'ac-meta' }, tr('{done} of {total} done', { done: s.done, total: s.total }))),
      unit.title !== course.title ? h('div', { class: 'ac-meta ac-course-name' }, course.title) : null,
      h('h2', { class: 'ac-lab-title' }, unit.title),
      this.bar((s.done + part) / Math.max(1, s.total)),
    );
    const fold = (key: 'before' | 'after', ids: string[], text: string) => {
      if (!ids.length) return;
      const open = this.unfolded[key];
      wrap.append(
        h(
          'button',
          {
            class: 'ac-fold',
            'aria-expanded': String(open),
            onclick: () => {
              this.unfolded[key] = !open;
              this.renderMain(this.d.engine.view());
            },
          },
          h('span', { class: 'ac-chev' }, open ? '▾' : '▸'),
          text,
        ),
      );
      if (open) wrap.append(this.unitOutline(unit, ids, v));
    };
    const before = items.slice(0, Math.max(0, at));
    const doneBefore = before.filter((id) => v.progress[id]?.done).length;
    const itemCount = (n: number) => (n === 1 ? tr('1 item') : tr('{n} items', { n }));
    fold('before', before, tr('Earlier in this lesson: {items}, {done} done', { items: itemCount(before.length), done: doneBefore }));
    const marker = isVideo ? '▶' : String((lab?.sections.indexOf(l.id) ?? 0) + 1);
    if (lab && !isVideo && lab.title !== unit.title) wrap.append(h('div', { class: 'ac-topic-lab' }, h('span', { class: 'ac-kicker' }, tr('Lab')), h('span', {}, lab.title)));
    wrap.append(
      h('div', { class: 'ac-sec ac-now' }, h('span', { class: `ac-sec-no now${isVideo ? ' play' : ''}` }, marker), h('strong', { class: 'ac-grow' }, this.itemTitle(unit, l.id)), h('span', { class: 'ac-meta' }, tr('{minutes} min', { minutes: l.minutes }))),
      ...this.sectionBody(v, unit),
    );
    const after = items.slice(at + 1);
    const upNext = after.find((id) => !v.progress[id]?.done);
    if (after.length)
      fold(
        'after',
        after,
        upNext
          ? tr('Later in this lesson: {items}, next: {next}', { items: itemCount(after.length), next: this.itemTitle(unit, upNext) })
          : tr('Later in this lesson: {items}, all done', { items: itemCount(after.length) }),
      );
    return wrap;
  }

  /** The next item of a unit after a section that is not done yet. */
  private nextAfter(unit: Unit, id: string, v: EngineView): string | null {
    const items = unitItems(this.d.content, unit);
    return items.slice(items.indexOf(id) + 1).find((x) => !v.progress[x]?.done) || null;
  }

  /** The section is over: on to the next item of the unit, or to the next unit. */
  private doneCard(v: EngineView, unit: Unit | null): HTMLElement {
    const c = this.d.content;
    const l = v.lesson!;
    const go = (u: Unit, id: string, label: string) => h('button', { class: 'ac-btn ac-primary', disabled: this.blocks(id), onclick: () => this.startIn(u, id) }, label);
    const home = h('button', { class: 'ac-btn', onclick: () => this.d.engine.exit() }, this.homeName());
    if (!unit) return h('div', { class: 'ac-card ac-done' }, h('h3', {}, tr('Done ✓')), h('div', { class: 'ac-row' }, home));
    const lab = labOf(c, l.id);
    const labDone = !!lab && lab.sections.includes(l.id) && labState(c, lab, v.progress).finished;
    const back = this.comeBack ? labOf(c, this.comeBack) : undefined;
    const backUnit = this.comeBack ? this.unitFor(this.comeBack) : null;
    if (labDone && back?.needs?.includes(lab!.id) && backUnit)
      return h('div', { class: 'ac-card ac-done' }, h('h3', {}, tr('Done ✓')), h('p', {}, tr('“{title}” can use it now.', { title: back.title })), h('div', { class: 'ac-row' }, go(backUnit, this.comeBack!, tr('Back to that lab')), home));
    const next = this.nextAfter(unit, l.id, v) || unitWork(c, unit).find((x) => x !== l.id && !v.progress[x]?.done) || null;
    if (next) {
      const n = lessonOf(c, next);
      const nlab = labOf(c, next);
      const what =
        n.kind === 'video'
          ? n.walkthrough
            ? tr('a recording of the lab being done, “{title}”', { title: this.itemTitle(unit, next) })
            : tr('the video “{title}”', { title: this.itemTitle(unit, next) })
          : `${nlab && nlab !== lab ? `${nlab.title}, ` : ''}${sectionName(c, next)}: ${n.title}`;
      return h('div', { class: 'ac-card ac-done' }, h('h3', {}, labDone ? tr('{lab} done ✓', { lab: lab!.title }) : tr('Section done ✓')), h('p', {}, tr('Next: {what} ({minutes} min).', { what, minutes: n.minutes })), h('div', { class: 'ac-row' }, go(unit, next, tr('Continue')), home));
    }
    const path = this.path();
    const after = unitAfter(c, unit, v.progress, path ? pathUnits(c, path) : undefined);
    const first = after && nextIn(c, after, v.progress);
    return h(
      'div',
      { class: 'ac-card ac-done' },
      h('h3', {}, tr('Lesson complete ✓')),
      h('p', {}, after ? tr('You finished “{unit}”. Next: {next} ({course}).', { unit: unit.title, next: after.title, course: courseOf(c, after).title }) : tr('You finished “{unit}”.', { unit: unit.title })),
      h('div', { class: 'ac-row' }, after && first ? go(after, first, tr('Go on to it')) : null, home),
    );
  }

  /** A training video to watch: plays large, over the IDE. */
  private videoCard(v: EngineView, step: Step, video: Video): HTMLElement {
    const total = v.lesson!.steps.length;
    const watched = v.status === 'verified';
    return h(
      'div',
      { class: `ac-card ac-step${watched ? ' ok' : ''}` },
      h('div', { class: 'ac-step-head' }, h('span', { class: 'ac-meta' }, v.lesson!.walkthrough ? tr('Optional: the lab being done') : total > 1 ? tr('Video {index} of {total}', { index: v.index + 1, total }) : tr('Video')), watched ? h('span', { class: 'ac-pill ok' }, tr('✓ Watched')) : h('span', { class: 'ac-pill' }, clock(video.seconds))),
      h('h3', {}, video.title),
      h('button', { class: 'ac-play', onclick: () => this.d.player.open(video, () => this.d.engine.watched(video.id)) }, h('span', { class: 'ac-play-icon', 'aria-hidden': 'true' }, '▶'), h('span', {}, tr('Watch the video ({clock})', { clock: clock(video.seconds) }))),
      step.text ? h('div', { class: 'ac-step-text', html: renderMarkdown(this.text(step.text)) }) : null,
      h('div', { class: 'ac-meta' }, tr('Vantiq training, played from {host}.', { host: HOSTS[video.host] })),
      h(
        'div',
        { class: 'ac-row' },
        h('span', { class: 'ac-grow' }),
        v.index > 0 ? h('button', { class: 'ac-btn ac-ghost', onclick: () => this.d.engine.back() }, tr('Back')) : null,
        h('button', { class: `ac-btn ${watched ? 'ac-primary' : 'ac-ghost'}`, onclick: () => this.d.engine.next() }, watched ? tr('Next') : tr('Skip the video')),
      ),
    );
  }

  private sectionBody(v: EngineView, unit: Unit | null): HTMLElement[] {
    const l = v.lesson!;
    const total = l.steps.length;
    const out: HTMLElement[] = [];
    if (this.rescue) return [this.rescueCard(this.rescue)];
    if (this.over) return [this.overCard(this.over)];
    if (v.index >= total) {
      // A video is over: the unit's next item opens by itself (no card in between for every lecture).
      const next = unit && l.kind === 'video' ? this.nextAfter(unit, l.id, v) : null;
      if (unit && next && this.autoNext !== l.id) {
        this.autoNext = l.id;
        setTimeout(() => this.startIn(unit, next), 0);
        return [h('div', { class: 'ac-meta' }, tr('On to the next item…'))];
      }
      out.push(this.doneCard(v, unit));
      const foot = this.rescueFoot(l);
      if (foot) out.push(foot);
      return out;
    }
    const blocker = this.blocker(l);
    if (blocker) return [this.blockerCard(l, blocker)];
    if (this.offersRedo(v)) return [this.priorCard(l)];
    if (l.requires?.developer && this.d.sensor.state.frame === 'ready' && !this.d.sensor.state.developer) {
      out.push(this.gateCard({ kind: 'notDeveloper' }));
    }
    const step = v.step as Step;
    if (step.video) return [this.videoCard(v, step, step.video)];
    const already = v.status === 'already';
    const verified = v.status === 'verified' || already;
    const hasVerify = !!(step.verify && step.verify.length);
    // A translated step says so, and can be read in the English it was translated from.
    const at = `step:${v.lesson?.id}:${step.id}`;
    const translatedStep = englishOf(`${at}:text`, step.text) !== step.text;
    const inEnglish = translatedStep && this.englishSteps.has(at);
    const card = h(
      'div',
      { class: `ac-card ac-step${verified ? ' ok' : ''}` },
      h('div', { class: 'ac-step-head' }, h('span', { class: 'ac-meta' }, tr('Step {index} of {total}', { index: v.index + 1, total })), verified ? h('span', { class: 'ac-pill ok' }, already ? tr('✓ Already done') : tr('✓ Done')) : hasVerify ? h('span', { class: 'ac-pill' }, tr('Waiting for you')) : null),
      step.title ? h('h3', {}, inEnglish ? englishOf(`${at}:title`, step.title) : step.title) : null,
      h('div', { class: 'ac-step-text', html: renderMarkdown(this.text(inEnglish ? englishOf(`${at}:text`, step.text) : step.text)) }),
      translatedStep
        ? h(
            'div',
            { class: 'ac-mt' },
            inEnglish ? tr('In English, as written.') : tr('Translated by machine from English.'),
            ' ',
            h(
              'button',
              {
                class: 'ac-link',
                onclick: () => {
                  if (inEnglish) this.englishSteps.delete(at);
                  else this.englishSteps.add(at);
                  this.renderMain(this.d.engine.view());
                },
              },
              inEnglish ? tr('Show the translation') : tr('Show English'),
            ),
          )
        : null,
    );
    if (step.file) {
      const f = step.file;
      card.append(
        h('button', { class: 'ac-btn ac-file', onclick: () => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([JSON.stringify(f.rows, null, 2)], { type: 'application/json' }));
          a.download = f.name;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        } }, tr('Save {name}', { name: f.name })),
      );
    }
    if (step.provide && !verified) card.append(h('button', { class: 'ac-btn ac-primary ac-file', disabled: !!this.gate || this.busy, onclick: () => void this.provide(step) }, this.providing || tr('Set it up for me')));
    if (step.kb?.length) {
      card.append(h('div', { class: 'ac-sources' }, tr('From the docs: '), ...step.kb.map((k) => h('span', { class: 'ac-chip', title: k.uri }, k.note || k.uri.split('/').pop() || k.uri))));
    }
    if (already) {
      const note = h('div', { class: 'ac-already' }, h('p', {}, tr('This was in place before you got here. Read how it is done, then press Next.')));
      if (this.redoOf(l) && [...(step.verify || []), ...(step.already ? [step.already] : [])].some(isWork)) note.append(h('button', { class: 'ac-link', disabled: !!this.gate || this.busy, onclick: () => this.redo(l) }, tr('I want to do it myself…')));
      card.append(note);
    }
    // "Show me" points at where the step is done; "Do it" does it in the IDE. Each only where the step allows it.
    const helps = step.assist !== 'none';
    const canPoint = helps && !!(step.demo?.length || step.anchor);
    const canDo = helps && !verified && this.actsIn(step.demo || []);
    const off = !!this.gate || this.busy;
    card.append(
      h(
        'div',
        { class: 'ac-row' },
        canPoint ? h('button', { class: 'ac-btn', disabled: off, title: tr('Point at where this step is done'), onclick: () => void this.showMe(step, 'point') }, tr('Show me')) : null,
        canDo ? h('button', { class: 'ac-btn', disabled: off, title: tr('Let the coach do this step in the IDE'), onclick: () => void this.showMe(step, 'do') }, tr('Do it')) : null,
        h('span', { class: 'ac-grow' }),
        v.index > 0 ? h('button', { class: 'ac-btn ac-ghost', onclick: () => this.d.engine.back() }, tr('Back')) : null,
        h('button', { class: `ac-btn ${hasVerify && !verified ? 'ac-ghost' : 'ac-primary'}`, onclick: () => this.d.engine.next() }, hasVerify && !verified ? tr('Skip') : v.index + 1 >= total ? tr('Finish') : tr('Next')),
      ),
    );
    out.push(card);
    const reset =
      this.redoOf(l) !== 'reset'
        ? []
        : this.confirming
          ? [h('span', { class: 'ac-confirm' }, tr('Delete what this section created and start over? '), h('button', { class: 'ac-link danger', onclick: () => void this.resetLesson(l) }, tr('Yes, reset')), ' ', h('button', { class: 'ac-link', onclick: () => this.cancelConfirm() }, tr('Cancel')))]
          : [h('button', { class: 'ac-link', onclick: () => this.askReset() }, tr('Reset section'))];
    const foot = this.rescueFoot(l, reset);
    if (foot) out.push(foot);
    return out;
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
        this.d.overlay.toast(tr('Could not delete {id}: {message}', { id, message: (e as Error).message }));
      }
    }
    this.d.overlay.toast(removed.length ? tr('Deleted {removed}. Close any pane still showing it.', { removed: removed.join(', ') }) : tr('Nothing to delete. Starting over.'));
    this.d.engine.start(l.id, true);
  }

  /** Does this demo do anything, or only point? */
  private actsIn(items: DemoItem[]): boolean {
    return items.some((a) => ('do' in a ? this.actsIn(a.do) : a.type !== 'highlight' && a.type !== 'callout'));
  }

  /** Run demo entries in order, or only point at each control. Returns a reason when one could not be done. */
  /** The data file of the step whose demo is running (for upload actions). */
  private demoFile: Step['file'] = undefined;
  /** The last demo action that ran (a final callout hands the step over). */
  private lastDone: UiAction | undefined;

  private async runDemo(items: DemoItem[], point = false): Promise<string | null> {
    for (const a0 of items) {
      if ('do' in a0) {
        // While only pointing, nothing changes between entries, so show every one of them, except what only matters
        // while doing (closing a pane for a fresh copy, a second try).
        if (point && a0.doOnly) continue;
        if (point || (await this.d.engine.check(a0.when).catch(() => false))) {
          const why = await this.runDemo(a0.do, point);
          if (why) return why;
        }
        continue;
      }
      const x = (v: string | undefined) => (v !== undefined ? expand(v, this.d.vars) : undefined);
      // Anchor arguments can name the learner's resources too (docPicker.item:${learnerPkg}/handbook.txt).
      const a: UiAction = { ...a0, value: x(a0.value), id: x(a0.id), target: x(a0.target), to: x(a0.to), text: x(a0.text), note: x(a0.note) };
      // An upload without a file of its own takes the step's data file, the one the card offers to save.
      if (a.type === 'upload' && a.value === undefined && this.demoFile) {
        a.value = JSON.stringify(this.demoFile.rows, null, 2);
        a.name = a.name || this.demoFile.name;
      }
      if (point || a.type === 'highlight') {
        if (!a.target) continue;
        const note =
          a.note ||
          (a.type === 'fill'
            ? tr('Type: {value}', { value: a.value })
            : a.type === 'drag' && a.to
              ? tr('Drag it onto {label}', { label: this.d.locator.label(a.to) })
              : a.type === 'click'
                ? a.right
                  ? tr('Right-click {target}', { target: this.d.locator.label(a.target) })
                  : tr('Click {target}', { target: this.d.locator.label(a.target) })
                : undefined);
        this.d.overlay.spotlight(a.target, note);
        await sleep(1900);
        continue;
      }
      const r = await this.d.actuator.run(a);
      if (!r.ok) return r.error || tr('it did not work');
      this.lastDone = a;
    }
    return null;
  }

  private firstOnScreen(anchor: string | string[]): string {
    if (!Array.isArray(anchor)) return anchor;
    return anchor.find((a) => this.d.locator.visible(a)) || anchor[0];
  }

  /** Create the step's starting material in the learner's own package, list it in the open project, and reload the IDE. */
  /** The prefixes of the lab's shared project, where a step of that lab may also provide things. */
  private sharedPackage(step: Step): string[] {
    const lesson = this.d.content.lessons.find((l) => l.steps.includes(step));
    const pkg = lesson && labOf(this.d.content, lesson.id)?.project?.package;
    return pkg ? [`${pkg}.`, `${pkg}/`] : [];
  }

  private async provide(step: Step): Promise<void> {
    const { namespace: ns, project } = this.d.sensor.state;
    if (this.busy || this.gate) return;
    const ops = JSON.parse(expand(JSON.stringify(step.provide), this.d.vars)) as SolutionOp[];
    // A procedure result left open by the step before only shows something: close it rather than refuse.
    if (isVisible(this.d.locator.resolve('dialog.execute.ok'))) await this.d.actuator.run({ type: 'click', target: 'dialog.execute.ok' });
    await this.projectSaved();
    const why = !project
      ? tr('Open a project first: the new resources are listed in it.')
      : project === 'VantiqAcademy'
        ? tr("This is the coach's own project. Open one of yours first.")
        : ops.some((op) => ![`${this.d.vars.learnerPkg}.`, `/${this.d.vars.learnerPkg}/`, `${this.d.vars.learnerPkg}/`, `public/${this.d.vars.learnerPkg}/`, ...this.sharedPackage(step)].some((p) => op.id.startsWith(p)))
          ? tr('This step wants to write outside your package.')
          : this.unsavedInIde();
    if (why) return this.d.overlay.toast(tr('Nothing was created. {why}', { why }), 9000);
    this.busy = true;
    this.providing = tr('Setting it up… (this can take a minute)');
    this.renderMain(this.d.engine.view());
    const written: Written[] = [];
    let failed = '';
    try {
      await applySolution(this.api(ns), { summary: '', ops }, written, project!);
    } catch (e) {
      failed = (e as Error).message;
    }
    for (const w of written) this.d.coach.recordAction({ op: w.before ? 'update' : 'create', kind: w.kind, resourceId: w.id, summary: `Set up: ${this.d.engine.view().lesson?.id}`, status: 'applied' });
    invalidateResources();
    if (written.length) {
      this.d.openProject(ns, project!);
      await this.waitForProject(project!);
      const first = ops.find((op) => op.kind !== 'records' && op.kind !== 'entries');
      if (first && !failed) await this.d.actuator.run({ type: 'openResource', resource: first.kind, id: first.id });
    }
    this.busy = false;
    this.providing = '';
    this.renderMain(this.d.engine.view());
    this.renderChatAvailability();
    this.d.overlay.toast(failed ? tr('I had to stop: {failed}', { failed }) : tr('It is all there. Have a look, then go on.'), failed ? 12000 : 6000);
  }

  /**
   * Nothing this step points at is on screen, usually because its pane is closed (after a reload, for example). Guide
   * mode says where to open it; the other modes open it. Opening a pane changes nothing in the project.
   */
  private async bringUp(step: Step, point: boolean): Promise<void> {
    const anchor = step.anchor!;
    const v = this.d.engine.view();
    const at = v.lesson && resourceOf(v.lesson, v.index);
    if (this.d.overlay.canPoint(anchor)) return;
    if (this.d.locator.openModals().length) {
      this.d.overlay.toast(tr('A dialog is open in the IDE: finish or close it first, then ask me again.'), 8000);
      return;
    }
    if (!at) {
      this.d.overlay.toast(tr('What this step needs is not on screen. Follow its text, or go Back to the step that opens it.'), 8000);
      return;
    }
    const id = expand(at.id, this.d.vars);
    const parts = id.split('.');
    const name = parts[parts.length - 1];
    const what = at.resource === 'collaborationtypes' ? tr('{service}, then its event handler {name}', { service: parts[parts.length - 2], name }) : name;
    if (point && this.d.locator.visible('dock.projectContents')) {
      this.d.overlay.spotlight('dock.projectContents', `Open ${what}`);
      await sleep(4000);
      return;
    }
    const r = await this.d.actuator.run({ type: 'openResource', resource: at.resource, id });
    for (const end = Date.now() + 6000; r.ok && Date.now() < end && !this.d.overlay.canPoint(anchor); ) await sleep(250);
    if (!r.ok) this.d.overlay.toast(tr('I couldn\'t open {name}: {error}.', { name, error: r.error }), 8000);
    else this.d.overlay.toast(this.d.overlay.canPoint(anchor) ? tr('I opened {name} for you.', { name }) : tr('I opened {name}. The control itself is not on screen yet: follow the step\'s text.', { name }), 6000);
  }

  /** "Show me": point at each target in turn. "Do it": perform the demo actions in the IDE. */
  private async showMe(step: Step, how: 'point' | 'do'): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    let handed: UiAction | undefined;
    this.d.engine.track('showMe');
    // What is already done is never done twice: show where it is done.
    const point = how === 'point' || this.d.engine.view().status === 'already';
    this.renderMain(this.d.engine.view());
    try {
      // The result of a procedure run in the step before can still be open: it only shows something, so close it.
      if (!point && this.d.locator.resolve('dialog.execute.ok') && isVisible(this.d.locator.resolve('dialog.execute.ok')))
        await this.d.actuator.run({ type: 'click', target: 'dialog.execute.ok' });
      if (step.anchor && (point || !this.actsIn(step.demo || []))) await this.bringUp(step, point);
      const demo: DemoItem[] = step.demo?.length ? step.demo : step.anchor ? [{ type: 'highlight', target: this.firstOnScreen(step.anchor), note: step.title }] : [];
      this.demoFile = step.file;
      this.lastDone = undefined;
      const why = await this.runDemo(demo, point);
      // A demo that ends with a callout on a control hands the rest over: the callout says what is left, and stays.
      const last = this.lastDone as UiAction | undefined;
      handed = !point && !why && last?.type === 'callout' && last.target && this.d.locator.visible(last.target) ? last : undefined;
      const l = this.d.engine.view().lesson;
      const rescue = l && this.canFinish(l) ? tr(' “Finish this section for me”, below, always works.') : '';
      if (why) this.d.overlay.toast(tr('I couldn\'t do that step for you: {why}. Try it yourself; the highlight shows where.{rescue}', { why, rescue }), 10000);
      else if (!point && step.handOver) this.d.overlay.toast(tr('That was the beginning. The rest of the step is yours.'), 7000);
      else if (!handed && !point && this.actsIn(demo) && step.verify?.length) {
        // The work is done; give the check a moment, and say so if it still does not agree.
        const end = Date.now() + 8000;
        const waiting = () => this.d.engine.view().step === step && this.d.engine.view().status === 'active';
        while (waiting() && Date.now() < end) await sleep(300);
        if (waiting()) this.d.overlay.toast(tr('I did my part, but the check does not pass yet. See whether the IDE shows a message.{rescue}', { rescue }), 10000);
      }
    } finally {
      this.busy = false;
      if (this.d.engine.view().step !== step) {
        /* moved on */
      } else if (handed) this.d.overlay.spotlight(handed.target!, handed.text || handed.note);
      else if (step.anchor) this.d.overlay.spotlight(step.anchor, step.title);
      this.renderMain(this.d.engine.view());
      // The IDE changed while we were busy, which disabled the chat; enable it again now.
      this.renderChatAvailability();
    }
  }

  // ----- chat -----

  /** The question box grows with its text, up to about six lines. Height via CSSOM (the CSP forbids style attributes). */
  private fitInput(): void {
    const box = this.chatInput;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight + 2, 130)}px`;
  }

  private renderChat(): void {
    this.chatLog.replaceChildren();
    const hist = this.d.coach.history;
    const said = hist.filter((t) => t.role !== 'observed').length;
    this.chatHead.hidden = !said;
    this.chatLog.hidden = !said || !this.chatShown;
    this.chatHead.replaceChildren(
      h('button', { class: 'ac-chat-toggle', 'aria-expanded': String(this.chatShown), onclick: () => {
        this.chatShown = !this.chatShown;
        this.renderChat();
      } }, h('span', { class: 'ac-chev' }, this.chatShown ? '▾' : '▸'), this.chatShown ? tr('Your chat with the coach') : tr('Your chat with the coach ({said})', { said })),
      h('button', { class: 'ac-link', onclick: () => this.clearChat() }, tr('Clear')),
    );
    for (const t of hist) {
      if (t.role === 'observed') continue;
      if (t.role === 'learner') this.chatLog.append(h('div', { class: 'ac-msg me' }, t.text));
      else {
        this.chatLog.append(
          h('div', { class: 'ac-msg coach' }, h('div', { html: renderMarkdown(t.text) }), t.cite?.length ? h('div', { class: 'ac-sources' }, tr('Sources: '), ...t.cite.map((u) => h('span', { class: 'ac-chip', title: u }, u.split('/').pop() || u))) : null),
        );
        if (t.rate) this.chatLog.append(this.feedbackRow(t));
        for (const p of t.proposals || []) this.chatLog.append(this.proposalCard(p));
      }
    }
    this.chatLog.scrollTop = this.chatLog.scrollHeight;
    this.renderSuggestions();
  }

  /**
   * Up to three questions above the chat box. Context first: a procedure open with compile errors, an open dialog,
   * the current lab step, the resource open in the active pane. With an empty chat, general starters fill the rest.
   */
  private renderSuggestions(): void {
    const ready = !this.chatSend.disabled && !this.busy;
    // Not the questions the learner just asked.
    const asked = new Set(this.d.coach.history.filter((t) => t.role === 'learner').slice(-3).map((t) => t.text.trim()));
    const qs = ready ? this.contextQuestions().filter((q) => !asked.has(q)) : [];
    if (ready && !this.d.coach.history.length) for (const q of starters()) if (qs.length < 3 && !qs.includes(q)) qs.push(q);
    const shown = qs.slice(0, 3);
    // The first chip stays in view when it is about something on screen: a compile error, an open dialog.
    const lead = !!shown[0] && (shown[0] === this.compileQuestion || shown[0] === dialogQuestion());
    const key = `${lead}\n${shown.join('\n')}`;
    if (key === this.lastSuggest) return;
    this.lastSuggest = key;
    this.suggestEl.replaceChildren(...shown.map((q, i) => h('button', { class: `ac-chip ac-q${i === 0 && lead ? ' lead' : ''}`, onclick: () => void this.send(q) }, q)));
    this.suggestEl.hidden = !shown.length;
  }

  /** Steps the learner reads in English for now ("Show English" under a translated step). */
  private englishSteps = new Set<string>();

  /** The compile-error chip of the open procedure, when there is one (it leads the chips). */
  private compileQuestion = '';

  private contextQuestions(): string[] {
    const out: string[] = [];
    const title = ((this.d.locator.activePane()?.querySelector('.titleBarTextCell') as HTMLElement | null)?.innerText || '').trim();
    // Resource panes are titled "<Kind>: <full name>", e.g. "Procedure: my.app.averageOf" (English IDE).
    const m = title.match(/^([A-Za-z][A-Za-z ]*):\s*([\w.$-]+)$/);
    const kind = m?.[1] || '';
    const name = m?.[2] || '';
    const short = name.split('.').pop() || name;
    this.compileQuestion = kind === 'Procedure' && name && this.compileErrorsOf(name) > 0 ? tr("Why doesn't {name} compile?", { name: short }) : '';
    if (this.compileQuestion) out.push(this.compileQuestion);
    if (this.d.sensor.state.modals.length) out.push(dialogQuestion());
    const v = this.d.engine.view();
    if (v.step?.video) out.push(tr('Summarize the video “{title}”', { title: v.step.video.title }));
    else if (v.lesson && v.step && v.status !== 'verified') out.push(tr('Explain this step another way'));
    if (name && !out.some((q) => q.includes(short))) out.push(tr('Explain {short}', { short }));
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
    const verb = op === 'create' ? tr('Create') : op === 'delete' ? tr('Delete') : tr('Change');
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
        card.append(h('div', { class: 'ac-meta' }, p.before ? tr('+{added} −{removed} lines', { added: st.added, removed: st.removed }) : tr('New resource')), pre);
      } else card.append(h('pre', { class: 'ac-diff' }, p.after || ''));
    } else if (!p.prepared && p.status === 'pending' && !p.message) card.append(h('div', { class: 'ac-meta' }, tr('Loading the current version…')));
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
          h('button', { class: `ac-btn ${op === 'delete' ? 'ac-danger' : 'ac-primary'}`, disabled: locked || !p.prepared, onclick: () => void this.applyProposal(p) }, op === 'delete' ? tr('Delete') : tr('Apply')),
          h('button', { class: 'ac-btn', disabled: locked, onclick: () => this.rejectProposal(p) }, tr('Reject')),
        ),
      );
    if (p.status === 'applied') card.append(h('div', { class: 'ac-row' }, h('button', { class: 'ac-btn ac-ghost', disabled: locked, onclick: () => void this.undoProposal(p) }, tr('Undo'))));
    return card;
  }

  /** Tell the coach what happened, so its next turn knows (replayed as an "observed" transcript line). */
  private observe(p: Proposal, what: string): void {
    const errs = p.compileErrors?.length ? tr(' Remaining compile errors: {compileErrors}.', { compileErrors: p.compileErrors.join('; ') }) : '';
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
    // An imported coach without its Anthropic key: the chat waits, the setup card says how to add the key.
    const needsKey = !off && s.frame === 'ready' && s.namespace === COACH_NS && this.config?.setup?.anthropicKey === false;
    const ok = s.frame === 'ready' && s.namespace === COACH_NS && !off && !needsKey;
    this.chatInput.disabled = !ok || this.busy;
    this.chatSend.disabled = !ok || this.busy;
    if (needsKey) {
      this.chatNote.replaceChildren(this.setupCard());
      this.renderSuggestions();
      return;
    }
    this.chatNote.textContent = ok
      ? ''
      : s.frame !== 'ready'
        ? tr('The coach is available once the IDE is signed in.')
        : s.namespace !== COACH_NS
          ? tr('The coach runs in {COACH_NS}; switch the IDE there to chat.', { COACH_NS })
          : tr('The AI coach is turned off by your administrator. The labs still work.');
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
    if (hasKey(message)) {
      // Neither sent nor kept: the transcript goes along with the next question.
      this.d.coach.add({ role: 'coach', text: tr('That looks like a key or a token, so I did not send your message, and it is not kept in this chat. A key belongs in a secret and nowhere else: **{label} ▸ {label2} ▸ {label3}**. If it went anywhere else, revoke it at its provider and make a new one.', { label: this.d.locator.label('nav.admin'), label2: this.d.locator.label('nav.admin.advanced'), label3: this.d.locator.label('nav.admin.secrets') }) });
      return this.renderChat();
    }
    this.busy = true;
    this.chatShown = true;
    this.fitInput();
    this.renderChatAvailability();
    this.d.engine.track('ask'); // a question asked during a step is a sign the step is hard (no-op outside a lab)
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
        const lab = v.lesson && labOf(this.d.content, v.lesson.id);
        const lesson = v.lesson && v.step ? { id: v.lesson.id, unit: this.unitFor(v.lesson.id)?.title, lab: lab?.title, title: v.lesson.title, section: v.step.video ? undefined : sectionName(this.d.content, v.lesson.id), video: v.step.video && { ...v.step.video, link: v.step.video.unlisted ? undefined : videoUrl(v.step.video) }, step: v.index + 1, of: v.lesson.steps.length, text: this.text(v.step.text), hints: v.step.hints?.length ? v.step.hints.map((x) => this.text(x)) : undefined, assist, verified: v.status === 'verified' || v.status === 'already', note: v.lesson.coachNote } : null;
        const mode = this.mode;
        const scope = this.scope();
        const turnId = crypto.randomUUID();
        think.follow(turnId);
        const reply = await this.d.coach.turn(msg, this.d.sensor.snapshot({ mode }), lesson, mode, scope, turnId);
        if (this.d.sensor.state.namespace !== startNs) {
          this.d.coach.add({ role: 'coach', text: tr('You switched to {namespace}, so I stopped here and changed nothing.', { namespace: this.d.sensor.state.namespace || tr('another namespace') }) });
          break;
        }
        // The server already screened the reply; screen again here with the same rules before anything runs.
        const { kept, dropped } = screen(reply.actions, mode, lesson ? assist : undefined, scope);
        for (const a of [...(reply.droppedActions || []), ...dropped]) this.auditBlocked(a);
        const proposals: Proposal[] = kept
          .filter((a) => a.type === 'proposeChange')
          .map((a) => ({ pid: crypto.randomUUID(), action: a, ns: startNs, status: 'pending' }));
        let turn: Turn | null = null;
        if (reply.say || proposals.length) turn = this.d.coach.add({ role: 'coach', text: reply.say || tr('Here is what I propose:'), cite: reply.cite, proposals: proposals.length ? proposals : undefined, rate: { turnId, q: message, lessonId: lesson?.id, mode } });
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
      this.d.coach.add({ role: 'coach', text: tr('Sorry, I couldn\'t reach the coach ({message}). The labs still work without it.', { message: (e as Error).message }) });
    } finally {
      think.stop();
      thinking.remove();
      this.busy = false;
      this.renderChat();
      this.renderChatAvailability();
    }
  }

  private fbOpen = ''; // the answer whose "what was wrong" box is open
  private fbError = '';

  /** Under an answer: was it helpful? Thumbs down opens an optional box for what was wrong. */
  private feedbackRow(t: Turn): HTMLElement {
    const r = t.rate!;
    if (r.given) return h('div', { class: 'ac-fb done' }, r.given === 'up' ? tr('Thanks!') : tr('Thanks, that helps us improve the coach.'));
    const send = async (rating: 'up' | 'down', comment?: string) => {
      if (comment && hasKey(comment)) {
        this.fbError = tr('That looks like a key or a token, so it was not sent. A key belongs in a secret and nowhere else.');
        return this.renderChat();
      }
      try {
        await this.d.coach.feedback({ turnId: r.turnId, rating, comment: comment || undefined, question: r.q, answer: t.text, cite: t.cite, lessonId: r.lessonId, mode: r.mode });
        r.given = rating;
        this.fbOpen = '';
        this.fbError = '';
        this.d.coach.save();
      } catch {
        this.fbError = tr('The rating could not be sent. Try again later.');
      }
      this.renderChat();
    };
    if (this.fbOpen === r.turnId) {
      const box = h('textarea', { class: 'ac-fb-text', rows: '2', maxlength: '1000', placeholder: tr('What was wrong or missing? (optional)'), 'aria-label': tr('What was wrong or missing') }) as HTMLTextAreaElement;
      return h(
        'div',
        { class: 'ac-fb open' },
        box,
        this.fbError ? h('div', { class: 'ac-fb-error' }, this.fbError) : null,
        h('div', { class: 'ac-row' }, h('button', { class: 'ac-btn ac-primary', onclick: () => void send('down', box.value.trim()) }, tr('Send')), h('button', { class: 'ac-link', onclick: () => {
          this.fbOpen = '';
          this.fbError = '';
          this.renderChat();
        } }, tr('Cancel'))),
      );
    }
    return h(
      'div',
      { class: 'ac-fb' },
      h('span', {}, tr('Helpful?')),
      h('button', { class: 'ac-fb-btn', title: tr('Helpful'), 'aria-label': tr('Helpful'), onclick: () => void send('up') }, '👍'),
      h('button', { class: 'ac-fb-btn', title: tr('Not helpful'), 'aria-label': tr('Not helpful'), onclick: () => {
        this.fbOpen = r.turnId;
        this.fbError = '';
        this.renderChat();
      } }, '👎'),
    );
  }

  /**
   * The bubble shown while the coach works: elapsed time and what it is doing ("Searching the docs…", "Reading the
   * IDE guide"), then the reply as the model writes it, polled from Coach.progress about three times a second. Lines
   * from earlier hops of the same question stay listed.
   */
  private thinkingBubble(): { el: HTMLElement; follow: (turnId: string) => void; stop: () => void } {
    const time = h('span', { class: 'ac-think-time' });
    const list = h('ol', { class: 'ac-think-steps' });
    const label = h('span', {}, tr('Looking into it…'));
    const answer = h('div', { class: 'ac-think-answer' });
    const el = h('div', { class: 'ac-msg coach thinking' }, h('div', { class: 'ac-think-head' }, h('div', { class: 'ac-spinner sm' }), label, time), list, answer);
    let shown = '';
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
            const text = p.answer || '';
            if (text !== shown) {
              shown = text;
              const atBottom = this.chatLog.scrollHeight - this.chatLog.scrollTop - this.chatLog.clientHeight < 40;
              answer.innerHTML = text ? renderMarkdown(text) : '';
              el.classList.toggle('answering', !!text);
              label.textContent = text ? tr('Answering…') : tr('Looking into it…');
              if (atBottom) this.chatLog.scrollTop = this.chatLog.scrollHeight;
            }
          }
        })
        .finally(() => (polling = false));
    }, 350);
    return {
      el,
      follow: (id) => {
        earlier = [...earlier, ...current];
        current = [];
        shown = '';
        answer.replaceChildren();
        label.textContent = tr('Looking into it…');
        el.classList.remove('answering');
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
    const parts = [s.namespace || '—', s.user, s.project ? tr('project {project}', { project: s.project }) : tr('no project open'), this.d.sensor.ideVersion ? tr('IDE {ideVersion}', { ideVersion: this.d.sensor.ideVersion }) : ''].filter(Boolean);
    if (this.brandEl) this.brandEl.title = parts.join(' · ');
  }
}
