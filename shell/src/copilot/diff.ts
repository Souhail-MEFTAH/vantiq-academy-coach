/** Line diff for proposal cards: LCS over the lines that differ, then hunks with a little context. */

import { tr } from '../i18n';

const unchanged = (n: number) => (n === 1 ? tr('1 unchanged line') : tr('{n} unchanged lines', { n }));

export interface DiffLine {
  kind: ' ' | '+' | '-' | '…';
  text: string;
}

const MAX_CELLS = 400_000;

/** Full line diff of a -> b, or null when the texts are too large to diff in the browser. */
export function lineDiff(a: string, b: string): DiffLine[] | null {
  const A = a.split('\n');
  const B = b.split('\n');
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a2 = A.slice(pre, A.length - suf);
  const b2 = B.slice(pre, B.length - suf);
  const n = a2.length;
  const m = b2.length;
  if ((n + 1) * (m + 1) > MAX_CELLS) return null;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a2[i] === b2[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: DiffLine[] = A.slice(0, pre).map((text) => ({ kind: ' ', text }));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a2[i] === b2[j]) {
      out.push({ kind: ' ', text: a2[i++] });
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) out.push({ kind: '-', text: a2[i++] });
    else out.push({ kind: '+', text: b2[j++] });
  }
  while (i < n) out.push({ kind: '-', text: a2[i++] });
  while (j < m) out.push({ kind: '+', text: b2[j++] });
  for (const text of A.slice(A.length - suf)) out.push({ kind: ' ', text });
  return out;
}

/** Keep changed lines and `ctx` lines around them; each skipped run becomes one "…" line. */
export function hunks(lines: DiffLine[], ctx = 2): DiffLine[] {
  const keep = new Array(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l.kind !== ' ') for (let k = Math.max(0, i - ctx); k <= Math.min(lines.length - 1, i + ctx); k++) keep[k] = true;
  });
  const out: DiffLine[] = [];
  let skipped = 0;
  lines.forEach((l, i) => {
    if (keep[i]) {
      if (skipped) out.push({ kind: '…', text: unchanged(skipped) });
      skipped = 0;
      out.push(l);
    } else skipped++;
  });
  if (skipped) out.push({ kind: '…', text: unchanged(skipped) });
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  return { added: lines.filter((l) => l.kind === '+').length, removed: lines.filter((l) => l.kind === '-').length };
}
