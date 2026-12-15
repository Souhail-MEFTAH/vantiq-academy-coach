/**
 * Coach Shell entry point: frames the IDE, wires the bridge, lesson engine, coach client and panel,
 * and decides which gate (sign-in, wrong namespace...) the learner sees.
 */
import contentJson from './generated/content.json';
import type { Content } from './types';
import { COACH_NS, AUTHOR_MODE, idePath } from './config';
import { chooseLang, loadPack } from './i18n';
import { Recorder } from './author/recorder';
import { IdeFrame } from './bridge/frame';
import { Locator } from './bridge/locator';
import { Sensor } from './bridge/sensor';
import { Overlay } from './bridge/overlay';
import { Actuator } from './bridge/actuator';
import { Platform } from './bridge/platform';
import { LessonEngine } from './engine/lesson';
import { expand } from './engine/verify';
import { labOf } from './engine/labs';
import { ProgressSync } from './engine/progressSync';
import { CoachClient } from './coach/client';
import { Copilot } from './copilot/apply';
import { Panel, type Gate } from './ui/panel';
import { Player } from './ui/player';

const content = contentJson as unknown as Content;

function learnerPackage(user: string): string {
  let u = (user || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!u) return 'my.app';
  if (!/^[a-z_]/.test(u)) u = `u${u}`;
  return `my.${u}`;
}

async function boot(): Promise<void> {
  const iframe = document.getElementById('ac-ide') as HTMLIFrameElement;
  const overlayHost = document.getElementById('ac-overlay') as HTMLElement;
  const panelRoot = document.getElementById('ac-panel') as HTMLElement;
  // The IDE starts loading in the learner's language while the language pack comes in; the panel waits for the pack.
  const lang = chooseLang();
  iframe.setAttribute('data-src', idePath(lang));
  iframe.src = idePath(lang);
  await loadPack(content);

  const frame = new IdeFrame(iframe);
  const locator = new Locator(frame, content.uiMap);
  const sensor = new Sensor(frame, locator);
  const overlay = new Overlay(overlayHost, locator);
  const actuator = new Actuator(locator, overlay, frame);
  actuator.nothingUnsaved = () => !sensor.state.unsaved.length && !sensor.projectSavePending();
  const platform = new Platform(frame);
  const vars: Record<string, string> = { learnerPkg: 'my.app', learnerTag: 'app', ns: '', user: '', userId: '', coachNs: COACH_NS, server: location.origin, wsServer: location.origin.replace(/^http/, 'ws') };
  const engine = new LessonEngine(content, { locator, sensor, platform, vars, clicks: new Set(), watched: new Set() });
  const progressSync = new ProgressSync(platform, engine);
  const coach = new CoachClient(platform);
  const copilot = new Copilot(platform, frame, actuator, (e) => coach.recordAction(e));
  let codes: Promise<Record<string, string>> | null = null;
  const player = new Player(document.getElementById('ac-stage') as HTMLElement, () => {
    codes ??= platform.document('coach/video-codes.json', COACH_NS);
    codes.catch(() => (codes = null)); // not signed in yet: ask again next time
    return codes;
  });
  const recorder = AUTHOR_MODE ? new Recorder(frame, locator, sensor, vars) : undefined;
  const panel = new Panel(panelRoot, { content, engine, locator, overlay, actuator, sensor, platform, coach, copilot, progressSync, player, recorder, vars, reloadIde: () => frame.reload(), openProject: (ns, project) => frame.open(ns, project) });

  // Settings (AI coach on/off, co-pilot on/off), read once the IDE is in the coach's namespace.
  let configLoaded = false;
  let configTried = 0;
  const loadConfig = () => {
    if (configLoaded || Date.now() - configTried < 15000) return;
    configTried = Date.now();
    coach
      .config()
      .then((cfg) => {
        configLoaded = true;
        panel.setConfig(cfg);
      })
      .catch(() => undefined);
  };

  // A sign-in completed in another tab writes IDECredentials to localStorage: reload the framed IDE.
  // Only while the frame sits on the sign-in page; the framed IDE itself writes this key while loading,
  // and reacting to that would reload it forever.
  let lastStorageReload = 0;
  window.addEventListener('storage', (e) => {
    if (e.key !== 'IDECredentials' || !e.newValue) return;
    if (frame.state !== 'login' && frame.state !== 'unreachable') return;
    if (Date.now() - lastStorageReload < 5000) return;
    lastStorageReload = Date.now();
    frame.reload();
  });

  /** The open lab has the learner work in this namespace too (lab.yaml `namespaces`). */
  const labWorksIn = (ns: string): boolean => {
    const l = engine.view().lesson;
    const lab = l ? labOf(content, l.id) : undefined;
    return !!lab?.namespaces?.some((x) => expand(x, vars) === ns);
  };
  let lastGate = '';
  const update = () => {
    const s = sensor.state;
    let gate: Gate | null = null;
    if (frame.state === 'loading') gate = { kind: 'loading' };
    else if (frame.state === 'login') gate = { kind: 'login' };
    else if (frame.state === 'unreachable') gate = { kind: 'unreachable' };
    else if (COACH_NS && s.namespace && s.namespace !== COACH_NS && !labWorksIn(s.namespace)) gate = { kind: 'namespace', ns: s.namespace };
    if (s.user) {
      vars.user = s.user;
      vars.ns = s.namespace;
      vars.userId = frame.session()?.userId || '';
      vars.learnerPkg = learnerPackage(s.user);
      vars.learnerTag = vars.learnerPkg.slice(3); // for names of namespaces the learner makes: souhail_Catalog
      // Progress and the chat belong to the coach's namespace, also while a lab has the learner in another one.
      engine.bindLearner(COACH_NS || s.namespace, s.user);
      if (coach.bind(COACH_NS || s.namespace, s.user)) panel.refreshChat();
    }
    const key = JSON.stringify(gate);
    if (key !== lastGate) {
      lastGate = key;
      panel.setGate(gate);
    }
    if (!gate && s.namespace === COACH_NS) {
      loadConfig();
      if (s.user) void progressSync.bind(s.namespace, s.user);
    }
  };
  frame.onState(update);
  sensor.onState(update);
  // Opening or leaving a lab that works in other namespaces changes the gate.
  let lastLab = '';
  engine.onChange((v) => {
    const id = (v.lesson && labOf(content, v.lesson.id)?.id) || '';
    if (id !== lastLab) {
      lastLab = id;
      update();
    }
  });

  // Debug handle for the build's own verification scripts; exposes no credentials.
  (window as any).__coach = { frame, locator, sensor, overlay, actuator, engine, panel, coach, copilot, progressSync, player, recorder, version: content.version };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => void boot());
else void boot();
