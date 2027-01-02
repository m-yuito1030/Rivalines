import type { ToolDef } from '../ui/shell/registry';
import type { BarGroupId } from './toolGroups';

/** A position of a small window on the screen (its top-left corner, in CSS pixels) */
export interface Pos {
  x: number;
  y: number;
}

const storeKey = (group: string) => `rv.toolwin.${group}`;

/** Puts a window of size `w`×`h` back inside the screen (`vw`×`vh`, leaving `bottom` for the bar). Used when the screen got smaller */
export function clampPos(p: Pos, w: number, h: number, vw: number, vh: number, bottom = 0): Pos {
  const x = Math.max(0, Math.min(p.x, vw - w));
  const y = Math.max(0, Math.min(p.y, vh - bottom - h));
  return { x: Math.round(x), y: Math.round(y) };
}

/** The place kept on the device for a kind of window, or null */
export function loadPos(group: string, storage: Pick<Storage, 'getItem'> | null = safeStorage()): Pos | null {
  try {
    const v = JSON.parse(storage?.getItem(storeKey(group)) ?? 'null') as Pos | null;
    return v && Number.isFinite(v.x) && Number.isFinite(v.y) ? { x: v.x, y: v.y } : null;
  } catch {
    return null;
  }
}

export function savePos(group: string, p: Pos, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(storeKey(group), JSON.stringify(p));
  } catch {
    /* no storage (private mode): the place is kept for this visit only */
  }
}

function safeStorage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/** The bar's height on a computer (the windows keep clear of it) */
const BAR_H = 62;
let front = 40;

/**
 * A small window of building tools (computer). It stays open while tools are chosen; ✕, Esc or the bar button again closes it.
 * It is moved by its title, and remembers its place for each kind. Several can be open; the last one pressed comes to the front.
 */
export class ToolWindow {
  readonly el = document.createElement('div');
  private readonly body = document.createElement('div');
  private readonly title = document.createElement('span');
  /** Opened most recently last (Esc closes from the end) */
  openedAt = 0;

  constructor(
    readonly group: BarGroupId,
    private readonly onPick: (d: ToolDef) => void,
    private readonly onClose: () => void,
    closeTitle: () => string,
    private readonly extra?: () => HTMLElement | null,
  ) {
    this.el.className = 'toolwin';
    this.el.hidden = true;
    this.el.dataset.group = group;
    const head = document.createElement('div');
    head.className = 'tw-head';
    const grip = document.createElement('span');
    grip.className = 'tw-grip';
    grip.setAttribute('aria-hidden', 'true');
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'tw-x';
    x.textContent = '✕';
    x.title = closeTitle();
    x.addEventListener('click', () => this.close());
    head.append(grip, this.title, x);
    this.body.className = 'tw-body';
    this.el.append(head, this.body);
    this.el.addEventListener('pointerdown', () => this.raise());
    this.dragBy(head);
    document.body.append(this.el);
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  /** Fills the window (again when the language changes or a bundle adds a row) */
  render(title: string, rows: ToolDef[][]): void {
    this.title.textContent = title;
    const parts: HTMLElement[] = [];
    const extra = this.extra?.();
    for (const [i, row] of rows.entries()) {
      const r = document.createElement('div');
      r.className = 'tw-row';
      if (i === 0 && extra) r.append(extra);
      for (const d of row) r.append(this.button(d));
      parts.push(r);
    }
    this.body.replaceChildren(...parts);
  }

  private button(d: ToolDef): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tw-tool';
    b.dataset.tool = d.tool;
    if (d.under) b.dataset.under = '1';
    if (d.tool === 'bulldoze' || d.tool === 'subwaydel') b.classList.add('del');
    const name = d.label();
    b.title = d.key ? `${name} (${d.key})\n${d.title()}` : d.title();
    const ic = document.createElement('span');
    ic.className = 'tw-ic';
    ic.textContent = d.icon;
    const nm = document.createElement('span');
    nm.className = 'tw-name';
    nm.textContent = name;
    b.append(ic, nm);
    if (d.key) {
      const k = document.createElement('span');
      k.className = 'tw-key';
      k.textContent = d.key;
      b.append(k);
    }
    b.addEventListener('click', () => this.onPick(d));
    return b;
  }

  open(): void {
    this.el.hidden = false;
    this.openedAt = performance.now();
    this.raise();
    const w = this.el.offsetWidth;
    const h = this.el.offsetHeight;
    // First time: just above the bar, in the middle
    const p = loadPos(this.group) ?? { x: (innerWidth - w) / 2, y: innerHeight - BAR_H - h - 12 };
    this.place(clampPos(p, w, h, innerWidth, innerHeight, BAR_H));
  }

  close(): void {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.onClose();
  }

  private raise(): void {
    this.el.style.zIndex = String(++front);
  }

  private place(p: Pos): void {
    this.el.style.left = `${p.x}px`;
    this.el.style.top = `${p.y}px`;
  }

  private dragBy(handle: HTMLElement): void {
    let from: { px: number; py: number; x: number; y: number } | null = null;
    handle.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      from = { px: e.clientX, py: e.clientY, x: this.el.offsetLeft, y: this.el.offsetTop };
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!from) return;
      this.place(clampPos({ x: from.x + e.clientX - from.px, y: from.y + e.clientY - from.py }, this.el.offsetWidth, this.el.offsetHeight, innerWidth, innerHeight, BAR_H));
    });
    const end = () => {
      if (!from) return;
      from = null;
      savePos(this.group, { x: this.el.offsetLeft, y: this.el.offsetTop });
      this.el.dispatchEvent(new CustomEvent('toolwin:moved', { bubbles: true }));
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
}
