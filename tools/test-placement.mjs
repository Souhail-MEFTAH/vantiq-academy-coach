// Checks where the coach puts its callout (shell/src/bridge/placement.ts) on made-up screens: node tools/test-placement.mjs
import { COST, choose } from '../shell/src/bridge/placement.ts';

const HOST = { width: 1365, height: 902 };
const SIZE = { width: 170, height: 35 };
const box = (left, top, width, height) => ({ left, top, width, height });
const inside = (b, x, y) => x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height;
const overlap = (a, b) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
const screen = (target, controls, texts = []) => (x, y) => (inside(target, x, y) ? COST.target : controls.some((c) => inside(c, x, y)) ? COST.control : texts.some((t) => inside(t, x, y)) ? COST.text : COST.free);

let failed = 0;
function test(name, { target, controls = [], texts = [], dialog = null, hidden = false }) {
  const spot = choose(target, SIZE, HOST, dialog, screen(target, controls, texts));
  const covers = spot && [...controls, target].filter((c) => overlap(c, spot.box)).length;
  const ok = hidden ? spot === null : !!spot && covers === 0 && spot.box.left >= 0 && spot.box.top >= 0 && spot.box.left + SIZE.width <= HOST.width && spot.box.top + SIZE.height <= HOST.height;
  if (!ok) failed++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}: ${spot ? `(${Math.round(spot.box.left)}, ${Math.round(spot.box.top)}) covers ${covers} control(s)` : 'stays hidden'}`);
}

const dialog = box(380, 20, 600, 330);
const fields = [0, 1, 2, 3].map((i) => box(500, 80 + i * 42, 460, 30));
test('New Type dialog, name field: not over the next field', { target: fields[0], controls: fields.slice(1), dialog });
test('last field of the dialog, buttons below', { target: fields[3], controls: [...fields.slice(0, 3), box(780, 300, 80, 34), box(870, 300, 90, 34)], dialog });
test('open menu under a navbar button', { target: box(475, 8, 69, 30), controls: [box(475, 45, 180, 420), box(550, 8, 78, 30), box(390, 8, 80, 30)] });
test('button in the top right corner', { target: box(1325, 6, 34, 30), controls: [box(1240, 6, 80, 30)] });
test('free space below: stays next to the target', { target: box(600, 300, 80, 30) });
test('full-width table row, rows above and below', { target: box(10, 400, 1345, 30), controls: [box(10, 365, 1345, 33), box(10, 432, 1345, 33)], texts: [] , hidden: false });
test('controls everywhere: hidden rather than in the way', { target: box(600, 400, 100, 30), controls: [box(0, 0, 1365, 399), box(0, 431, 1365, 471), box(0, 399, 599, 33), box(701, 399, 664, 33)], hidden: true });
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
