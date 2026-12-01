/**
 * Overlay: spotlight, callout and ghost cursor drawn in the shell, on top of the IDE frame.
 * Nothing is injected into the IDE. Rects are tracked every animation frame because IDE
 * dialogs animate in and panes resize.
 */
import type { Locator } from './locator';
import { isVisible } from './locator';

export class Overlay {
  private spot: HTMLDivElement;
  private bubble: HTMLDivElement;
  private cursor: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private target: { anchor?: string; el?: Element; note?: string; fallbackNote?: string } | null = null;
  private toastTimer = 0;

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
  spotlight(anchor: string, note?: string): boolean {
    this.target = { anchor, note };
    return this.locator.resolve(anchor) !== null;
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

  hideCursor(): void {
    this.cursor.classList.remove('on');
  }

  private render(): void {
    const t = this.target;
    let el: Element | null = null;
    let note = t?.note;
    if (t?.el) el = isVisible(t.el) ? t.el : null;
    else if (t?.anchor) {
      el = this.locator.resolve(t.anchor);
      if (!isVisible(el)) {
        el = null;
        const parent = this.locator.anchor(t.anchor)?.parent;
        if (parent && this.locator.visible(parent)) {
          el = this.locator.resolve(parent);
          note = `Open ${this.locator.label(parent)} first`;
        }
      }
    }
    if (!el) {
      this.spot.classList.remove('on');
      this.bubble.classList.remove('on');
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
    if (note) {
      this.bubble.textContent = note;
      this.bubble.classList.add('on');
      const hostW = this.host.clientWidth;
      const hostH = this.host.clientHeight;
      const bw = this.bubble.offsetWidth;
      const bh = this.bubble.offsetHeight;
      let left = r.left;
      let top = r.bottom + 12;
      if (top + bh > hostH - 8) top = Math.max(8, r.top - bh - 12);
      if (left + bw > hostW - 8) left = hostW - bw - 8;
      this.bubble.style.left = `${Math.max(8, left)}px`;
      this.bubble.style.top = `${top}px`;
    } else {
      this.bubble.classList.remove('on');
    }
  }
}
