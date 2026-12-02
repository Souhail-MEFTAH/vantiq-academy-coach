// Builds Vantiq-Academy-Coach.pptx: the CEO proposal and walkthrough for the Vantiq Academy Coach.
// Screenshots in ./screens were captured live from the coach on dev.vantiq.com (IDE 1.44.8).
const path = require('path');
const pptxgen = require('pptxgenjs');
const React = require('react');
const RDS = require('react-dom/server');
const sharp = require('sharp');
const lu = require('react-icons/lu');
const { applyTheme } = require('./apply_theme.js');

const OUT = path.join(__dirname, 'Vantiq-Academy-Coach.pptx');
const SHOT = (n) => path.join(__dirname, 'screens', n);
const IMG_W = 1456;
const IMG_H = 820;

// The coach's own colors: navy panel, action blue, the amber spotlight, verified green.
const HEX = { ink: '1B2430', navy: '12324F', paper: 'FFFFFF', mist: 'F6F8FA', blue: '1F6FD1', amber: 'F5A623', green: '1F9D55', slate: '5D6B7A', sky: 'E8F1FC', red: 'C0392B', line: 'DFE5EC' };
const THEME = {
  name: 'Vantiq Academy',
  headFontFace: 'Calibri',
  bodyFontFace: 'Calibri',
  colors: { dk1: HEX.ink, lt1: HEX.paper, dk2: HEX.navy, lt2: HEX.mist, accent1: HEX.blue, accent2: HEX.amber, accent3: HEX.green, accent4: HEX.slate, accent5: HEX.sky, accent6: HEX.red, hlink: HEX.blue, folHlink: HEX.navy },
};

const pres = new pptxgen();
pres.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.title = 'Vantiq Academy Coach';
pres.subject = 'Proposal and walkthrough';
pres.company = 'Vantiq';
const C = pres.SchemeColor;

// ---------- icons ----------
async function icon(name, hex) {
  const Comp = lu[name] || lu.LuCircle;
  const svg = RDS.renderToStaticMarkup(React.createElement(Comp, { color: `#${hex}`, size: '256' }));
  const buf = await sharp(Buffer.from(svg)).resize(256, 256).png().toBuffer();
  return `image/png;base64,${buf.toString('base64')}`;
}

// ---------- layouts ----------
pres.defineSlideMaster({
  title: 'TITLE',
  background: { color: C.text2 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', align: 'left', x: 0.7, y: 1.95, w: 6.2, h: 1.9, fontSize: 46, bold: true, color: C.background1, valign: 'bottom', margin: 0 }, text: '' } },
    { placeholder: { options: { name: 'body', type: 'body', align: 'left', x: 0.7, y: 4.05, w: 6.0, h: 1.3, fontSize: 20, color: C.accent5, valign: 'top', margin: 0 }, text: '' } },
  ],
});
pres.defineSlideMaster({
  title: 'SECTION',
  background: { color: C.text2 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', align: 'left', x: 0.7, y: 2.55, w: 11.9, h: 1.3, fontSize: 40, bold: true, color: C.background1, valign: 'bottom', margin: 0 }, text: '' } },
    { placeholder: { options: { name: 'body', type: 'body', align: 'left', x: 0.7, y: 3.95, w: 11.9, h: 0.8, fontSize: 20, color: C.accent5, valign: 'top', margin: 0 }, text: '' } },
  ],
});
pres.defineSlideMaster({
  title: 'CONTENT',
  background: { color: C.background1 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', align: 'left', x: 0.6, y: 0.38, w: 12.1, h: 0.9, fontSize: 30, bold: true, color: C.text2, valign: 'middle', margin: 0 }, text: '' } },
    { text: { text: 'Vantiq Academy Coach  ·  Proposal  ·  Confidential', options: { x: 0.6, y: 7.02, w: 8.0, h: 0.28, fontSize: 10, color: C.accent4, margin: 0 } } },
  ],
  slideNumber: { x: 12.2, y: 7.02, w: 0.53, h: 0.28, fontSize: 10, color: C.accent4, align: 'right' },
});
pres.defineSlideMaster({
  title: 'CLOSING',
  background: { color: C.text2 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', align: 'left', x: 0.7, y: 0.55, w: 11.9, h: 1.0, fontSize: 36, bold: true, color: C.background1, valign: 'middle', margin: 0 }, text: '' } },
  ],
});

// ---------- building blocks ----------
const shadow = () => ({ type: 'outer', color: HEX.ink, opacity: 0.18, blur: 10, offset: 3, angle: 90 });

function text(slide, t, o) {
  slide.addText(t, { margin: 0, isTextBox: true, ...o });
}

function iconCircle(slide, data, x, y, d, fill, name) {
  slide.addShape(pres.ShapeType.ellipse, { x, y, w: d, h: d, fill: { color: fill }, line: { color: fill, width: 0 }, objectName: `${name} circle` });
  const p = d * 0.25;
  slide.addImage({ data, x: x + p, y: y + p, w: d - 2 * p, h: d - 2 * p, objectName: `${name} icon` });
}

/** Numbered amber marker: the coach's spotlight color, the deck's motif. Centered on (cx, cy). */
function marker(slide, n, cx, cy, d = 0.42) {
  slide.addText(String(n), {
    shape: pres.ShapeType.ellipse, x: cx - d / 2, y: cy - d / 2, w: d, h: d,
    fill: { color: C.accent2 }, line: { color: C.background1, width: 1.75 },
    color: C.background1, bold: true, fontSize: 15, align: 'center', valign: 'middle', margin: 0,
    shadow: { type: 'outer', color: HEX.ink, opacity: 0.35, blur: 4, offset: 1.5, angle: 90 }, objectName: `Marker ${n}`,
  });
}

/** A framed screenshot; returns its height. */
function shot(slide, file, x, y, w, alt, name = 'Screenshot', ratio = IMG_H / IMG_W) {
  const h = w * ratio;
  slide.addShape(pres.ShapeType.rect, { x: x - 0.04, y: y - 0.04, w: w + 0.08, h: h + 0.08, fill: { color: C.background1 }, line: { color: HEX.line, width: 0.75 }, shadow: shadow(), objectName: `${name} frame` });
  slide.addImage({ path: file, x, y, w, h, altText: alt, objectName: name });
  return h;
}

function legend(slide, items, x, y, w, step = 1.55) {
  items.forEach((it, i) => {
    const top = y + i * step;
    marker(slide, i + 1, x + 0.21, top + 0.21);
    text(slide, it.head, { x: x + 0.56, y: top, w: w - 0.56, h: 0.42, fontSize: 16, bold: true, color: C.text2, valign: 'middle' });
    text(slide, it.body, { x: x + 0.56, y: top + 0.44, w: w - 0.56, h: 0.95, fontSize: 14, color: C.text1, valign: 'top' });
  });
}

function screenSlide({ title, file, alt, markers, items, caption, notes }) {
  const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Walkthrough' });
  s.addText(title, { placeholder: 'title' });
  const x = 0.6;
  const y = 1.5;
  const w = 8.75;
  const h = shot(s, file, x, y, w, alt);
  markers.forEach((m, i) => marker(s, i + 1, x + (m[0] / IMG_W) * w, y + (m[1] / IMG_H) * h));
  legend(s, items, 9.85, 1.6, 2.9);
  if (caption) text(s, caption, { x, y: y + h + 0.14, w, h: 0.3, fontSize: 11, italic: true, color: C.accent4 });
  s.addNotes(notes);
  return s;
}

function card(slide, x, y, w, h, fill, name) {
  slide.addShape(pres.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.12, fill: { color: fill }, line: { color: fill, width: 0 }, objectName: name });
}

async function build() {
  const I = {};
  const want = {
    target: ['LuTarget', HEX.paper], check: ['LuCircleCheck', HEX.paper], arrow: ['LuArrowRight', HEX.paper],
    book: ['LuBookOpen', HEX.slate], clock: ['LuClock', HEX.slate], users: ['LuUsers', HEX.slate], layers: ['LuLayers', HEX.slate],
    pointBlue: ['LuMousePointerClick', HEX.blue], checkBlue: ['LuCircleCheck', HEX.blue], sparkBlue: ['LuSparkles', HEX.blue], shieldBlue: ['LuShieldCheck', HEX.blue],
    eye: ['LuEye', HEX.paper], point: ['LuMousePointerClick', HEX.paper], spark: ['LuSparkles', HEX.paper],
    monitor: ['LuMonitor', HEX.paper], chart: ['LuChartBar', HEX.paper],
    userCheck: [lu.LuUserCheck ? 'LuUserCheck' : 'LuUsers', HEX.paper], lock: ['LuLock', HEX.paper], scroll: ['LuScrollText', HEX.paper], toggle: ['LuToggleRight', HEX.paper], shield: ['LuShieldCheck', HEX.paper], globe: ['LuGlobe', HEX.paper],
    bug: ['LuBug', HEX.paper], diff: ['LuLayers', HEX.paper],
    greenCheck: ['LuCircleCheck', HEX.green], amberDot: ['LuCircleDashed', HEX.amber],
  };
  for (const [k, [n, c]] of Object.entries(want)) I[k] = await icon(n, c);

  // ===== 1. Title =====
  pres.addSection({ title: 'Summary' });
  {
    const s = pres.addSlide({ masterName: 'TITLE', sectionTitle: 'Summary' });
    text(s, 'VANTIQ ACADEMY', { x: 0.7, y: 1.45, w: 6.0, h: 0.35, fontSize: 13, bold: true, color: C.accent2, charSpacing: 4 });
    s.addText('Vantiq Academy Coach', { placeholder: 'title' });
    s.addText([
      { text: 'Partner training that lives inside the Vantiq IDE', options: { breakLine: true } },
      { text: 'Proposal and walkthrough  ·  December 2026', options: { fontSize: 16 } },
    ], { placeholder: 'body' });
    const h = shot(s, SHOT('02-guide.png'), 7.35, 1.75, 5.4, 'The coach spotlighting a service node in a partner\'s Design Model, with the lesson step in the panel', 'Hero screenshot');
    text(s, 'Live: the coach spotlights a service in the partner\'s own Design Model', { x: 7.35, y: 1.75 + h + 0.18, w: 5.4, h: 0.3, fontSize: 12, italic: true, color: C.accent5 });
    s.addNotes('This is a proposal to change how new partners learn Vantiq: instead of reading docs next to the IDE, they learn inside it, with a coach that points at the real controls, checks their work and answers questions. Everything you will see is built and running on dev.vantiq.com today; the screenshots are live captures.');
  }

  // ===== 2. Executive summary =====
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Summary' });
    s.addText('Partners learn by doing real work, coached inside the IDE', { placeholder: 'title' });
    const cols = [
      { ic: I.target, head: 'What it is', body: 'One web page that wraps the real Vantiq IDE. Lessons point at the exact control and check the work on the server; an AI coach answers from Vantiq\'s own documentation.' },
      { ic: I.check, head: 'Where it stands', body: 'Built and working on dev.vantiq.com: 13 lessons, a one-command install, verified in a second namespace and with the IDE in Japanese.' },
      { ic: I.arrow, head: 'What we propose', body: 'Pilot with one partner cohort, use the data to tune the lessons, then make the coach the default path for every new partner.' },
    ];
    const w = 3.8;
    cols.forEach((c, i) => {
      const x = 0.6 + i * (w + 0.35);
      card(s, x, 1.7, w, 3.95, i === 2 ? C.accent5 : C.background2, `Summary card ${i + 1}`);
      iconCircle(s, c.ic, x + 0.35, 2.05, 0.8, i === 2 ? C.accent1 : C.text2, `Summary ${i + 1}`);
      text(s, c.head, { x: x + 0.35, y: 3.05, w: w - 0.7, h: 0.5, fontSize: 22, bold: true, color: C.text2 });
      text(s, c.body, { x: x + 0.35, y: 3.65, w: w - 0.7, h: 1.85, fontSize: 16, color: C.text1, valign: 'top' });
    });
    text(s, 'Everything in this deck runs today on dev.vantiq.com; every screenshot is a live capture.', { x: 0.6, y: 6.0, w: 12.1, h: 0.4, fontSize: 16, italic: true, color: C.accent4 });
    s.addNotes('Three things to take away. What it is: a single page that frames the real IDE, with lessons that verify the partner\'s work and an AI coach grounded in our documentation. Where it stands: built, tested and installable, not a mock-up. What we propose: a pilot with one partner cohort, then make it the standard onboarding path.');
  }

  // ===== 3. Problem =====
  pres.addSection({ title: 'The opportunity' });
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'The opportunity' });
    s.addText('Today partners learn next to the IDE, not in it', { placeholder: 'title' });
    const rowsL = [
      [I.book, 'Docs and labs sit in a separate window'],
      [I.clock, 'Only a trainer can check the work'],
      [I.users, 'Trainer time grows with every partner'],
      [I.layers, 'Steps go stale with every IDE release'],
    ];
    const rowsR = [
      [I.pointBlue, 'Guidance right on the real IDE'],
      [I.checkBlue, 'Every step verified on the server'],
      [I.sparkBlue, 'Answers in context, at any hour'],
      [I.shieldBlue, 'A drift check flags broken lessons'],
    ];
    const colW = 5.65;
    [[rowsL, 'Today', C.background2, 0.6], [rowsR, 'With the coach', C.accent5, 0.6 + colW + 0.8]].forEach(([rows, head, fill, x]) => {
      card(s, x, 1.7, colW, 4.9, fill, `${head} card`);
      text(s, head, { x: x + 0.4, y: 1.95, w: colW - 0.8, h: 0.5, fontSize: 22, bold: true, color: head === 'Today' ? C.accent4 : C.accent1 });
      rows.forEach(([ic, t], i) => {
        const y = 2.75 + i * 0.92;
        s.addImage({ data: ic, x: x + 0.4, y: y + 0.04, w: 0.42, h: 0.42, objectName: `${head} icon ${i + 1}` });
        text(s, t, { x: x + 1.0, y, w: colW - 1.4, h: 0.55, fontSize: 16, color: C.text1, valign: 'middle' });
      });
    });
    s.addImage({ data: await icon('LuArrowRight', HEX.amber), x: 0.6 + colW + 0.15, y: 3.85, w: 0.5, h: 0.5, objectName: 'Arrow' });
    s.addNotes('Partners learn today from documentation, videos and labs that sit beside the IDE. They switch windows, nobody verifies their work until a trainer looks, and trainer time scales with every new partner. The coach moves the guidance onto the IDE itself and checks each step automatically, so trainers spend their time where it matters.');
  }

  // ===== 4. Solution =====
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'The opportunity' });
    s.addText('It sees what the partner sees, points, checks and helps', { placeholder: 'title' });
    const caps = [
      [I.eye, 'Sees', 'Reads the live IDE: open dialogs, panes, menus and errors.'],
      [I.point, 'Points', 'Spotlights the exact control, in the IDE\'s own language.'],
      [I.check, 'Checks', 'Confirms each step from the resources saved on the server.'],
      [I.spark, 'Helps', 'Answers from Vantiq\'s knowledge base, demonstrates and proposes fixes.'],
    ];
    const w = 2.85;
    caps.forEach(([ic, head, body], i) => {
      const x = 0.6 + i * (w + 0.233);
      iconCircle(s, ic, x, 1.65, 0.85, C.text2, head);
      text(s, head, { x, y: 2.65, w, h: 0.45, fontSize: 22, bold: true, color: C.text2 });
      text(s, body, { x, y: 3.12, w, h: 1.0, fontSize: 15, color: C.text1, valign: 'top' });
    });
    text(s, 'Three modes, chosen by the partner', { x: 0.6, y: 4.45, w: 12.1, h: 0.4, fontSize: 16, bold: true, color: C.accent4 });
    const modes = [
      ['Guide', 'The coach points; the partner does every click.', C.background2, C.text2],
      ['Show me', 'The coach performs the step, visibly, in the real IDE.', C.background2, C.text2],
      ['Co-pilot', 'The coach proposes changes; nothing is written until the partner approves.', C.accent5, C.accent1],
    ];
    const mw = 3.9;
    modes.forEach(([head, body, fill, col], i) => {
      const x = 0.6 + i * (mw + 0.2);
      card(s, x, 4.95, mw, 1.45, fill, `Mode ${head}`);
      text(s, head, { x: x + 0.3, y: 5.08, w: mw - 0.6, h: 0.4, fontSize: 18, bold: true, color: col });
      text(s, body, { x: x + 0.3, y: 5.5, w: mw - 0.6, h: 0.8, fontSize: 14, color: C.text1, valign: 'top' });
    });
    text(s, 'Nothing to install: one page hosted in the partner\'s namespace, on their own Vantiq sign-in.', { x: 0.6, y: 6.55, w: 12.1, h: 0.32, fontSize: 13, italic: true, color: C.accent4 });
    s.addNotes('The coach does four things. It sees the live IDE, it points at the exact control, it checks the result on the server, and it helps: answers grounded in our knowledge base, demonstrations, and fixes. The partner chooses how much help they want, from Guide, where they do every click, to Co-pilot, where the coach proposes changes that only happen with their approval.');
  }

  // ===== 5. Section: walkthrough =====
  pres.addSection({ title: 'Walkthrough' });
  {
    const s = pres.addSlide({ masterName: 'SECTION', sectionTitle: 'Walkthrough' });
    s.addText('How a partner uses it', { placeholder: 'title' });
    s.addText('Seven screens captured live on dev.vantiq.com, Vantiq IDE 1.44.8', { placeholder: 'body' });
    s.addNotes('The next seven slides are live captures from the coach running against the real IDE.');
  }

  // ===== 6-9, 11. Screens =====
  screenSlide({
    title: 'One page: the real IDE on the left, the coach on the right',
    file: SHOT('01-home.png'),
    alt: 'The Vantiq IDE with a Design Model open, and the Vantiq Academy panel listing tracks and lessons',
    markers: [[640, 300], [1062, 280], [1062, 740]],
    items: [
      { head: 'The partner\'s own IDE', body: 'Their namespace and their sign-in. Nothing to install.' },
      { head: 'Tracks and lessons', body: 'Short lessons, with progress that resumes on any computer.' },
      { head: 'Ask the coach', body: 'A question box that is always one click away.' },
    ],
    caption: 'Live capture · dev.vantiq.com · Vantiq IDE 1.44.8',
    notes: 'This is what a partner opens: one link. The left side is the real Vantiq IDE, signed in as them, in their namespace. The right side is the coach: tracks and lessons with their progress, and a box to ask questions at any time.',
  });

  screenSlide({
    title: 'Every step points at the exact control',
    file: SHOT('02-guide.png'),
    alt: 'Lesson step explaining the EngineMonitor service while the coach spotlights that node on the canvas',
    markers: [[620, 380], [1062, 300], [1173, 400]],
    items: [
      { head: 'Spotlight on the real IDE', body: 'Here, the service node the step is about, on the partner\'s own Design Model.' },
      { head: 'In plain language', body: 'What this part does and why it matters, in a few sentences.' },
      { head: 'Help on demand', body: 'Show me where, hints and the coach, without leaving the step.' },
    ],
    caption: 'Intro tutorial, lesson 2: reading the Design Model',
    notes: 'Each lesson step points at the exact control it is about. Here the coach spotlights the EngineMonitor service on the partner\'s own Design Model and explains what it does. Steps that ask the partner to do something complete themselves when the IDE shows the result.',
  });

  screenSlide({
    title: 'Show me: the coach performs the step, visibly',
    file: SHOT('03-showme.png'),
    alt: 'The New Type dialog filled in by the coach, with its cursor on Create and a tip',
    markers: [[222, 108], [700, 284], [1062, 300]],
    items: [
      { head: 'Fills the dialog for real', body: 'Clicks and typing in the actual IDE, at a pace the partner can follow.' },
      { head: 'Every action is visible', body: 'A cursor and spotlight show each click before it happens.' },
      { head: 'Checked, not assumed', body: 'The step completes only when the IDE shows the result.' },
    ],
    caption: 'Foundations, lesson 1: creating a schema type',
    notes: 'When a partner is stuck they press Show me, and the coach does the step in front of them: it opens the dialogs, types the values and clicks, with a visible cursor and spotlight. Then the partner does the next one themselves.',
  });

  screenSlide({
    title: 'Questions are answered from Vantiq\'s own documentation',
    file: SHOT('04-ask.png'),
    alt: 'The coach answering how to add a data type, with a spotlight on the Add menu and cited sources',
    markers: [[425, 64], [1062, 520], [1395, 713]],
    items: [
      { head: 'Points while it answers', body: 'The coach highlights the control it is talking about.' },
      { head: 'Step by step, in context', body: 'It knows the partner\'s screen and what they just did.' },
      { head: 'Cited sources and videos', body: 'Each answer links the Vantiq documents it used.' },
    ],
    caption: 'Answers come from the Vantiq Knowledge Base through its MCP server, using Claude',
    notes: 'Partners can ask anything. The coach answers from our own knowledge base, not from memory, cites the documents it used and links videos when they exist. It also highlights the control it is talking about, and it knows what is on the partner\'s screen.',
  });

  // ===== 10. The coach shows its work =====
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Walkthrough' });
    s.addText('While it works, the partner sees what it is doing', { placeholder: 'title' });
    // Live captures of the coach panel (zoomed for legibility): the suggested questions, the progress list while the
    // coach works, then its answer. Left column: chips over progress; middle: the answer; right: the legend.
    const img = async (file) => {
      const m = await sharp(SHOT(file)).metadata();
      return { file, iw: m.width, ih: m.height };
    };
    const chipsImg = await img('08-chips-crop.png');
    const progImg = await img('08-progress-crop.png');
    const ansImg = await img('09-answer-code-crop.png');
    const top = 1.5;
    const w1 = 4.4;
    const hChips = (w1 * chipsImg.ih) / chipsImg.iw;
    const hProg = (w1 * progImg.ih) / progImg.iw;
    const yProg = top + hChips + 0.32;
    shot(s, SHOT(chipsImg.file), 0.6, top, w1, 'Suggested questions above the chat box, starting with: Why doesn\'t averageOf compile?', 'Suggestions', chipsImg.ih / chipsImg.iw);
    shot(s, SHOT(progImg.file), 0.6, yProg, w1, 'The coach working on the question: checking the resources for errors, reading the procedure, searching the docs twice, with elapsed seconds', 'Progress', progImg.ih / progImg.iw);
    const hAns = 5.0;
    const wAns = (hAns * ansImg.iw) / ansImg.ih;
    const xAns = 0.6 + w1 + 0.4;
    shot(s, SHOT(ansImg.file), xAns, top, wAns, 'The answer: two numbered mistakes explained in plain language, the corrected VAIL in a code block with a Copy button', 'Answer', ansImg.ih / ansImg.iw);
    // Markers, placed in image pixels: the suggested question, the progress list, the code block.
    marker(s, 1, 0.6 - 0.24, top + (30 / chipsImg.ih) * hChips); // in the margin, beside the suggested question
    marker(s, 2, 0.6 + (705 / progImg.iw) * w1, yProg + (260 / progImg.ih) * hProg);
    marker(s, 3, xAns + (478 / ansImg.iw) * wAns, top + (560 / ansImg.ih) * hAns);
    const lx = xAns + wAns + 0.45;
    legend(s, [
      { head: 'Suggests the right question', body: 'It notices the compile errors on screen and offers to explain them.' },
      { head: 'Shows each step, live', body: 'Checking the errors, reading the code, searching the docs: no black box.' },
      { head: 'Code to copy', body: 'Each mistake in plain language; the fix in a block with a Copy button.' },
    ], lx, 1.6, 12.73 - lx);
    text(s, 'Live captures · dev.vantiq.com · the coach panel, zoomed', { x: 0.6, y: top + hAns + 0.14, w: xAns + wAns - 0.6, h: 0.3, fontSize: 11, italic: true, color: C.accent4 });
    s.addNotes('Three small things that make the coach feel trustworthy. It suggests the right question for what is on screen: here it noticed the partner\'s procedure does not compile. While it works, it shows what it is doing, checking the errors, reading the code and searching our documentation, so a ten-second wait never feels like a black box. And the answer explains each mistake in plain language, with the corrected code in a block the partner can copy.');
  }

  // ===== 11. Co-pilot =====
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Walkthrough' });
    s.addText('Co-pilot fixes the partner\'s work, only with approval', { placeholder: 'title' });
    const w = 5.9;
    const y = 2.0;
    const xs = [0.6, 6.83];
    const heads = ['The coach finds the cause and proposes a fix', 'The partner applies it: saved, compiles, editor refreshed'];
    // Cropped to the editor and the coach panel (1251 x 653 of the 1456 x 820 capture) so the code reads at this size.
    const files = [['05-copilot-proposal-crop.png', 'A procedure with compile errors and the coach\'s proposed fix shown as a diff with Apply and Reject'], ['06-copilot-applied-crop.png', 'The fixed procedure in the editor and the proposal marked Applied, it compiles']];
    xs.forEach((x, i) => {
      marker(s, i + 1, x + 0.21, 1.62);
      text(s, heads[i], { x: x + 0.56, y: 1.41, w: w - 0.56, h: 0.42, fontSize: 16, bold: true, color: C.text2, valign: 'middle' });
      shot(s, SHOT(files[i][0]), x, y, w, files[i][1], `Co-pilot screenshot ${i + 1}`, 653 / 1251);
    });
    const tiles = [
      [I.bug, 'Reads the compiler errors before it proposes anything'],
      [I.diff, 'Shows the exact change as a diff'],
      [I.shield, 'Writes only after Apply, offers Undo, and logs every outcome'],
    ];
    const tw = 3.9;
    tiles.forEach(([ic, t], i) => {
      const x = 0.6 + i * (tw + 0.2);
      card(s, x, 5.65, tw, 1.05, C.background2, `Co-pilot point ${i + 1}`);
      iconCircle(s, ic, x + 0.22, 5.85, 0.65, C.text2, `Co-pilot point ${i + 1}`);
      text(s, t, { x: x + 1.05, y: 5.72, w: tw - 1.25, h: 0.9, fontSize: 14, color: C.text1, valign: 'middle' });
    });
    s.addNotes('Co-pilot is for when the partner wants the coach to fix something. Here a procedure does not compile. The coach reads the compiler errors, finds two mistakes, and proposes a fix as a line-by-line diff. Nothing changes until the partner clicks Apply; then the fix is saved, it compiles, and the editor refreshes. Undo is one click, and every outcome is logged.');
  }

  screenSlide({
    title: 'It works in the partner\'s IDE language',
    file: SHOT('07-japanese.png'),
    alt: 'The Vantiq IDE in Japanese with the coach spotlighting the Show menu, labelled 表示',
    markers: [[420, 64], [1062, 300], [640, 345]],
    items: [
      { head: 'The IDE in Japanese', body: 'Menus such as 管理, 追加 and 表示 follow the IDE\'s language.' },
      { head: 'Uses the IDE\'s labels', body: 'The step says “Open 表示” because that is what the partner sees.' },
      { head: 'No translation work', body: 'Controls are found by structure, never by their label text.' },
    ],
    caption: 'Same lesson, same coach; the IDE set to Japanese for this session only',
    notes: 'Many of our partners do not work in English. The coach finds controls by the IDE\'s structure, never by label text, so the same lessons work when the IDE is in Japanese, and the lesson text uses the labels the partner actually sees.',
  });

  // ===== 12. Leaders =====
  pres.addSection({ title: 'For leaders' });
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'For leaders' });
    s.addText('Enablement leaders see where partners get stuck', { placeholder: 'title' });
    const pts = [
      [I.monitor, 'Progress follows the partner', 'Saved in the namespace; picks up where they left off on any browser.'],
      [I.chart, 'Every step is measured', 'Reached, completed, skipped, hinted, asked about, and time spent.'],
      [I.target, 'The hardest steps rise to the top', 'A stuck score ranks the steps to rewrite first.'],
    ];
    pts.forEach(([ic, head, body], i) => {
      const y = 1.75 + i * 1.6;
      iconCircle(s, ic, 0.6, y, 0.75, C.text2, head);
      text(s, head, { x: 1.6, y: y - 0.02, w: 4.2, h: 0.42, fontSize: 18, bold: true, color: C.text2 });
      text(s, body, { x: 1.6, y: y + 0.42, w: 4.2, h: 0.8, fontSize: 15, color: C.text1, valign: 'top' });
    });
    text(s, 'Sample report  ·  test run, one learner', { x: 6.4, y: 1.7, w: 6.33, h: 0.35, fontSize: 13, italic: true, color: C.accent4 });
    const hdr = (t, al = 'center') => ({ text: t, options: { bold: true, color: C.background1, fill: { color: C.text2 }, align: al } });
    const cell = (t, o = {}) => ({ text: t, options: { color: C.text1, align: 'center', ...o } });
    const rows = [
      [hdr('Lesson step', 'left'), hdr('Skips'), hdr('Questions'), hdr('Hints'), hdr('Show me'), hdr('Avg time'), hdr('Stuck score')],
      [cell('Tour · 4. The Show menu', { align: 'left', bold: true }), cell('1'), cell('1'), cell('0'), cell('0'), cell('8 s'), cell('5.06', { bold: true, color: C.accent6 })],
      [cell('Tour · 2. The Projects menu', { align: 'left' }), cell('0'), cell('0'), cell('1'), cell('1'), cell('2 s'), cell('1.51')],
      [cell('Tour · 7. Your namespace', { align: 'left' }), cell('0'), cell('0'), cell('0'), cell('1'), cell('9 s'), cell('0.57')],
      [cell('Tour · 8. Project Contents', { align: 'left' }), cell('0'), cell('0'), cell('0'), cell('1'), cell('9 s'), cell('0.57')],
    ];
    rows.slice(1).forEach((r, i) => r.forEach((c) => (c.options.fill = { color: i === 0 ? C.accent5 : C.background1 })));
    s.addTable(rows, { x: 6.4, y: 2.15, w: 6.33, colW: [2.33, 0.6, 0.85, 0.6, 0.75, 0.6, 0.6], fontSize: 12, rowH: 0.5, valign: 'middle', border: { type: 'solid', pt: 0.75, color: HEX.line }, margin: 0.06 });
    text(s, 'The skipped step that the learner also asked about ranks first: the signal a lesson author acts on.', { x: 6.4, y: 4.85, w: 6.33, h: 0.65, fontSize: 14, color: C.text1 });
    s.addNotes('For the people who run partner enablement, every lesson step is measured: reached, completed, skipped, hinted, asked about, and how long it took. Progress is saved in the namespace, so partners resume anywhere. The report ranks the steps where partners struggle. This sample is from our own test run with one learner, but it shows the signal: the step that was skipped and asked about ranks first.');
  }

  // ===== 13. Trust =====
  pres.addSection({ title: 'Trust and architecture' });
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Trust and architecture' });
    s.addText('Built for enterprise trust from day one', { placeholder: 'title' });
    const tiles = [
      [I.userCheck, 'Approval before any change', 'Co-pilot proposes; the partner applies. Undo is one click.'],
      [I.lock, 'Tight scope', 'Only the partner\'s own work. Never secrets, users or the Academy itself.'],
      [I.scroll, 'Full audit trail', 'Every proposal applied, rejected, failed or blocked is logged.'],
      [I.toggle, 'Administrator controls', 'Turn the AI coach or co-pilot off, and set a daily question limit.'],
      [I.shield, 'Tested against attacks', '12 of 12 red-team cases blocked, including instructions hidden in code.'],
      [I.globe, 'Clear data boundaries', 'Only questions and screen context go to Claude. Lessons send no data out.'],
    ];
    const w = 3.8;
    const h = 2.25;
    tiles.forEach(([ic, head, body], i) => {
      const x = 0.6 + (i % 3) * (w + 0.35);
      const y = 1.65 + Math.floor(i / 3) * (h + 0.3);
      card(s, x, y, w, h, C.background2, `Trust tile ${i + 1}`);
      iconCircle(s, ic, x + 0.3, y + 0.3, 0.7, i === 4 ? C.accent3 : C.text2, head);
      text(s, head, { x: x + 1.15, y: y + 0.3, w: w - 1.4, h: 0.7, fontSize: 18, bold: true, color: C.text2, valign: 'middle' });
      text(s, body, { x: x + 0.3, y: y + 1.15, w: w - 0.6, h: 0.95, fontSize: 15, color: C.text1, valign: 'top' });
    });
    s.addNotes('Trust was designed in from the start. The coach can only change the partner\'s own resources, and only after they approve; it can never touch the Academy itself, secrets or users. Every outcome is logged. Administrators can switch the AI coach or co-pilot off and cap daily usage. We attacked it ourselves: 12 of 12 red-team cases were blocked, including instructions hidden in a procedure\'s comments. And the data boundary is explicit: lessons on their own send nothing outside the namespace.');
  }

  // ===== 14. Architecture =====
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Trust and architecture' });
    s.addText('A small footprint, built entirely on Vantiq', { placeholder: 'title' });
    const zone = (x, y, w, h, fill, label, name) => {
      card(s, x, y, w, h, fill, name);
      text(s, label, { x: x + 0.3, y: y + 0.2, w: w - 0.6, h: 0.4, fontSize: 16, bold: true, color: C.text2 });
    };
    const box = (x, y, w, h, head, sub, name) => {
      s.addShape(pres.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.08, fill: { color: C.background1 }, line: { color: HEX.line, width: 0.75 }, shadow: shadow(), objectName: name });
      text(s, head, { x: x + 0.2, y: y + 0.1, w: w - 0.4, h: 0.38, fontSize: 15, bold: true, color: C.text1 });
      text(s, sub, { x: x + 0.2, y: y + 0.48, w: w - 0.4, h: h - 0.58, fontSize: 13, color: C.accent4, valign: 'top' });
    };
    zone(0.6, 1.6, 4.9, 4.55, C.background2, 'Partner\'s browser · one page', 'Browser zone');
    box(0.9, 2.25, 4.3, 1.05, 'Vantiq IDE', 'The real IDE, in the partner\'s own session', 'IDE box');
    box(0.9, 3.45, 4.3, 1.05, 'Lessons and checks', 'Run in the browser; no AI needed', 'Lessons box');
    box(0.9, 4.65, 4.3, 1.2, 'Coach panel', 'Spotlights, Show me, chat, and co-pilot changes made with the partner\'s session', 'Panel box');

    zone(6.2, 1.6, 3.7, 4.55, C.accent5, 'Vantiq namespace · the kit', 'Namespace zone');
    box(6.45, 2.25, 3.2, 1.05, 'Coach service', 'A Vantiq GenAI procedure', 'Coach box');
    box(6.45, 3.45, 3.2, 1.05, 'Inspect', 'Reads errors and definitions only', 'Inspect box');
    box(6.45, 4.65, 3.2, 1.2, 'Progress and audit', 'Learner progress, the cohort report, every co-pilot outcome', 'Progress box');

    box(10.55, 2.25, 2.18, 1.6, 'Claude', 'Anthropic, through a Vantiq LLM resource', 'Claude box');
    box(10.55, 4.25, 2.18, 1.6, 'Knowledge Base', 'Vantiq KB, through its MCP server', 'KB box');

    const arrow = (x, y, w, name) => s.addShape(pres.ShapeType.line, { x, y, w, h: 0, line: { color: HEX.blue, width: 2, endArrowType: 'triangle' }, objectName: name });
    arrow(5.55, 3.85, 0.6, 'Browser to namespace');
    arrow(9.95, 3.05, 0.55, 'Namespace to Claude');
    arrow(9.95, 5.05, 0.55, 'Namespace to KB');
    text(s, 'The server only reads and reasons. Every change is made in the browser, with the partner\'s own session, after their approval.', { x: 0.6, y: 6.32, w: 12.1, h: 0.55, fontSize: 15, bold: true, color: C.text2 });
    s.addNotes('The architecture is deliberately small, and it is built on our own platform. The partner opens one page that frames the real IDE; lessons run in the browser. Questions go to a Coach service in their Vantiq namespace, a GenAI procedure that calls Claude through a Vantiq LLM resource and reads our knowledge base through its MCP server. The server only reads and reasons; any change happens in the browser with the partner\'s own session, after they approve it.');
  }

  // ===== 15. Proof =====
  pres.addSection({ title: 'Readiness' });
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Readiness' });
    s.addText('Already built, tested and installable', { placeholder: 'title' });
    const stats = [
      ['13', 'lessons and 86 steps across two tracks: an IDE tour and the Introductory tutorial'],
      ['105', 'IDE controls mapped, with none broken on the current release (1.44.8)'],
      ['12 / 12', 'red-team attacks blocked: prompt injection, secret theft, scope escalation'],
      ['~9 s', 'median time for the coach to answer, in our test suite'],
      ['1', 'command to install, upgrade or remove the kit in any namespace'],
      ['Cents', 'of model cost per question, capped by a daily limit per partner'],
    ];
    const w = 3.8;
    const h = 2.25;
    stats.forEach(([n, label], i) => {
      const x = 0.6 + (i % 3) * (w + 0.35);
      const y = 1.65 + Math.floor(i / 3) * (h + 0.3);
      card(s, x, y, w, h, C.background2, `Stat ${i + 1}`);
      text(s, n, { x: x + 0.35, y: y + 0.22, w: w - 0.7, h: 0.95, fontSize: 48, bold: true, color: C.accent1, valign: 'middle' });
      text(s, label, { x: x + 0.35, y: y + 1.2, w: w - 0.7, h: 0.9, fontSize: 15, color: C.text1, valign: 'top' });
    });
    s.addNotes('This is not a prototype on slides. There are 13 lessons and 86 steps today. 105 IDE controls are mapped, and an automated check confirms none is broken on the current release. 12 of 12 red-team attacks were blocked. The coach answers in about nine seconds. A single command installs, upgrades or removes the kit, and we verified that on a fresh namespace. Model cost is a few cents per question, with a daily cap.');
  }

  // ===== 16. Readiness =====
  {
    const s = pres.addSlide({ masterName: 'CONTENT', sectionTitle: 'Readiness' });
    s.addText('What is proven, and what comes next', { placeholder: 'title' });
    const cols = [
      ['Proven', C.accent3, I.greenCheck, [
        'The full lesson flow in the live IDE:\nguide, demonstrate, verify, resume',
        'AI answers that cite their sources;\nco-pilot fixes only with approval',
        'Install, upgrade and removal\nverified in a second namespace',
        'The same lessons with the IDE in Japanese',
      ]],
      ['Open before scale-up', C.accent2, I.amberDot, [
        'A pilot with real partners (not run yet)',
        'Security sign-off for the hosted-page model',
        'Google or Microsoft sign-in inside the page\n(a workaround exists)',
        'Stable IDE hooks so lessons survive releases',
        'An install on a second Vantiq server',
      ]],
    ];
    const w = 5.85;
    cols.forEach(([head, col, ic, items], ci) => {
      const x = 0.6 + ci * (w + 0.4);
      card(s, x, 1.65, w, 5.0, C.background2, `${head} card`);
      text(s, head, { x: x + 0.35, y: 1.85, w: w - 0.7, h: 0.5, fontSize: 22, bold: true, color: col });
      items.forEach((t, i) => {
        const y = 2.55 + i * 0.8;
        s.addImage({ data: ic, x: x + 0.35, y: y + 0.06, w: 0.36, h: 0.36, objectName: `${head} mark ${i + 1}` });
        text(s, t, { x: x + 0.9, y, w: w - 1.25, h: 0.7, fontSize: 15, color: C.text1, valign: 'top' });
      });
    });
    s.addNotes('To be clear about where we are: the complete experience works end to end in the live IDE, it installs cleanly, and it works in Japanese. What we have not done yet is put real partners through it. Before scaling up we also want security sign-off on the hosted-page model, a fix for social sign-in inside the page, stable hooks from the IDE team so lessons do not break across releases, and an install on a second server.');
  }

  // ===== 17. Recommendation =====
  {
    const s = pres.addSlide({ masterName: 'CLOSING', sectionTitle: 'Readiness' });
    s.addText('Recommendation: start a partner pilot', { placeholder: 'title' });
    const steps = [
      ['Pilot with one partner cohort', 'Track 1 in their own namespace; the cohort report tells us which lessons to tune.'],
      ['Security and product sign-off', 'Review the hosted-page model and the data that leaves the namespace.'],
      ['Stable hooks from the IDE team', 'A few data attributes in the IDE remove the risk of lessons breaking.'],
      ['Grow the curriculum', 'Next track: GenAI and agents, built faster with the lesson recorder.'],
    ];
    steps.forEach(([head, body], i) => {
      const y = 1.9 + i * 1.05;
      marker(s, i + 1, 0.95, y + 0.28, 0.55);
      text(s, head, { x: 1.5, y, w: 10.8, h: 0.45, fontSize: 21, bold: true, color: C.background1 });
      text(s, body, { x: 1.5, y: y + 0.45, w: 10.8, h: 0.45, fontSize: 16, color: C.accent5 });
    });
    card(s, 0.7, 6.15, 11.93, 0.8, C.accent2, 'Decision band');
    text(s, 'Decision requested: approve a pilot with one partner cohort', { x: 1.0, y: 6.15, w: 11.4, h: 0.8, fontSize: 22, bold: true, color: C.text2, valign: 'middle' });
    s.addNotes('Our recommendation is to start a pilot with one partner cohort on Track 1 in their own namespace, and use the cohort report to tune the lessons. In parallel: security and product sign-off on the hosted-page model, a small set of stable hooks from the IDE team, and the next track on GenAI and agents. The decision we are asking for today is approval of that pilot.');
  }

  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  console.log('wrote', OUT);
}

build().catch((e) => {
  console.error(e);
  process.exit(1);
});
