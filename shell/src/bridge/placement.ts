/**
 * Where to put the callout so it hides nothing the learner needs. Every possible spot around the target is scored by
 * what the IDE shows underneath it: controls weigh most, then text and diagram nodes; empty space and the dimmed area
 * around a dialog are free. The caller supplies `costAt`, so this file has no DOM and can be tested on its own.
 */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Spot {
  box: Box;
  /** Worst thing found under the box: 0 nothing, up to COST.target. */
  worst: number;
  /** All sampled costs together, plus a little for distance from the target. */
  score: number;
}

export const COST = { free: 0, text: 2, node: 4, control: 10, target: 40 } as const;

const GAP = 12;
const EDGE = 8;

const overlaps = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

/** Every spot worth trying: around the target first, then beside the dialog the target is in. All inside the host. */
export function candidates(target: Box, size: { width: number; height: number }, host: { width: number; height: number }, dialog: Box | null): Box[] {
  const { width, height } = size;
  const right = target.left + target.width;
  const bottom = target.top + target.height;
  const midX = target.left + target.width / 2 - width / 2;
  const midY = target.top + target.height / 2 - height / 2;
  const at: [number, number][] = [];
  // Next to the target, then a little further out: past a neighbouring table row, or an open menu.
  for (const d of [GAP, GAP + 45, GAP + 100]) {
    const below = bottom + d;
    const above = target.top - height - d;
    const after = right + d;
    const before = target.left - width - d;
    at.push([target.left, below], [after, midY], [before, midY], [target.left, above]);
    at.push([right - width, below], [midX, below], [right - width, above], [midX, above]);
    at.push([after, below], [before, below], [after, above], [before, above]);
  }
  // Inside a dialog the neighbours are usually other fields: the dimmed page next to the dialog is the free space.
  if (dialog)
    at.push(
      [dialog.left + dialog.width + GAP, midY],
      [dialog.left - width - GAP, midY],
      [midX, dialog.top + dialog.height + GAP],
      [midX, dialog.top - height - GAP],
    );
  const out: Box[] = [];
  for (const [x, y] of at) {
    // Nudge along an edge rather than drop the spot, but never onto the target.
    const box = { left: Math.min(Math.max(EDGE, x), host.width - width - EDGE), top: Math.min(Math.max(EDGE, y), host.height - height - EDGE), width, height };
    if (box.left < EDGE || box.top < EDGE || overlaps(box, target)) continue;
    if (!out.some((b) => Math.abs(b.left - box.left) < 4 && Math.abs(b.top - box.top) < 4)) out.push(box);
  }
  return out;
}

/** Sample points across a box, a few pixels in from the edges, dense enough not to step over a form field. */
export function samplePoints(box: Box): [number, number][] {
  const line = (from: number, length: number, step: number) => {
    const n = Math.max(2, Math.ceil(length / step) + 1);
    return Array.from({ length: n }, (_, i) => from + 2 + ((length - 4) * i) / (n - 1));
  };
  const out: [number, number][] = [];
  for (const y of line(box.top, box.height, 14)) for (const x of line(box.left, box.width, 24)) out.push([x, y]);
  return out;
}

/** Score one spot. Gives up early (score Infinity) once it is certain to be worse than `beat`. */
export function measure(box: Box, target: Box, costAt: (x: number, y: number) => number, beat = Infinity): Spot {
  let worst = 0;
  let sum = 0;
  const points = samplePoints(box);
  for (const [x, y] of points) {
    const c = costAt(x, y);
    worst = Math.max(worst, c);
    sum += c;
    if (worst * 10 >= beat) return { box, worst, score: Infinity };
  }
  // Distance between the edges of the two boxes: breaks ties in favour of the spot next to the target.
  const dx = Math.max(0, target.left - (box.left + box.width), box.left - (target.left + target.width));
  const dy = Math.max(0, target.top - (box.top + box.height), box.top - (target.top + target.height));
  return { box, worst, score: worst * 10 + (10 * sum) / points.length + Math.hypot(dx, dy) / 40 };
}

/** The best spot, or null when every one would cover a control (the ring still shows where; the step text is in the panel). */
export function choose(target: Box, size: { width: number; height: number }, host: { width: number; height: number }, dialog: Box | null, costAt: (x: number, y: number) => number): Spot | null {
  let best: Spot | null = null;
  for (const box of candidates(target, size, host, dialog)) {
    const s = measure(box, target, costAt, best ? best.score : Infinity);
    if (!best || s.score < best.score) best = s;
    if (best.worst === COST.free && best.score < 1) break; // right next to the target with nothing under it: no need to look further
  }
  return best && best.worst < COST.control ? best : null;
}
