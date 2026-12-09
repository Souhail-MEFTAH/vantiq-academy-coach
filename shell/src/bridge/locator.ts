/**
 * Locator: resolves UI-map anchor ids to live IDE elements.
 * Order of strategies is the order authored in the UI map. Label text is never used to find a control;
 * the only text matched is resource and task names (the learner's data), via `named`.
 *
 * Anchors may take an argument: "veh.task:SaveSpeed" uses the base anchor "veh.task" with "$1" = "SaveSpeed".
 */
import type { Anchor, Strategy, UiMap } from '../types';
import type { IdeFrame } from './frame';

/** The pane area: its container id depends on the project's layout style (flex grid, tiled, custom). */
const WORKSPACE = '#FLEXGRID, #TILEGRID, #CUSTOMGRID';

function attrSel(name: string, value: string): string {
  return `[${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

export function isVisible(el: Element | null): boolean {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  // A straight line of a canvas is as thin as its stroke in one direction.
  const line = ['path', 'line', 'polyline'].includes(el.tagName.toLowerCase());
  if (line ? r.width < 2 && r.height < 2 : r.width < 2 || r.height < 2) return false;
  // Panes behind other tabs stay rendered, parked far to the left of the window.
  const pane = el.closest('[id^="DashboardPane"]');
  if (pane && pane.getBoundingClientRect().right <= 0) return false;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !style || (style.visibility !== 'hidden' && style.display !== 'none');
}

/** The template comment the IDE puts first inside every dialog, e.g. "AddTypePopupController.js"; "bootbox" for alerts and confirms. */
export function modalTemplate(modal: Element): string | null {
  if (modal.classList.contains('bootbox')) return 'bootbox';
  const it = modal.ownerDocument.createNodeIterator(modal, NodeFilter.SHOW_COMMENT);
  const c = it.nextNode();
  return c && c.nodeValue ? c.nodeValue.trim() : null;
}

/** The name shown on a canvas node or list entry: its `.nodeLabel`, else its own trimmed text. */
function nameOf(el: Element): string {
  // A tick box is named by the label beside it (the IDE's checklists wrap both in a div.pretty).
  if (el.tagName === 'INPUT') return (el.closest('.pretty, label')?.textContent || '').trim();
  // The arrow and the tick box of a tree entry are named by the entry's title.
  if (el.classList.contains('fancytree-expander') || el.classList.contains('fancytree-checkbox')) return (el.parentElement?.querySelector('.fancytree-title')?.textContent || '').trim();
  const label = el.querySelector('.nodeLabel, .fancytree-title');
  return ((label ? label.textContent : el.textContent) || '').trim();
}

export class Locator {
  constructor(private frame: IdeFrame, readonly map: UiMap) {}

  private split(id: string): { base: string; arg: string | null } {
    const i = id.indexOf(':');
    return i < 0 ? { base: id, arg: null } : { base: id.slice(0, i), arg: id.slice(i + 1) };
  }

  anchor(id: string): Anchor | undefined {
    return this.map[this.split(id).base];
  }

  /**
   * The pane the learner is working in. With several panes of the same kind open (two services, say),
   * pane-level anchors must resolve inside this one. Falls back to the workspace.
   */
  activePane(): Element | null {
    const d = this.frame.doc;
    if (!d) return null;
    const ap = this.frame.modeloscope()?.project?.activeDashboardPane;
    const el = ap && typeof ap.name === 'string' ? d.getElementById(ap.name) : null;
    return el && isVisible(el) ? el : d.querySelector(WORKSPACE);
  }

  /** Visible dialogs, bottom to top. */
  openModals(): Element[] {
    const d = this.frame.doc;
    if (!d) return [];
    return [...d.querySelectorAll('.modal')].filter((m) => isVisible(m));
  }

  /** Is a dialog or a right-click menu open that this element is not part of? */
  covered(el: Element): boolean {
    const d = el.ownerDocument;
    const menu = [...d.querySelectorAll('.context-menu-list')].filter((m) => isVisible(m));
    if (menu.length) return !menu.some((m) => m.contains(el));
    const modals = this.openModals();
    // Of several dialogs on top of each other, only the last one can be used.
    return modals.length > 0 && !modals[modals.length - 1].contains(el);
  }

  modalByTemplate(template: string): Element | null {
    const ms = this.openModals();
    for (let i = ms.length - 1; i >= 0; i--) if (modalTemplate(ms[i]) === template) return ms[i];
    return null;
  }

  private byStrategy(s: Strategy, arg: string | null): Element | null {
    const d = this.frame.doc;
    if (!d) return null;
    let scope: ParentNode = d;
    if (s.inModal) {
      const m = this.modalByTemplate(s.inModal);
      if (!m) return null;
      scope = m;
    }
    if (s.within) {
      const w = s.within === '@activePane' ? this.activePane() : scope.querySelector(s.within === '@workspace' ? WORKSPACE : s.within);
      if (!w) return null;
      scope = w;
    }
    if (s.modal) {
      const m = this.modalByTemplate(s.modal);
      return m ? m.querySelector('.modal-content') || m : null;
    }
    if (s.ctxKey) {
      const w = this.frame.win as any;
      const items = [...d.querySelectorAll('.context-menu-list > li')].filter((li) => isVisible(li));
      return items.find((li) => w?.jQuery && w.jQuery(li).data('contextMenuKey') === s.ctxKey) || null;
    }
    let sel: string | null = null;
    if (s.id) {
      // "$1": the element whose id is the anchor's argument (a widget of the Client Builder's page is named by its id).
      const id = s.id === '$1' ? arg : s.id;
      if (!id) return null;
      sel = `#${CSS.escape(id)}`;
    }
    else if (s.vnClick) sel = attrSel('vn-click', s.vnClick);
    else if (s.ngClick) sel = attrSel('ng-click', s.ngClick);
    else if (s.ngModel) sel = attrSel('ng-model', s.ngModel);
    else if (s.css) {
      // "$1" inside the selector: the anchor's argument (the newest widget of a kind: [id^='$1']).
      if (s.css.includes('$1') && !arg) return null;
      sel = s.css.includes('$1') ? s.css.split('$1').join((arg || '').replace(/["'\\\]]/g, '')) : s.css;
    }
    if (!sel) return null;
    let all = [...scope.querySelectorAll(sel)];
    if (s.named) {
      const want = s.named === '$1' ? arg : s.named;
      if (!want) return null;
      // "Parent/Child": an entry of a tree under the entry named Parent (a page's own On Start, not the client's).
      const slash = all.some((e) => e.classList.contains('fancytree-title')) ? want.indexOf('/') : -1;
      const [parent, child] = slash > 0 ? [want.slice(0, slash), want.slice(slash + 1)] : [null, want];
      const parentOf = (e: Element) => {
        const li = e.closest('li')?.parentElement?.closest('li');
        return li ? (li.querySelector(':scope > span .fancytree-title, :scope > .fancytree-node .fancytree-title')?.textContent || '').trim() : '';
      };
      all = all.filter((e) => nameOf(e) === child && (!parent || parentOf(e) === parent));
      // Nested groups can all carry the same first label: keep the innermost match.
      all = all.filter((e) => !all.some((o) => o !== e && e.contains(o)));
    }
    if (s.rowOf) {
      // A setting in a table of settings (a task's configuration): the row whose first cell starts with its name.
      const want = s.rowOf === '$1' ? arg : s.rowOf;
      if (!want) return null;
      // The value often sits in a table of its own inside the row: look at every row around it.
      // A row of settings starts with the setting's name; a row of a list (resources) has the name in a cell of its own;
      // a row of a record form has it in a cell with its type ("PumpId (String)").
      const text = (c: Element | undefined) => (c?.textContent || '').replace(/\s+/g, ' ').trim();
      const exactly = (tr: HTMLTableRowElement) => [...tr.cells].some((c) => text(c) === want);
      const named = (tr: HTMLTableRowElement) => {
        const first = text(tr.cells[0]);
        if (first === want || first.startsWith(`${want} `) || first.startsWith(`${want}(`)) return true;
        return [...tr.cells].some((c) => {
          const t = text(c);
          return t === want || t.startsWith(`${want} (`);
        });
      };
      const inRow = (e: Element, test: (tr: HTMLTableRowElement) => boolean) => {
        for (let tr = e.closest('tr') as HTMLTableRowElement | null; tr; tr = tr.parentElement?.closest('tr') as HTMLTableRowElement | null) if (test(tr)) return true;
        return false;
      };
      // A row named exactly so wins over one whose name only starts so ("Height" before "Height Policy").
      const exact = all.filter((e) => inRow(e, exactly));
      all = exact.length ? exact : all.filter((e) => inRow(e, named));
    }
    if (s.linkOf) {
      // A line of an event handler or GenAI canvas: its d3 data names the task it comes from and the one it goes to.
      const want = s.linkOf === '$1' ? arg : s.linkOf;
      if (!want) return null;
      const [from, to] = want.split('/');
      const nameOf = (n: any) => n?.name ?? n?.label ?? n?.data?.name;
      // A task with several outputs (Notify's response and responseTimeout, LoopWhile's whileTrue) reaches its children
      // through a small node per output: such a line starts at that node, whose parents name the task.
      const fromTask = (n: any) => nameOf(n) === from || (n?.nodeTypeClass === 'type_app_event' && (n.parents || []).some((p: any) => nameOf(p) === from));
      all = all.filter((e) => {
        const d = (e as unknown as { __data__?: any }).__data__;
        return d && fromTask(d.source) && nameOf(d.target) === to;
      });
    }
    if (s.ofNode) {
      // A connector dot of the Design Model is its own SVG group; its d3 data names the node it belongs to.
      const want = s.ofNode === '$1' ? arg : s.ofNode;
      if (!want) return null;
      const [node, connector] = want.split('/');
      all = all.filter((e) => {
        const d = (e as unknown as { __data__?: any }).__data__;
        const n = d?.designResourceNode;
        return n && (n.label === node || n.name === node) && (!connector || d.name === connector);
      });
    }
    // Prefer a visible match: the IDE keeps hidden duplicates (overflow menus, closed dialogs, inactive panes).
    if (s.last) {
      const shown = all.filter((e) => isVisible(e));
      return shown[shown.length - 1] || all[all.length - 1] || null;
    }
    // Counted from the end (2 = the one before the last): copies pasted after one another.
    if (s.fromEnd) {
      const shown = all.filter((e) => isVisible(e));
      return shown[shown.length - s.fromEnd] || null;
    }
    return all.find((e) => isVisible(e)) || all[0] || null;
  }

  /** Resolve one strategy on its own (the recorder checks that a proposed anchor finds the control it was made for). */
  testStrategy(s: Strategy, arg: string | null = null): Element | null {
    return this.byStrategy(s, arg);
  }

  resolve(id: string): Element | null {
    const { base, arg } = this.split(id);
    const a = this.map[base];
    if (!a) return null;
    // The first one on screen: some toolbars show buttons on a wide pane and a menu on a narrow one, and keep both in the page.
    let first: Element | null = null;
    for (const s of a.find) {
      const el = this.byStrategy(s, arg);
      if (el && isVisible(el)) return el;
      first = first || el;
    }
    return first;
  }

  visible(id: string): boolean {
    return isVisible(this.resolve(id));
  }

  /**
   * The entry ("Advanced") whose hover submenu holds this anchor, while its menu is open and the submenu is not. These
   * submenus open by a CSS :hover rule only, so there is no click that opens them.
   */
  submenuOf(id: string): { entry: Element; list: HTMLElement } | null {
    const el = this.resolve(id);
    if (!el || isVisible(el)) return null;
    const list = el.closest<HTMLElement>('li > ul.dropdown-menu');
    const entry = list?.parentElement?.querySelector(':scope > a');
    return list && entry && isVisible(entry) ? { entry, list } : null;
  }

  /** The label the learner actually sees (localized), falling back to the authored English label. */
  label(id: string): string {
    const { arg } = this.split(id);
    if (arg) return arg;
    const el = this.resolve(id);
    const a = this.map[id];
    let t = '';
    if (el) {
      // Elements live in the IDE frame, so check tag names: `instanceof` against this page's classes is always false.
      const field = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName);
      t = field ? this.fieldLabel(el) : (el.getAttribute('aria-label') || el.getAttribute('title') || (el as HTMLElement).innerText || el.textContent || '').trim();
      t = t.split('\n')[0].replace(/[\s….:：▸]+$/g, '').trim();
    }
    if (!t || t.length > 40) t = a?.label || id;
    return t;
  }

  /** A field's visible label in the IDE's language: label[for], else the label in its table row or form group, else its placeholder. */
  private fieldLabel(el: Element): string {
    const own = el.getAttribute('aria-label') || el.getAttribute('title');
    if (own) return own.trim();
    const id = el.getAttribute('id');
    const forLabel = id ? el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
    if (forLabel?.textContent?.trim()) return forLabel.textContent.trim();
    // Fields can sit in nested tables (a dropdown inside the row): walk out until a row or group has a label.
    for (let group = el.closest('tr, .form-group'); group; group = group.parentElement ? group.parentElement.closest('tr, .form-group') : null) {
      const label = [...group.querySelectorAll('label')].find((l) => !l.contains(el) && (l.textContent || '').trim());
      if (label) return (label.textContent || '').trim();
    }
    return (el.getAttribute('placeholder') || '').trim();
  }

  /** Which anchor (if any) contains this element; used to name the learner's clicks. Most specific wins. */
  anchorFor(target: Element): string | null {
    let best: { id: string; el: Element } | null = null;
    for (const id of Object.keys(this.map)) {
      if (this.map[id].find.some((s) => s.named === '$1')) continue; // argument anchors are not enumerable
      const el = this.resolve(id);
      if (el && el.contains(target)) {
        if (!best || best.el.contains(el)) best = { id, el };
      }
    }
    return best ? best.id : null;
  }

  /** Anchors currently visible: what the coach may point at. */
  visibleAnchors(limit = 40): string[] {
    const out: string[] = [];
    for (const id of Object.keys(this.map)) {
      if (out.length >= limit) break;
      if (this.map[id].find.some((s) => s.named === '$1')) continue;
      if (this.visible(id)) out.push(id);
    }
    return out;
  }

  /**
   * Named canvas nodes on screen (design model nodes, event handler tasks), as "veh.task:Name" style anchors. Palette
   * entries come last: a palette alone (about 30 in the GenAI Builder of 1.45) would otherwise use up the limit.
   */
  visibleNamedNodes(limit = 30): string[] {
    const out: string[] = [];
    const entries = Object.entries(this.map);
    const palette = (id: string) => /\.palette$/.test(id);
    for (const [id, a] of [...entries.filter(([i]) => !palette(i)), ...entries.filter(([i]) => palette(i))]) {
      const s = a.find.find((x) => x.named === '$1' && x.css);
      if (!s) continue;
      const d = this.frame.doc;
      if (!d) break;
      const scopeEl = !s.within ? d : s.within === '@activePane' ? this.activePane() : d.querySelector(s.within === '@workspace' ? WORKSPACE : s.within);
      if (!scopeEl) continue;
      for (const e of scopeEl.querySelectorAll(s.css!)) {
        if (out.length >= limit) return out;
        const n = nameOf(e);
        if (n && isVisible(e)) out.push(`${id}:${n}`);
      }
    }
    return out;
  }

  /** Is the dropdown opened by this anchor open right now? */
  menuOpen(id: string): boolean {
    const el = this.resolve(id);
    if (!el) return false;
    const group = el.closest('.btn-group, .dropdown');
    if (group && group.classList.contains('open')) return true;
    return el.getAttribute('aria-expanded') === 'true';
  }
}
