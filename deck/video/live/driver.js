// Vantiq Academy Coach: live demo driver. Evaluated in the coach page (Chrome extension or DevTools) while
// record.py captures the screen. It draws a presenter pointer, clicks real controls, types character by character,
// shows captions and title slates, and marks the model waits (window.__demo.marks) so the edit can speed them up.
// The page's CSP forbids inline styles and style elements, so every style is set through CSSOM or el.animate.
// Usage: see README.md. Paste this file, `await __demo.prep()`, then schedule `__demo.run()` and leave the tab alone
// (`__demo.run(['ask', 'copilot'])` runs only those scenes, for dry runs):
// every extension call shows Chrome's "started debugging this browser" bar, which pushes the page down for ~25 s.
(() => {
  const A = window.__coach;
  const W = 1745, H = 902, CAP = 80;
  const PKG = 'my.partner';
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

  // ---------- stage: 16:9 frame, caption strip, slate, fast-forward badge, presenter pointer ----------
  for (const id of ['m1', 'm2', 'demo-caption', 'demo-slate', 'demo-ff', 'demo-cursor']) document.getElementById(id)?.remove();
  for (const e of [document.body, document.getElementById('ac-root')]) Object.assign(e.style, { width: `${W}px`, height: `${H}px` });
  document.title = 'Demo recording';

  const cap = make('div', { position: 'fixed', left: '0px', top: `${H}px`, width: `${W}px`, height: `${CAP}px`, background: '#12324F', color: '#fff', display: 'flex', alignItems: 'center', padding: '0 34px', boxSizing: 'border-box', zIndex: '2147483000', fontFamily: 'Calibri, "Segoe UI", sans-serif' });
  cap.id = 'demo-caption';
  const kick = make('div', { color: '#F5A623', fontSize: '14px', fontWeight: '700', letterSpacing: '3px', width: '210px', flex: 'none', textTransform: 'uppercase', transition: 'opacity .22s' }, cap);
  const capText = make('div', { fontSize: '23px', flex: '1', transition: 'opacity .22s', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }, cap);
  kick.textContent = 'Vantiq Academy';

  const slate = make('div', { position: 'fixed', left: '0px', top: '0px', width: `${W}px`, height: `${H + CAP}px`, background: '#12324F', zIndex: '2147483500', opacity: '0', transition: 'opacity .6s', pointerEvents: 'none', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '0 130px', boxSizing: 'border-box', fontFamily: 'Calibri, "Segoe UI", sans-serif' });
  slate.id = 'demo-slate';
  const sKick = make('div', { color: '#F5A623', fontSize: '19px', fontWeight: '700', letterSpacing: '5px', marginBottom: '18px' }, slate);
  const sTitle = make('div', { color: '#fff', fontSize: '60px', fontWeight: '700', lineHeight: '1.1' }, slate);
  const sSub = make('div', { color: '#E8F1FC', fontSize: '28px', marginTop: '22px' }, slate);
  const sBar = make('div', { display: 'flex', gap: '14px', marginTop: '46px' }, slate);
  for (let i = 1; i <= 3; i++) {
    const m = make('div', { width: '34px', height: '34px', borderRadius: '50%', background: '#F5A623', color: '#12324F', fontWeight: '700', fontSize: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center' }, sBar);
    m.textContent = String(i);
  }

  const ff = make('div', { position: 'fixed', left: `${W / 2 - 150}px`, top: '12px', width: '300px', padding: '8px 0', borderRadius: '20px', background: 'rgba(18,50,79,.92)', color: '#F5A623', fontFamily: 'Calibri, "Segoe UI", sans-serif', fontSize: '17px', fontWeight: '700', textAlign: 'center', zIndex: '2147483400', opacity: '0', transition: 'opacity .3s', pointerEvents: 'none' });
  ff.id = 'demo-ff';
  ff.textContent = '⏩  Sped up while the coach thinks';

  // Window capture sends a frame only when the window changes: keep a dot moving to the right of the recorded region.
  document.getElementById('demo-heartbeat')?.remove();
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
    const ring = make('div', { position: 'fixed', left: `${x - 18}px`, top: `${y - 18}px`, width: '36px', height: '36px', borderRadius: '50%', border: '3px solid #F5A623', boxSizing: 'border-box', zIndex: '2147483590', pointerEvents: 'none' });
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
  async function showSlate(k, title, sub, ms) {
    sKick.textContent = k;
    sTitle.textContent = title;
    sSub.textContent = sub;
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
  const panel = () => document.getElementById('ac-panel');
  const button = (label, root = panel()) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === label && visible(b) && !b.disabled);
  const lessonButton = (title) => {
    const card = [...document.querySelectorAll('.ac-lesson')].find((c) => c.querySelector('strong')?.textContent === title);
    return card?.querySelector('button');
  };
  const anchor = (id) => {
    const e = A.locator.resolve(id);
    return visible(e) ? e : null;
  };
  const seg = (mode) => document.querySelector(`.ac-seg[data-mode="${mode}"]`);
  const stepIndex = () => A.engine.index;
  const chatLog = () => document.querySelector('.ac-chat-log');
  function scrollChat(top) {
    chatLog().scrollTo({ top, behavior: 'smooth' });
    return sleep(900);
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
  const chip = (re) => [...document.querySelectorAll('.ac-suggest button')].find((b) => re.test(b.textContent) && visible(b));
  const coachMessages = () => document.querySelectorAll('.ac-msg.coach:not(.thinking)').length;
  const editor = () => [...document.querySelector('iframe').contentDocument.querySelectorAll('.CodeMirror')].find(visible);
  D.api = { moveTo, moveOver, click, clickFrameAt, type, caption, showSlate, hideSlate, waitFor, button, anchor, seg, ripple, scrollChat, lessonButton, place, chip };

  // ---------- starting state (run before the recording) ----------
  D.prep = async () => {
    // The learner is shown as my.partner; the co-pilot may change my.partner.* only.
    Object.defineProperty(A.panel['d'].vars, 'learnerPkg', { get: () => PKG, set: () => {}, configurable: true });
    A.panel.scope = () => [`${PKG}.*`];
    // A scripted click carries no user activation, so the real clipboard would refuse it. Let Copy succeed as it
    // does for a person (verified separately with a real click); nothing else changes.
    Object.defineProperty(navigator.clipboard, 'writeText', { value: async () => undefined, configurable: true });
    A.engine.exit();
    A.panel.setMode('guide');
    A.panel.clearChat();
    localStorage.removeItem('vantiqAcademy.v1.copilotConsent');
    const now = Date.now();
    A.engine.progress['t1-0-ide-tour'] = { step: 2, done: false, completed: ['welcome', 'projects'], startedAt: now - 180000 };
    A.engine.progress['t1-p-schema-type'] = { step: 2, done: false, completed: ['open-project', 'why'], startedAt: now - 90000 };
    A.engine.save('t1-0-ide-tour');
    A.engine.save('t1-p-schema-type');
    A.engine.emit();
    A.overlay.clear?.();
    A.overlay.hideCursor();
    slate.style.opacity = '0';
    D.error = null;
    panel().querySelector('.ac-main')?.scrollTo({ top: 0 });
    place(1060, 470);
    caption('Vantiq Academy', 'Live demo');
    D.state = 'ready';
    return { mode: A.panel.mode, tour: A.engine.progress['t1-0-ide-tour'].step, schema: A.engine.progress['t1-p-schema-type'].step };
  };

  // ---------- the demo ----------
  const SCENES = [
    ['intro', async () => {
      mark('start');
      await showSlate('VANTIQ ACADEMY', 'Vantiq Academy Coach', 'Live demo: partner training inside the real Vantiq IDE', 3600);
      await caption('One page', 'Partners open one link: the real Vantiq IDE, signed in as them, with the coach beside it.');
      await hideSlate();
      await sleep(600);
      await moveTo(620, 420);
      await sleep(500);
      await moveTo(1500, 300);
      await sleep(1400);
    }],
    ['tour', async () => {
      await caption('Guided lessons', "Each lesson step points at the exact control it is about, in the partner's own IDE.");
      await click(lessonButton('Tour the Vantiq IDE'), 1600);
      await caption('Guide mode', 'The partner does every click. This step asks them to open Add…');
      await sleep(900);
      await click(anchor('nav.add'), 300);
      await caption('Guide mode', '…and the step ticks itself the moment they do. Nobody has to check the work.');
      await waitFor(() => stepIndex() === 3, 8000, 'tour step show');
      await sleep(1300);
      await click(anchor('nav.show'), 300);
      await waitFor(() => stepIndex() === 4, 8000, 'tour step test');
      await sleep(900);
      await clickFrameAt(820, 560);
      await click(button('← All lessons'), 900);
    }],
    ['guide-task', async () => {
      await caption('A real task', "Next lesson: create a schema type, for real, in the partner's namespace.");
      await click(lessonButton('Create your first schema type'), 1700);
      await click(anchor('nav.add'), 450);
      await click(await waitFor(() => anchor('nav.add.type'), 3000, 'Add > Type'), 300);
      await waitFor(() => stepIndex() === 3, 8000, 'step new-type');
      await sleep(1000);
      await click(await waitFor(() => anchor('dialog.addResource.new'), 4000, '+ New Type'), 300);
      await waitFor(() => stepIndex() === 4, 8000, 'step fill-type');
      await caption('A real task', "The partner fills in the IDE's own dialog, following the step.");
      await sleep(700);
      await type(await waitFor(() => anchor('dialog.newType.name'), 4000, 'name field'), 'DogSchema');
      await type(anchor('dialog.newType.package'), PKG);
      await type(anchor('dialog.newType.description'), 'The schema for the dog entity role');
      await sleep(400);
      await click(anchor('dialog.newType.create'), 300);
      await caption('A real task', "Created and verified: the type now exists in the partner's namespace.");
      await waitFor(() => stepIndex() === 5, 10000, 'step add-property');
      await sleep(1200);
    }],
    ['show-me', async () => {
      await caption('Show me', 'Stuck? Switch to Show me, and the coach does the step in front of the partner.');
      await click(seg('demonstrate'), 900);
      await click(button('Show me (do it)'), 200);
      await moveTo(D.pos.x - 120, D.pos.y + 70);
      await caption('Show me', "The coach's pointer opens the Properties tab and adds a property…");
      await waitFor(() => stepIndex() === 6, 12000, 'step property-fill');
      await sleep(900);
      await click(button('Show me (do it)'), 200);
      await moveTo(D.pos.x - 120, D.pos.y + 70);
      await caption('Show me', '…types each value, then clicks OK, so the partner sees every action.');
      await waitFor(() => stepIndex() === 7, 15000, 'step change-type');
      await sleep(900);
      await click(button('Show me (do it)'), 200);
      await moveTo(D.pos.x - 120, D.pos.y + 70);
      await waitFor(() => stepIndex() === 8, 15000, 'step save');
      await sleep(900);
      await caption('Show me', 'It saves, and the lesson checks the saved type on the server.');
      await click(button('Show me (do it)'), 200);
      await moveTo(D.pos.x - 120, D.pos.y + 70);
      await waitFor(() => A.engine.index >= A.engine.lesson.steps.length, 20000, 'lesson done');
      await caption('Verified', 'Lesson complete: the server confirms a schema type with a String property.');
      await sleep(2600);
    }],
    ['ask', async () => {
      await click(seg('guide'), 500);
      const all = button('All lessons');
      if (all) await click(all, 700);
      await caption('Ask the coach', 'Meanwhile, a procedure the partner wrote does not compile.');
      await A.actuator.run({ type: 'openResource', resource: 'procedures', id: `${PKG}.averageOf` });
      await moveOver(await waitFor(editor, 6000, 'editor'), 160, 10);
      const ask = await waitFor(() => chip(/compile/), 9000, 'compile chip');
      await caption('Suggestions', 'The coach notices the compile errors and suggests the question to ask.');
      await moveOver(ask);
      await sleep(1600);
      const before = coachMessages();
      await click(ask, 300);
      await caption('Ask the coach', 'While it works, it shows each step: checking the errors, reading the code, searching the docs…');
      await sleep(1200);
      await fastForward(() => !document.querySelector('.ac-msg.thinking') && coachMessages() > before, 90000, 'coach answer');
      await caption('Ask the coach', 'It explains each mistake in plain language and highlights where the errors show in the IDE.');
      const msg = [...document.querySelectorAll('.ac-msg.coach:not(.thinking)')].pop();
      await scrollChat(msg.offsetTop - 12);
      await sleep(2800);
      const code = msg.querySelector('.ac-code');
      if (code) {
        await caption('Ask the coach', 'Code comes in a block with a Copy button.');
        await scrollChat(code.offsetTop - 60);
        await sleep(900);
        await click(code.querySelector('.ac-copy'), 1600);
      }
      const src = msg.querySelector('.ac-sources');
      if (src) {
        await caption('Ask the coach', 'Every answer cites the Vantiq documents it used.');
        await scrollChat(chatLog().scrollHeight);
        await moveOver(src.querySelector('.ac-chip') || src);
        await sleep(2200);
      }
    }],
    ['copilot', async () => {
      await caption('Co-pilot', 'Co-pilot can fix it, with the partner’s consent.');
      await click(seg('copilot'), 900);
      const on = await waitFor(() => button('Turn on Co-pilot'), 4000, 'consent card');
      await moveOver(on, 0, -60);
      await sleep(2800);
      await click(on, 800);
      await caption('Co-pilot', 'The partner asks in plain words.');
      let before = coachMessages();
      await type(document.querySelector('.ac-chat-input'), 'Can you fix it for me?');
      await sleep(300);
      await click(button('Ask'), 300);
      await caption('Co-pilot', 'The coach checks the errors and the current code again…');
      const answered = () => !document.querySelector('.ac-msg.thinking') && coachMessages() > before;
      await fastForward(() => button('Apply') || answered(), 150000, 'proposal');
      if (!button('Apply')) {
        // The model explained instead of proposing: ask once more, explicitly.
        before = coachMessages();
        await type(document.querySelector('.ac-chat-input'), 'Please propose the fix as a change I can apply.');
        await click(button('Ask'), 300);
        await fastForward(() => button('Apply'), 150000, 'proposal');
      }
      await caption('Co-pilot', 'It proposes the fix as a diff. Nothing changes until the partner clicks Apply.');
      const card = [...document.querySelectorAll('.ac-proposal')].pop();
      await scrollChat(card.offsetTop - 40);
      await sleep(1200);
      await moveOver(card.querySelector('pre') || card, 40, 0);
      await sleep(3600);
      await click(button('Apply'), 300);
      await waitFor(() => document.querySelector('.ac-proposal.applied'), 30000, 'applied');
      await caption('Co-pilot', 'Applied: saved, compiled and refreshed in the editor. Undo is one click, and every change is logged.');
      await sleep(1500);
      const cm2 = editor();
      if (cm2) await moveOver(cm2, 160, 30);
      await sleep(3500);
    }],
    ['outro', async () => {
      await showSlate('RECOMMENDATION', 'Pilot with one partner cohort', 'Everything shown runs today on dev.vantiq.com.', 4200);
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
      log(`ERROR ${D.error}`);
      D.state = 'failed';
      mark('failed');
    }
  };
  return 'driver loaded';
})();
