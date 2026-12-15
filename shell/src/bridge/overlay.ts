/**
 * Overlay: spotlight, callout and ghost cursor drawn in the shell, on top of the IDE frame.
 * Nothing is injected into the IDE. Rects are tracked every animation frame because IDE
 * dialogs animate in and panes resize.
 */
import type { Locator } from './locator';
import { isVisible } from './locator';
import { COST, choose, measure, type Box, type Spot } from './placement';
import { tr } from '../i18n';

const CONTROL = 'input, select, textarea, button, a[href], a[vn-click], a[ng-click], [vn-click], [ng-click], [contenteditable], [role="button"], [role="tab"], [role="menuitem"], .btn, .dropdown-item, .cbpcSpan, [class*="icon-add"]'; // the last two: the IDE's "+" links, clickable through jQuery
const SETTLE_MS = 140; // place the callout once the target has stopped moving (dialogs slide in)
const RECHECK_MS = 500; // look again at what is under it: menus open, panes change

const WORK_AREA = 'svg, .gePaletteObject, #paletteList, .TabAdd, .TabEdit, .CodeMirror, #resultsParamsBtn, #saveBtn';

export class Overlay {
  private spot: HTMLDivElement;
  private bubble: HTMLDivElement;
  private cursor: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private target: { anchors?: string[]; el?: Element; note?: string; fallbackNote?: string } | null = null;
  private toastTimer = 0;
  private shown: Element | null = null; // what the spotlight is on
  private workedAround: Element | null = null; // a target the learner has since worked next to: no dimming for it any more
  /** The callout's chosen spot, as an offset from the target so it follows scrolling. Null: nowhere free, stay hidden. */
  private placed: { el: Element; note: string; size: string; spot: Spot | null; dx: number; dy: number; checkedAt: number } | null = null;
  private last = { x: 0, y: 0, w: 0, h: 0, movedAt: 0 };
  private mouse: { x: number; y: number } | null = null;
  private mouseDoc: Document | null = null;

  constructor(private host: HTMLElement, private locator: Locator) {
    this.spot = this.div('ac-spot');
    this.bubble = this.div('ac-bubble');
    this.cursor = this.div('ac-cursor');
    this.toastEl = this.div('ac-toast');
    const loop = () => {
      this.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private div(cls: string): HTMLDivElement {
    const d = document.createElement('div');
    d.className = cls;
    this.host.appendChild(d);
    return d;
  }

  /** Spotlight an anchor. If it is inside a closed menu, point at the menu button instead. */
  spotlight(anchor: string | string[], note?: string): boolean {
    const anchors = Array.isArray(anchor) ? anchor : [anchor];
    this.target = { anchors, note };
    return anchors.some((a) => this.locator.resolve(a) !== null);
  }

  /** Whether a spotlight on this anchor would show something: the control itself, or the menu or tab it is in. */
  canPoint(anchor: string | string[]): boolean {
    const anchors = Array.isArray(anchor) ? anchor : [anchor];
    return anchors.some((a) => this.locator.visible(a) || this.locator.visible(this.locator.anchor(a)?.parent || ''));
  }

  spotlightElement(el: Element, note?: string): void {
    this.target = { el, note };
  }

  clear(): void {
    this.target = null;
  }

  toast(text: string, ms = 6000): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('on'), ms);
  }

  /** Move a visible cursor to the element, so a demonstration reads as "watch me click here". */
  async ghostTo(el: Element): Promise<void> {
    const r = el.getBoundingClientRect();
    const x = r.left + Math.min(r.width / 2, 40);
    const y = r.top + r.height / 2;
    this.cursor.classList.add('on');
    this.cursor.style.transform = `translate(${x}px, ${y}px)`;
    await new Promise((res) => setTimeout(res, 650));
    this.cursor.classList.add('press');
    await new Promise((res) => setTimeout(res, 160));
    this.cursor.classList.remove('press');
  }

  /** The ghost pointer keeps the button down and moves to a point (a drag from where it is). */
  async ghostDragTo(x: number, y: number): Promise<void> {
    this.cursor.classList.add('on', 'press');
    this.cursor.style.transform = `translate(${x}px, ${y}px)`;
    await new Promise((res) => setTimeout(res, 700));
    this.cursor.classList.remove('press');
  }

  hideCursor(): void {
    this.cursor.classList.remove('on');
  }

  private render(): void {
    this.stepAside(this.toastEl);
    const t = this.target;
    let el: Element | null = null;
    let note = t?.note;
    if (t?.el) el = isVisible(t.el) ? t.el : null;
    else if (t?.anchors) {
      const a = t.anchors.find((x) => this.locator.visible(x));
      const sub = a ? null : t.anchors.map((x) => this.locator.submenuOf(x)).find(Boolean);
      if (a) el = this.locator.resolve(a);
      else if (sub) {
        el = sub.entry;
        note = tr('Open {name} first', { name: (sub.entry.textContent || '').replace(/[▸\s]+$/, '').trim() });
      } else {
        const parent = t.anchors.map((x) => this.locator.anchor(x)?.parent).find((p) => p && this.locator.visible(p));
        if (parent) {
          el = this.locator.resolve(parent);
          note = tr('Open {label} first', { label: this.locator.label(parent) });
        }
      }
    }
    // The learner is busy in a dialog or a right-click menu on top of the target: pointing (and dimming) would be in the way.
    if (el && this.locator.covered(el)) el = null;
    this.shown = el;
    if (!el) {
      this.spot.classList.remove('on');
      this.bubble.classList.remove('on');
      this.placed = null;
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 4;
    Object.assign(this.spot.style, {
      left: `${r.left - pad}px`,
      top: `${r.top - pad}px`,
      width: `${r.width + pad * 2}px`,
      height: `${r.height + pad * 2}px`,
    });
    this.spot.classList.add('on');
    // On a canvas or in a widget palette the learner works all around the target: ring only, nothing dimmed. The same
    // once they have clicked next to the target: they are at work, in the form beside it for example.
    this.spot.classList.toggle('soft', !!el.closest(WORK_AREA) || el === this.workedAround);
    this.watchMouse(el.ownerDocument);
    this.placeBubble(el, r, note);
  }

  /** Put the callout where it covers nothing the learner needs; hide it while the target moves or when nowhere is free. */
  private placeBubble(el: Element, r: DOMRect, note: string | undefined): void {
    const now = performance.now();
    const l = this.last;
    if (Math.abs(r.left - l.x) > 1 || Math.abs(r.top - l.y) > 1 || Math.abs(r.width - l.w) > 1 || Math.abs(r.height - l.h) > 1) this.last = { x: r.left, y: r.top, w: r.width, h: r.height, movedAt: now };
    if (!note) {
      this.bubble.classList.remove('on');
      this.placed = null;
      return;
    }
    if (this.bubble.textContent !== note) this.bubble.textContent = note;
    const host = { width: this.host.clientWidth, height: this.host.clientHeight };
    const size = `${host.width}x${host.height}`;
    const p = this.placed;
    const same = !!p && p.el === el && p.note === note && p.size === size;
    if (!same && now - this.last.movedAt < SETTLE_MS) {
      this.bubble.classList.remove('on');
      return;
    }
    if (!same || now - p.checkedAt > RECHECK_MS) {
      // Measured at the left edge: near the right one its text would wrap. Nothing is painted before the position below.
      this.bubble.classList.add('on');
      this.bubble.style.left = '0px';
      const target: Box = { left: r.left, top: r.top, width: r.width, height: r.height };
      const bubble = { width: this.bubble.offsetWidth, height: this.bubble.offsetHeight };
      const costAt = (x: number, y: number) => this.costAt(el, x, y);
      const here = same && p.spot ? measure({ left: r.left + p.dx, top: r.top + p.dy, ...bubble }, target, costAt) : null;
      // Stay put while the current spot is as good as when it was chosen, so the callout does not hop around.
      if (here && here.worst < COST.control && here.worst <= p!.spot!.worst) p!.checkedAt = now;
      else {
        const spot = choose(target, bubble, host, this.dialogBox(el), costAt);
        this.placed = { el, note, size, spot, dx: spot ? spot.box.left - r.left : 0, dy: spot ? spot.box.top - r.top : 0, checkedAt: now };
      }
    }
    const q = this.placed;
    if (!q?.spot) {
      this.bubble.classList.remove('on');
      return;
    }
    this.bubble.style.left = `${r.left + q.dx}px`;
    this.bubble.style.top = `${r.top + q.dy}px`;
    this.bubble.classList.add('on');
    this.stepAside(this.bubble);
  }

  /** What the learner would lose if this point of the IDE were covered. */
  private costAt(target: Element, x: number, y: number): number {
    const hit = target.ownerDocument.elementFromPoint(x, y);
    if (!hit) return COST.free;
    if (hit === target || target.contains(hit)) return COST.target;
    const control = hit.closest(CONTROL);
    // Some panes are clickable as a whole; only something the size of a control counts as one.
    if (control && control.getBoundingClientRect().height < 90) return COST.control;
    if (hit.closest('svg')) return hit.closest('.nodeGroup, .nodeLabel') ? COST.node : COST.free;
    // Text counts only where the letters are, not across the whole block that holds them.
    for (const n of hit.childNodes) {
      if (n.nodeType !== 3 || !n.nodeValue?.trim()) continue;
      const range = target.ownerDocument.createRange();
      range.selectNodeContents(n);
      for (const b of range.getClientRects()) if (x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2) return hit.closest('.CodeMirror') ? COST.control : COST.text;
    }
    return COST.free;
  }

  private dialogBox(el: Element): Box | null {
    const d = el.closest('.modal')?.querySelector('.modal-content')?.getBoundingClientRect();
    return d ? { left: d.left, top: d.top, width: d.width, height: d.height } : null;
  }

  /** The callouts ignore the mouse, so a learner cannot move them: they fade while the mouse is over them instead. */
  private watchMouse(doc: Document): void {
    if (doc === this.mouseDoc) return;
    this.mouseDoc = doc;
    this.mouse = null;
    doc.addEventListener('mousemove', (e) => (this.mouse = { x: e.clientX, y: e.clientY }), { capture: true, passive: true });
    doc.addEventListener('pointerdown', (e) => {
      if (e.isTrusted && this.shown && !this.shown.contains(e.target as Node)) this.workedAround = this.shown;
    }, { capture: true, passive: true });
    doc.documentElement.addEventListener('mouseleave', () => (this.mouse = null), { passive: true });
  }

  private stepAside(box: HTMLElement): void {
    const r = box.getBoundingClientRect();
    const h = this.host.getBoundingClientRect();
    const m = this.mouse;
    // Comes back only once the mouse is clearly away, so it does not blink at the edge.
    const near = box.classList.contains('aside') ? 26 : 10;
    const over = !!m && m.x > r.left - h.left - near && m.x < r.right - h.left + near && m.y > r.top - h.top - near && m.y < r.bottom - h.top + near;
    box.classList.toggle('aside', over);
  }
}
