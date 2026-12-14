// Vantiq Coach: executive demo of an advanced lab done by the coach alone ("Lab: Agents and skills", AI Multi-Agent
// Architecture): every hands-on step is the coach's Do it in the real IDE, the partner only presses the buttons.
// Evaluated in the coach page while record.py captures the screen; same stage as lab-driver.js (presenter pointer,
// caption strip, slates, marks for edit.py). The page's CSP forbids inline styles: every style goes through CSSOM.
// Usage (README.md): open the project PartnerAgents in sm_Academy_Install with no my.partner.* agents, load this file,
// `await __demo.prep()`, schedule `__demo.run()` and leave the tab alone.
// Loading: the page's CSP forbids eval, the framed IDE has none. Put the file into a file input of the page and run
//   (frame.contentWindow.Function('window', 'document', 'navigator', text))(window, document, navigator)
// so it runs against the coach page (its timers belong to the IDE frame, which this lab never reloads).
// `__demo.run(['home', 'video'])` runs some scenes only (dry runs).
(() => {
  const A = window.__coach;
  const W = 1745, H = 902, CAP = 80;
  const PKG = 'my.partner';
  const LAB = 'Multi-Agent Architecture'; // the course's one lesson; its first lab is Lab 1.1: Create Agents and Skills
  const NAVY = '#12324F', AMBER = '#F5A623';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const D = (window.__demo = { marks: [], log: [], state: 'loaded', t0: Date.now() });
  const mark = (label) => D.marks.push({ t: Date.now(), label });
  const log = (s) => D.log.push(`${((Date.now() - D.t0) / 1000).toFixed(1)}s ${s}`);
  const make = (tag, styles, parent = document.body) => {
    const e = document.createElement(tag);
    Object.assign(e.style, styles);
    parent.appendChild(e);
    return e;
  };
  const FONT = 'Calibri, "Segoe UI", sans-serif';

  // ---------- stage: 16:9 frame, caption strip, slate, fast-forward badge, presenter pointer ----------
  for (const id of ['demo-caption', 'demo-slate', 'demo-ff', 'demo-cursor', 'demo-heartbeat']) document.getElementById(id)?.remove();
  for (const e of [document.body, document.getElementById('ac-root')]) Object.assign(e.style, { width: `${W}px`, height: `${H}px` });
  document.title = 'Demo recording';

  const cap = make('div', { position: 'fixed', left: '0px', top: `${H}px`, width: `${W}px`, height: `${CAP}px`, background: NAVY, color: '#fff', display: 'flex', alignItems: 'center', padding: '0 34px', boxSizing: 'border-box', zIndex: '2147483000', fontFamily: FONT });
  cap.id = 'demo-caption';
  const kick = make('div', { color: AMBER, fontSize: '14px', fontWeight: '700', letterSpacing: '3px', width: '210px', flex: 'none', textTransform: 'uppercase', transition: 'opacity .22s' }, cap);
  const capText = make('div', { fontSize: '24px', flex: '1', transition: 'opacity .22s', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }, cap);
  const brand = make('div', { color: '#9fb6cc', fontSize: '15px', letterSpacing: '2px', flex: 'none', marginLeft: '24px' }, cap);
  brand.textContent = 'VANTIQ COACH';
  kick.textContent = 'Vantiq Coach';

  const slate = make('div', { position: 'fixed', left: '0px', top: '0px', width: `${W}px`, height: `${H + CAP}px`, background: NAVY, zIndex: '2147483500', opacity: '0', transition: 'opacity .6s', pointerEvents: 'none', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '0 140px', boxSizing: 'border-box', fontFamily: FONT });
  slate.id = 'demo-slate';
  const sKick = make('div', { color: AMBER, fontSize: '19px', fontWeight: '700', letterSpacing: '5px', marginBottom: '18px' }, slate);
  const sTitle = make('div', { color: '#fff', fontSize: '58px', fontWeight: '700', lineHeight: '1.12' }, slate);
  const sSub = make('div', { color: '#E8F1FC', fontSize: '27px', marginTop: '22px', lineHeight: '1.35' }, slate);
  const sList = make('div', { display: 'flex', flexDirection: 'column', gap: '22px', marginTop: '44px' }, slate);
  /** Numbered amber markers, the deck's motif; with texts they become the slate's points. */
  function points(texts) {
    sList.replaceChildren();
    const items = texts && texts.length ? texts : ['', '', ''];
    items.forEach((t, i) => {
      const row = make('div', { display: 'flex', alignItems: 'center', gap: '22px' }, sList);
      const m = make('div', { width: '40px', height: '40px', borderRadius: '50%', background: AMBER, color: NAVY, fontWeight: '700', fontSize: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }, row);
      m.textContent = String(i + 1);
      if (t) make('div', { color: '#fff', fontSize: '29px' }, row).textContent = t;
    });
    if (!texts || !texts.length) Object.assign(sList.style, { flexDirection: 'row', gap: '14px' });
    else Object.assign(sList.style, { flexDirection: 'column', gap: '22px' });
  }

  const ff = make('div', { position: 'fixed', left: `${W / 2 - 160}px`, top: '12px', width: '320px', padding: '8px 0', borderRadius: '20px', background: 'rgba(18,50,79,.92)', color: AMBER, fontFamily: FONT, fontSize: '17px', fontWeight: '700', textAlign: 'center', zIndex: '2147483400', opacity: '0', transition: 'opacity .3s', pointerEvents: 'none' });
  ff.id = 'demo-ff';
  ff.textContent = '⏩  Sped up while the coach works';

  // Window capture sends a frame only when the window changes: keep a dot moving to the right of the recorded region.
  const beat = make('div', { position: 'fixed', left: `${W + 120}px`, top: '200px', width: '6px', height: '6px', borderRadius: '50%', background: '#9aa7b4', pointerEvents: 'none' });
  beat.id = 'demo-heartbeat';
  beat.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(40px)' }], { duration: 900, iterations: Infinity, direction: 'alternate' });

  const NS = 'http://www.w3.org/2000/svg';
  const cur = make('div', { position: 'fixed', left: '0px', top: '0px', width: '30px', height: '30px', zIndex: '2147483600', pointerEvents: 'none', transitionProperty: 'transform', transitionTimingFunction: 'cubic-bezier(.3,.7,.25,1)', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.35))' });
  cur.id = 'demo-cursor';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '30');
  svg.setAttribute('height', '30');
  const arrow = document.createElementNS(NS, 'path');
  arrow.setAttribute('d', 'M3 2 L3 19 L7.5 15 L10.5 21.5 L13.6 20.2 L10.7 13.8 L16.6 13.8 Z');
  arrow.setAttribute('fill', '#fff');
  arrow.setAttribute('stroke', '#111');
  arrow.setAttribute('stroke-width', '1.4');
  arrow.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(arrow);
  cur.appendChild(svg);
  const TIP = { x: 3.75, y: 2.5 };
  D.pos = { x: 980, y: 520 };
  const place = (x, y) => {
    cur.style.transform = `translate(${x - TIP.x}px, ${y - TIP.y}px)`;
    D.pos = { x, y };
  };
  place(D.pos.x, D.pos.y);

  // ---------- primitives ----------
  const frameOf = (doc) => [...document.querySelectorAll('iframe')].find((f) => f.contentDocument === doc);
  const rectOf = (e) => {
    const r = e.getBoundingClientRect();
    if (e.ownerDocument === document) return r;
    const f = frameOf(e.ownerDocument).getBoundingClientRect();
    return { left: f.left + r.left, top: f.top + r.top, width: r.width, height: r.height };
  };
  const pointOf = (e) => {
    const r = rectOf(e);
    return { x: r.left + (r.width > 170 ? 60 : r.width / 2), y: r.top + r.height / 2 };
  };
  const visible = (e) => {
    if (!e) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  async function moveTo(x, y, speed = 1) {
    const d = Math.hypot(x - D.pos.x, y - D.pos.y);
    const ms = Math.round(Math.min(1150, Math.max(380, 300 + d * 0.42)) * speed);
    cur.style.transitionDuration = `${ms}ms`;
    place(x, y);
    await sleep(ms + 80);
  }
  const moveOver = async (e, dx = 0, dy = 0) => {
    const p = pointOf(e);
    await moveTo(p.x + dx, p.y + dy);
  };
  function ripple(x, y) {
    const ring = make('div', { position: 'fixed', left: `${x - 18}px`, top: `${y - 18}px`, width: '36px', height: '36px', borderRadius: '50%', border: `3px solid ${AMBER}`, boxSizing: 'border-box', zIndex: '2147483590', pointerEvents: 'none' });
    ring.animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.5)', opacity: 0 }], { duration: 520, easing: 'ease-out' }).onfinish = () => ring.remove();
    svg.animate([{ transform: 'scale(1)' }, { transform: 'scale(.82)' }, { transform: 'scale(1)' }], { duration: 200 });
  }
  /** Move to an element and click it: IDE elements the way the coach's actuator does, shell buttons directly. */
  async function click(e, pauseAfter = 350) {
    if (!e) throw new Error('click: no element');
    await moveOver(e);
    await sleep(120);
    ripple(D.pos.x, D.pos.y);
    if (e.ownerDocument === document) e.click();
    else A.actuator.press(e);
    await sleep(pauseAfter);
  }
  /** Click whatever the IDE shows at a page point (an empty spot closes open menus). */
  async function clickFrameAt(x, y) {
    await moveTo(x, y);
    await sleep(120);
    ripple(x, y);
    const f = document.querySelector('iframe');
    const fr = f.getBoundingClientRect();
    const d = f.contentDocument;
    d.elementFromPoint(x - fr.left, y - fr.top)?.dispatchEvent(new d.defaultView.MouseEvent('click', { bubbles: true }));
    await sleep(400);
  }
  /** Type into an input or textarea one character at a time, so AngularJS sees every keystroke. */
  async function type(e, text, { clear = true } = {}) {
    await click(e, 200);
    const w = e.ownerDocument.defaultView;
    e.focus();
    const proto = e.tagName === 'TEXTAREA' ? w.HTMLTextAreaElement.prototype : w.HTMLInputElement.prototype;
    const set = Object.getOwnPropertyDescriptor(proto, 'value').set;
    let v = clear ? '' : e.value;
    set.call(e, v);
    e.dispatchEvent(new w.Event('input', { bubbles: true }));
    for (const ch of text) {
      v += ch;
      set.call(e, v);
      e.dispatchEvent(new w.Event('input', { bubbles: true }));
      await sleep(ch === ' ' ? 95 : 48 + Math.random() * 62);
    }
    e.dispatchEvent(new w.Event('change', { bubbles: true }));
    await sleep(250);
  }
  async function caption(k, t) {
    kick.style.opacity = '0';
    capText.style.opacity = '0';
    await sleep(230);
    kick.textContent = k;
    capText.textContent = t;
    kick.style.opacity = '1';
    capText.style.opacity = '1';
    log(`caption: ${t}`);
  }
  async function showSlate(k, title, sub, ms, list) {
    sKick.textContent = k;
    sTitle.textContent = title;
    sSub.textContent = sub || '';
    points(list);
    slate.style.opacity = '1';
    await sleep(650);
    mark(`slate:${title}`);
    await sleep(ms);
  }
  async function hideSlate() {
    slate.style.opacity = '0';
    await sleep(650);
  }
  async function waitFor(fn, ms, what) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (D.abort) throw new Error('aborted');
      let v = null;
      try {
        v = fn();
      } catch {
        v = null;
      }
      if (v) return v;
      await sleep(150);
    }
    throw new Error(`timed out waiting for ${what}`);
  }
  /** A wait that edit.py shortens to about 5 s, with a badge saying so. */
  async function fastForward(fn, ms, what, badge = '⏩  Sped up while Vantiq saves the agent') {
    // Inside a 3× stretch, its badge comes back afterwards.
    const was = { text: ff.textContent, opacity: ff.style.opacity };
    ff.textContent = badge;
    mark('ff-start');
    ff.style.opacity = '1';
    try {
      return await waitFor(fn, ms, what);
    } finally {
      ff.textContent = was.text;
      ff.style.opacity = was.opacity === '1' ? '1' : '0';
      mark('ff-end');
    }
  }
  /** A stretch that edit.py plays 3 times as fast ("fast-start" to "fast-end"), with a badge saying so. */
  function fast(on, badge) {
    if (on) ff.textContent = badge;
    ff.style.opacity = on ? '1' : '0';
    mark(on ? 'fast-start' : 'fast-end');
  }
  const ideModalOpen = () => [...document.querySelector('iframe').contentDocument.querySelectorAll('.modal')].some((m) => visible(m));
  const panel = () => document.getElementById('ac-panel');
  const button = (label, root = panel()) => [...root.querySelectorAll('button')].find((b) => (label instanceof RegExp ? label.test(b.textContent.trim()) : b.textContent.trim() === label) && visible(b) && !b.disabled);
  // The lesson's row on the home screen (a unit since 2026-12-14); Start is inside it once it is unfolded (its course may be folded too).
  const labCard = () => [...document.querySelectorAll('.ac-labrow')].find((c) => (c.querySelector('.ac-labrow-head')?.textContent || '').includes(LAB));
  const unfoldLab = async (course) => {
    if (!labCard()) {
      const head = await waitFor(() => [...document.querySelectorAll('.ac-course')].find((b) => b.textContent.includes(course) && b.getAttribute('aria-expanded') === 'false'), 4000, 'course');
      head.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await pause(900);
      await click(head, 900);
    }
    const row = await waitFor(labCard, 6000, 'lab row');
    if (!row.classList.contains('open')) await click(row.querySelector('.ac-labrow-head'), 900);
    return waitFor(() => (labCard()?.classList.contains('open') ? labCard() : null), 4000, 'lab details');
  };
  const anchor = (id) => {
    const e = A.locator.resolve(id);
    return visible(e) ? e : null;
  };
  const step = () => A.engine.lesson && A.engine.lesson.steps[A.engine.index];
  const stepId = () => step()?.id || null;
  const lessonId = () => A.engine.lesson?.id || null;
  const chatLog = () => document.querySelector('.ac-chat-log');
  function scrollChat(top) {
    chatLog().scrollTo({ top, behavior: 'smooth' });
    return sleep(900);
  }
  const chip = (re) => [...document.querySelectorAll('.ac-suggest button')].find((b) => re.test(b.textContent) && visible(b));
  const coachMessages = () => document.querySelectorAll('.ac-msg.coach:not(.thinking)').length;
  /** Wait until the lesson moves past `id` (the step ticked and the engine went on). */
  const past = (id, ms = 15000) => waitFor(() => stepId() !== id || A.engine.index >= (A.engine.lesson?.steps.length || 0), ms, `past ${id}`);
  /** The partner presses a step-card button and waits for the step to be done. */
  async function stepButton(label, id, ms) {
    await click(await waitFor(() => button(label), 10000, label), 250);
    await past(id, ms);
  }
  /** Do it on step `id`, then wait until the coach has finished and the IDE has no dialog open (an agent is saved). */
  async function doIt(id, ms = 60000) {
    await stepButton('Do it', id, ms);
    if (ideModalOpen()) await fastForward(() => !ideModalOpen(), 90000, 'the IDE');
    await waitFor(() => !A.panel.busy, 15000, 'the coach');
  }
  const pause = (ms) => sleep(ms);
  /** Into a section: the coach opens it by itself, or shows a card to go on (pressed here). */
  async function toSection(id) {
    const go = await waitFor(() => (lessonId() === id ? 'there' : button(/^(Start the hands-on part|Continue to section|Continue|Next section|Start the next section|Next:|Go on|Start section)/)), 12000, `section ${id}`);
    if (go !== 'there') {
      await click(go, 900);
      await waitFor(() => lessonId() === id, 10000, `section ${id}`);
    }
  }
  D.api = { moveTo, moveOver, click, clickFrameAt, type, caption, showSlate, hideSlate, waitFor, button, anchor, labCard, stepId, lessonId, ripple, scrollChat, place, chip };

  // ---------- starting state (run before the recording) ----------
  D.prep = async () => {
    // The learner is shown as my.partner.
    Object.defineProperty(A.panel['d'].vars, 'learnerPkg', { get: () => PKG, set: () => {}, configurable: true });
    A.panel.scope = () => [`${PKG}.*`];
    // The partner did the OpenAI-key lab earlier (this lab names their model but never calls it): no key card.
    A.panel.goOnWithout.add('multi-agent-1');
    A.engine.exit();
    A.panel.choosePath('ai'); // the home screen shows the learner's path (since 2026-12-09)
    // 'demonstrate' is the switch's Guide (Guide and Show me were merged on 2026-12-03).
    A.panel.setMode('demonstrate');
    A.panel.clearChat();
    // The lab from the start: no progress in its sections, no video watched.
    for (const id of ['multi-agent-1-video', 'mas-orchestrator', 'mas-experts']) {
      delete A.engine.progress[id];
      A.engine.save(id);
    }
    localStorage.removeItem('vantiqAcademy.v1.videos');
    A.engine.emit();
    A.overlay.clear?.();
    A.overlay.hideCursor();
    slate.style.opacity = '0';
    ff.style.opacity = '0';
    D.error = null;
    panel().querySelector('.ac-main')?.scrollTo({ top: 0 });
    place(1060, 470);
    caption('Vantiq Coach', 'The coach builds an AI agent system in the real Vantiq IDE');
    D.state = 'ready';
    const card = labCard();
    return { mode: A.panel.mode, lab: !!card, buttons: card ? [...card.querySelectorAll('button')].map((b) => b.textContent.trim()) : [] };
  };

  // ---------- the demo ----------
  const SCENES = [
    ['intro', async () => {
      mark('start');
      await showSlate('VANTIQ COACH', 'The coach builds a multi-agent AI system, by itself', 'An advanced lab from Vantiq’s AI Multi-Agent Architecture course, done live in the real Vantiq IDE.', 4600);
      await caption('One link', 'The real Vantiq IDE, signed in as the partner, with the coach beside it.');
      await hideSlate();
      await pause(700);
      await moveTo(640, 360);
      await pause(800);
      await moveTo(1520, 260);
      await pause(1400);
    }],
    ['home', async () => {
      await caption('The lab', 'Three AI agents: one that takes every question, and two experts it can ask.');
      const card = await unfoldLab('AI Multi-Agent Architecture');
      card.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await pause(1000);
      await moveOver(card, 40, -20);
      await pause(2200);
      await click(await waitFor(() => button('Start', labCard()) || button('Resume', labCard()), 4000, 'Start lab'), 1400);
    }],
    ['video', async () => {
      await caption('Learn', 'It opens with Vantiq’s own lecture on agents, played over the IDE.');
      await click(await waitFor(() => button(/Watch the video/), 6000, 'Watch'), 600);
      await pause(5500);
      const first = stepId();
      await click(await waitFor(() => button(/watched it/, document), 6000, 'watched'), 300);
      await waitFor(() => stepId() !== first || lessonId() !== 'multi-agent-1-video', 8000, 'after the video');
    }],
    ['orchestrator', async () => {
      await toSection('mas-orchestrator');
      await caption('Do it', 'Every step has a “Do it” button. This time the partner lets the coach do the whole lab.');
      await pause(2600);
      if (stepId() === 'project') await stepButton('Next', 'project');
      await pause(900);
      await caption('Do it', 'The coach creates the first agent through the IDE’s own menus and dialog.');
      await doIt('new');
      await caption('Do it', 'It says what the agent is for: other agents read this to decide who answers.');
      await doIt('describe');
      await caption('Do it', 'It connects the agent to the partner’s own AI model, in the agent’s settings.');
      await doIt('model');
      await caption('Verified', 'Each step ticks only when the Vantiq server has the result.');
      await pause(2200);
      await stepButton('Finish', 'made');
      await pause(900);
    }],
    ['time', async () => {
      await toSection('mas-experts');
      await caption('Do it', 'Next, an expert agent that knows the time.');
      await pause(1200);
      await doIt('time');
      await caption('Do it', 'Its description, the tag “expert” the others look for, and its model.');
      await doIt('timesetup');
      await caption('Do it', 'It writes the expert’s skill in the IDE’s code editor; Vantiq compiles it.');
      await doIt('checktime');
      await caption('Do it', 'It makes the procedure a skill, with example questions the model learns from.');
      await doIt('timeskill');
      await pause(1200);
    }],
    ['weather', async () => {
      await caption('Do it', 'The same four steps for a weather expert, shown at 3× speed.');
      fast(true, '⏩  3× speed: the same steps for the weather expert');
      try {
        for (const id of ['weather', 'weathersetup', 'checkweather', 'weatherskill']) await doIt(id);
      } finally {
        fast(false);
      }
      await pause(800);
    }],
    ['complete', async () => {
      await caption('Done', 'Three agents built and checked on the server, without the partner typing a line.');
      if (stepId() === 'card') await stepButton('Finish', 'card');
      panel().querySelector('.ac-main')?.scrollTo({ top: 0, behavior: 'smooth' });
      await pause(1200);
      const done = [...panel().querySelectorAll('*')].find((e) => /^Lab complete/.test((e.textContent || '').trim()) && e.children.length < 3 && visible(e));
      if (done) await moveOver(done);
      await pause(1800);
      // The result in the IDE: the time expert's skill, on its Interface tab.
      await A.actuator.run({ type: 'openResource', resource: 'services', id: `${PKG}.TimeExpert` });
      const tab = anchor('svc.tab.interface');
      if (tab) await click(tab, 900);
      const skills = anchor('svc.iface.skills');
      if (skills) await moveOver(skills, 20, 0);
      await pause(3600);
    }],
    ['outro', async () => {
      await showSlate('WHAT THIS SHOWS', 'The coach can do the work, not just describe it', '', 6600, [
        'It operates the real IDE: menus, dialogs, code editor, settings',
        'Every step is checked on the Vantiq server, not just clicked through',
        'Partners watch, take over at any step, or let it finish',
      ]);
      await showSlate('VANTIQ COACH', 'Ready for a first partner cohort', 'All 43 hands-on labs of the partner courses · runs today on Vantiq 1.45', 4200);
      mark('end');
    }],
  ];

  /** Run the demo; `only` limits it to some scenes (dry runs). */
  D.run = async (only) => {
    D.t0 = Date.now();
    D.marks = [];
    D.log = [];
    D.error = null;
    try {
      for (const [name, fn] of SCENES) {
        if (only && !only.includes(name)) continue;
        D.state = name;
        mark(`scene:${name}`);
        log(`scene ${name}`);
        await fn();
      }
      D.state = 'done';
    } catch (err) {
      D.error = String(err && err.message ? err.message : err);
      log(`ERROR ${D.error} (lesson ${lessonId()}, step ${stepId()})`);
      log(`buttons: ${[...panel().querySelectorAll('button')].filter(visible).map((b) => b.textContent.trim().slice(0, 40)).join(' | ')}`);
      D.state = 'failed';
      mark('failed');
    }
  };
  return 'agents driver loaded';
})();
