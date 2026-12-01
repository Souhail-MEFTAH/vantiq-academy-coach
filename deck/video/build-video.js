// Builds walkthrough.pptx: one slide per video frame (live captures of the coach), with a caption band, title and
// closing cards, and the narration script in the notes. export-video.ps1 then adds fades, a slow zoom on every
// screenshot and per-slide timings, and has PowerPoint render the MP4.
const fs = require('fs');
const path = require('path');
const pptxgen = require(path.join(__dirname, '..', 'node_modules', 'pptxgenjs'));

const FRAMES = path.join(__dirname, 'frames');
const OUT = path.join(__dirname, 'walkthrough.pptx');
const HEX = { ink: '1B2430', navy: '12324F', paper: 'FFFFFF', blue: '1F6FD1', amber: 'F5A623', sky: 'E8F1FC', slate: '5D6B7A' };

// The storyboard. Each frame: image file, chapter label, caption, seconds on screen, narration (notes).
const SCENES = JSON.parse(fs.readFileSync(path.join(__dirname, 'storyboard.json'), 'utf8'));

const pres = new pptxgen();
pres.layout = 'LAYOUT_WIDE';
pres.theme = { headFontFace: 'Calibri', bodyFontFace: 'Calibri' };
pres.title = 'Vantiq Academy Coach: walkthrough';
const W = 13.333;
const H = 7.5;

function card(item) {
  const s = pres.addSlide();
  s.background = { color: HEX.navy };
  s.addText(item.kicker || 'VANTIQ ACADEMY', { x: 0.9, y: 2.35, w: 11.5, h: 0.4, fontSize: 16, bold: true, color: HEX.amber, charSpacing: 4, margin: 0, isTextBox: true });
  s.addText(item.title, { x: 0.9, y: 2.85, w: 11.5, h: 1.3, fontSize: 48, bold: true, color: HEX.paper, margin: 0, valign: 'top', isTextBox: true, objectName: 'Card title' });
  if (item.subtitle) s.addText(item.subtitle, { x: 0.9, y: 4.25, w: 11.5, h: 1.0, fontSize: 24, color: HEX.sky, margin: 0, valign: 'top', isTextBox: true });
  s.addNotes(`[${item.seconds}s] ${item.narration || ''}`);
}

function frame(item) {
  const s = pres.addSlide();
  s.background = { color: HEX.navy };
  // The whole screen stays visible: the capture sits above the caption strip, centered on navy.
  const bandH = 1.05;
  const imgH = 6.2;
  const imgW = imgH * (16 / 9);
  s.addImage({ path: path.join(FRAMES, item.image), x: (W - imgW) / 2, y: 0.15, w: imgW, h: imgH, objectName: 'Frame', altText: item.caption });
  s.addShape(pres.ShapeType.rect, { x: 0, y: H - bandH, w: W, h: bandH, fill: { color: HEX.navy }, line: { color: HEX.navy, width: 0 }, objectName: 'Caption band' });
  s.addText(item.chapter.toUpperCase(), { x: 0.6, y: H - bandH + 0.13, w: 8, h: 0.3, fontSize: 13, bold: true, color: HEX.amber, charSpacing: 3, margin: 0, isTextBox: true, objectName: 'Chapter' });
  s.addText(item.caption, { x: 0.6, y: H - bandH + 0.43, w: 12.1, h: 0.5, fontSize: 22, color: HEX.paper, margin: 0, valign: 'top', isTextBox: true, objectName: 'Caption' });
  s.addNotes(`[${item.seconds}s] ${item.narration || item.caption}`);
}

for (const item of SCENES) (item.type === 'card' ? card : frame)(item);
pres.writeFile({ fileName: OUT }).then(() => {
  fs.writeFileSync(path.join(__dirname, 'timings.json'), JSON.stringify(SCENES.map((s) => ({ seconds: s.seconds, zoom: s.type !== 'card' }))));
  console.log('wrote', OUT, SCENES.length, 'slides,', SCENES.reduce((n, s) => n + s.seconds, 0), 'seconds');
});
