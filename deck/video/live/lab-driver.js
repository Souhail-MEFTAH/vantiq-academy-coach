// Vantiq Coach: executive demo of one complete lab ("Find your way around the IDE"), evaluated in the coach page while
// record.py captures the screen. Same stage as driver.js (presenter pointer, caption strip, slates, marks for edit.py),
// with captions written for executives. The page's CSP forbids inline styles: every style goes through CSSOM.
// Usage (README.md): load this file, `await __demo.prep()`, schedule `__demo.run()` and leave the tab alone.
// Loading: the page's CSP forbids eval, the framed IDE has none. Put the file into a file input of the page and run
//   (frame.contentWindow.Function('window', 'document', 'navigator', text))(window, document, navigator)
// so it runs against the coach page (its timers belong to the IDE frame, which this lab never reloads).
// `__demo.run(['home', 'video'])` runs some scenes only (dry runs). The AI scenes ('ask', 'copilot') need dev's GenAI
// service; `__demo.run(null, { ai: false })` leaves them out.
(() => {
  const A = window.__coach;
  const W = 1745, H = 902, CAP = 80;
  const PKG = 'my.partner';
  const LAB = 'Find your way around the IDE';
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
  async function fastForward(fn, ms, what) {
    mark('ff-start');
    ff.style.opacity = '1';
    try {
      return await waitFor(fn, ms, what);
    } finally {
      ff.style.opacity = '0';
      mark('ff-end');
    }
  }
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
    await click(await waitFor(() => button(label), 6000, label), 250);
    await past(id, ms);
  }
  const pause = (ms) => sleep(ms);
  /** Into a section: the coach opens it by itself, or shows a card to go on (pressed here). */
  async function toSection(id) {
    const go = await waitFor(() => (lessonId() === id ? 'there' : button(/^(Start the hands-on part|Continue|Next section|Start the next section|Next:|Go on|Start section)/)), 12000, `section ${id}`);
    if (go !== 'there') {
      await click(go, 900);
      await waitFor(() => lessonId() === id, 10000, `section ${id}`);
    }
  }
  D.api = { moveTo, moveOver, click, clickFrameAt, type, caption, showSlate, hideSlate, waitFor, button, anchor, labCard, stepId, lessonId, ripple, scrollChat, place, chip };

  // ---------- starting state (run before the recording) ----------
  D.prep = async () => {
    // The learner is shown as my.partner; the co-pilot may change my.partner.* only.
    Object.defineProperty(A.panel['d'].vars, 'learnerPkg', { get: () => PKG, set: () => {}, configurable: true });
    A.panel.scope = () => [`${PKG}.*`];
    // A scripted click carries no user activation, so the real clipboard would refuse it (a real click works).
    Object.defineProperty(navigator.clipboard, 'writeText', { value: async () => undefined, configurable: true });
    A.engine.exit();
    A.panel.choosePath('server'); // the home screen shows the learner's path (since 2026-12-09)
    // 'demonstrate' is the switch's Guide (Guide and Show me were merged on 2026-12-03).
    A.panel.setMode('demonstrate');
    A.panel.clearChat();
    localStorage.removeItem('vantiqAcademy.v1.copilotConsent');
    // The lab from the start: no progress in its sections, no video watched.
    for (const id of ['ide-basics-video', 't1-0-ide-tour', 't1-p-schema-type']) {
      delete A.engine.progress[id];
      A.engine.save(id);
    }
    localStorage.removeItem('vantiqAcademy.v1.videos');
    A.engine.emit();
    A.overlay.clear?.();
    A.overlay.hideCursor();
    slate.style.opacity = '0';
    D.error = null;
    panel().querySelector('.ac-main')?.scrollTo({ top: 0 });
    place(1060, 470);
    caption('Vantiq Coach', 'Hands-on training inside the real Vantiq IDE');
    D.state = 'ready';
    const card = labCard();
    return { mode: A.panel.mode, lab: !!card, buttons: card ? [...card.querySelectorAll('button')].map((b) => b.textContent.trim()) : [] };
  };

  // ---------- the demo ----------
  const SCENES = [
    ['intro', async () => {
      mark('start');
      await showSlate('VANTIQ COACH', 'Hands-on training inside the real Vantiq IDE', 'A new partner completes their first lab, start to finish.', 4200);
      await caption('One link', 'The partner opens one link: the real Vantiq IDE, signed in as them, with the coach beside it.');
      await hideSlate();
      await pause(700);
      await moveTo(700, 420);
      await pause(700);
      await moveTo(1520, 260);
      await pause(1600);
    }],
    ['home', async () => {
      await caption('Curriculum', "Every hands-on lab of Vantiq's partner courses, in the order partners take them.");
      const card = await unfoldLab('Getting started with Vantiq');
      card.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await pause(900);
      await moveOver(card, 40, -20);
      await pause(1800);
      await click(await waitFor(() => button('Start', labCard()) || button('Resume', labCard()), 4000, 'Start lab'), 1400);
    }],
    ['video', async () => {
      await caption('Learn', "Each lab opens with Vantiq's own short lecture, played right over the IDE.");
      const watch = await waitFor(() => button(/Watch the video/), 6000, 'Watch');
      await click(watch, 600);
      await pause(7000);
      await caption('Learn', 'Partners watch now or later; the coach remembers where they stopped.');
      await pause(2500);
      const first = stepId();
      await click(await waitFor(() => button(/watched it/, document), 6000, 'watched'), 300);
      // The second video: a moment of it, then marked watched (the panel redraws first: wait for the next step).
      await waitFor(() => stepId() !== first, 8000, 'second video step');
      await pause(1200);
      if (lessonId() === 'ide-basics-video') {
        const second = stepId();
        await click(await waitFor(() => button(/Watch the video/), 6000, 'second Watch'), 2500);
        await click(await waitFor(() => button(/watched it/, document), 6000, 'watched'), 300);
        await waitFor(() => stepId() !== second, 8000, 'after the videos');
      }
    }],
    ['tour', async () => {
      await toSection('t1-0-ide-tour');
      await caption('Guided', 'Then hands-on: the coach points at the exact control, in the partner’s own IDE.');
      await pause(2600);
      if (stepId() === 'welcome') await stepButton('Next', 'welcome');
      await pause(1200);
      await click(anchor('nav.projects'), 300);
      await caption('Self-checking', 'The step ticks itself the moment the partner does it. Nobody has to check the work.');
      await past('projects');
      await pause(1400);
      await click(await waitFor(() => anchor('nav.add'), 4000, 'Add'), 300);
      await past('add');
      await pause(1100);
      await clickFrameAt(820, 600);
      await caption('Do it', 'Short on time? “Do it” performs the step in front of the partner.');
      for (const id of ['show', 'test', 'admin']) {
        if (stepId() !== id) continue;
        await stepButton('Do it', id);
        await pause(700);
        await clickFrameAt(820, 600);
      }
      await caption('Guided', 'Each step explains what the partner is looking at, in plain words.');
      for (const id of ['namespace', 'contents', 'debug']) if (stepId() === id) {
        await pause(1500);
        await stepButton('Next', id);
      }
      if (stepId() === 'help') {
        await stepButton('Do it', 'help');
        await pause(600);
        await clickFrameAt(820, 600);
      }
    }],
    ['schema', async () => {
      await toSection('t1-p-schema-type');
      await caption('Real work', 'Next: create a real data type in the partner’s own namespace.');
      await pause(2200);
      if (stepId() === 'open-project') await stepButton('Next', 'open-project');
      await pause(1600);
      if (stepId() === 'why') await stepButton('Next', 'why');
      await caption('Real work', 'The partner follows the step: Add ▸ Type…');
      await click(await waitFor(() => anchor('nav.add'), 4000, 'Add'), 450);
      await click(await waitFor(() => anchor('nav.add.type'), 4000, 'Add > Type'), 300);
      await past('open-add-type');
      await pause(900);
      await click(await waitFor(() => anchor('dialog.addResource.new'), 5000, '+ New Type'), 300);
      await past('new-type');
      await pause(800);
      await caption('Do it', 'The coach fills in the IDE’s own dialog, field by field, so the partner sees every action.');
      await stepButton('Do it', 'fill-type', 30000);
      await caption('Do it', 'It adds a property, sets its type, and saves.');
      for (const id of ['add-property', 'property-fill', 'change-type']) if (stepId() === id) {
        await pause(600);
        await stepButton('Do it', id, 25000);
      }
      if (stepId() === 'save') {
        await caption('Verified', 'Saved, then checked on the server: the type really exists, with the right property.');
        await stepButton('Do it', 'save', 30000);
      }
      await pause(1800);
    }],
    ['ask', async () => {
      await caption('Ask the coach', 'Questions get answers from Vantiq’s own documentation.');
      const q = chip(/schema type/) || chip(/another way/) || chip(/./);
      const before = coachMessages();
      if (q) await click(q, 300);
      else {
        await type(document.querySelector('.ac-chat-input'), 'What is a schema type for?');
        await click(button('Ask'), 300);
      }
      await caption('Ask the coach', 'While it works, it shows what it is doing: reading the step, searching the documentation…');
      await pause(1500);
      await fastForward(() => !document.querySelector('.ac-msg.thinking') && coachMessages() > before, 120000, 'coach answer');
      const msg = [...document.querySelectorAll('.ac-msg.coach:not(.thinking)')].pop();
      const src = msg.querySelector('.ac-sources');
      // An answer drawn from the partner's own work may come without sources: say only what is on screen.
      await caption('Ask the coach', src ? 'Plain-language answers, with the documents they come from.' : 'Plain-language answers that know the partner’s own work: here, the type they just made.');
      await scrollChat(msg.offsetTop - 12);
      await pause(3200);
      if (src) {
        await scrollChat(chatLog().scrollHeight);
        await moveOver(src.querySelector('.ac-chip') || src);
        await pause(2200);
      }
    }],
    ['copilot', async () => {
      await caption('Co-pilot', 'Co-pilot makes changes for the partner, with their consent.');
      await click(document.querySelector('.ac-seg[data-mode="copilot"]'), 900);
      const on = await waitFor(() => button('Turn on Co-pilot'), 4000, 'consent card');
      await moveOver(on, 0, -60);
      await pause(2600);
      await click(on, 800);
      await caption('Co-pilot', 'The partner asks in plain words.');
      let before = coachMessages();
      await type(document.querySelector('.ac-chat-input'), 'Add a String property called breed to DogSchema');
      await pause(300);
      await click(button('Ask'), 300);
      await caption('Co-pilot', 'The coach reads the type as it is now…');
      const answered = () => !document.querySelector('.ac-msg.thinking') && coachMessages() > before;
      await fastForward(() => button('Apply') || answered(), 150000, 'proposal');
      if (!button('Apply')) {
        before = coachMessages();
        await type(document.querySelector('.ac-chat-input'), 'Please propose it as a change I can apply.');
        await click(button('Ask'), 300);
        await fastForward(() => button('Apply'), 150000, 'proposal');
      }
      await caption('Co-pilot', 'It shows the exact change. Nothing happens until the partner clicks Apply.');
      const card = [...document.querySelectorAll('.ac-proposal')].pop();
      await scrollChat(card.offsetTop - 40);
      await pause(1200);
      await moveOver(card.querySelector('pre') || card, 40, 0);
      await pause(3400);
      await click(button('Apply'), 300);
      // The card turns "applied" once the coach has reopened the type's pane, on its General tab.
      await waitFor(() => document.querySelector('.ac-proposal.applied'), 30000, 'applied');
      await caption('Co-pilot', 'Applied and refreshed in the IDE. Undo is one click, and every change is logged.');
      await pause(1600);
      // Show the change where the partner would look for it: the new property in the type's Properties tab.
      await click(await waitFor(() => anchor('typePane.propertiesTab'), 8000, 'Properties tab'), 900);
      const row = await waitFor(() => {
        const frameDoc = document.querySelector('iframe').contentDocument;
        return [...frameDoc.querySelectorAll('td, span')].find((e) => e.children.length === 0 && e.textContent.trim() === 'breed' && visible(e));
      }, 8000, 'breed row').catch(() => null);
      if (row) await moveOver(row, 20, 0);
      await pause(3400);
    }],
    ['complete', async () => {
      await caption('Progress', 'Lab complete. Progress is saved, and partner managers see where people get stuck.');
      panel().querySelector('.ac-main')?.scrollTo({ top: 0, behavior: 'smooth' });
      await pause(1200);
      const done = [...panel().querySelectorAll('*')].find((e) => /^Lab complete/.test((e.textContent || '').trim()) && e.children.length < 3 && visible(e));
      if (done) await moveOver(done);
      await pause(3600);
    }],
    ['outro', async () => {
      await showSlate('WHAT THIS CHANGES', 'Partners learn by doing, in the product they will sell', '', 6200, [
        'Training happens inside the real Vantiq IDE, not beside it',
        'Every step is checked automatically, on the server',
        'Help on demand: Show me, Do it, the AI coach and its co-pilot',
      ]);
      await showSlate('VANTIQ COACH', 'Ready for a first partner cohort', 'All 43 hands-on labs of the partner courses · runs today on Vantiq 1.45', 4200);
      mark('end');
    }],
  ];

  /** Run the demo; `only` limits it to some scenes (dry runs); `{ ai: false }` leaves out the scenes that need GenAI. */
  D.run = async (only, { ai = true } = {}) => {
    D.t0 = Date.now();
    D.marks = [];
    D.log = [];
    D.error = null;
    try {
      for (const [name, fn] of SCENES) {
        if (only && !only.includes(name)) continue;
        if (!ai && (name === 'ask' || name === 'copilot')) continue;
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
  return 'lab driver loaded';
})();
