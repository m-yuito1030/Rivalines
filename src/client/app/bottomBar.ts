import { locale, onLangChange } from '../i18n';
import { stripIcons } from '../ui/icons';
import type { OtherItem, ToolDef } from '../ui/shell/registry';
import type { Tool } from '../ui/tools';
import { BuildSheet } from './buildSheet';
import { OtherMenu } from './otherMenu';
import { BAR_GROUPS, groupOf, toolName, toolRows, type BarGroupId } from './toolGroups';
import { ToolWindow } from './toolWindow';

/** A window the bar opens (the green buttons) */
export interface BarWindow {
  open: () => void;
  isOpen: () => boolean;
}
export type BarWindowId = 'fin' | 'routes' | 'dia' | 'list' | 'rank' | 'news';

export interface BottomBarOptions {
  /** A tool was chosen (from a window, the phone's sheet or strip, or a button on the bar) */
  onTool: (d: ToolDef) => void;
  windows: Record<BarWindowId, BarWindow>;
  /** The underground view button (first in the subway window), made anew each time the window is drawn */
  undergroundButton: () => HTMLElement;
  /** Items of "More" that only a phone has (the bar has no room for them) */
  phoneItems: () => readonly OtherItem[];
}

/** Phone layout: a touch screen, or a narrow window (the same test as the style sheets) */
const PHONE = '(pointer: coarse), (max-width: 820px)';
const t = (key: string) => locale().t(key);
/** A menu sentence as a button name: no icon, no key in brackets ("💴 経営 (F)" → "経営") */
const nameOf = (key: string) =>
  stripIcons(t(key))
    .replace(/\s*[(（][A-Z][)）]$/, '')
    .trim();

const GREEN: { id: BarWindowId; icon: string; key: string }[] = [
  { id: 'fin', icon: '💴', key: 'ui.finBtn' },
  { id: 'routes', icon: '📋', key: 'ui.routesBtn' },
  { id: 'dia', icon: '📈', key: 'ui.diaBtn' },
  { id: 'list', icon: '📍', key: 'ui.listBtn' },
  { id: 'rank', icon: '🏆', key: 'ui.rankBtn' },
  { id: 'news', icon: '📰', key: 'ui.newsBtn' },
];

/**
 * The bottom bar (design v3 D-ui-shell.md 5 and 6). Replaces the old toolbar.ts.
 * Computer: chat, the building tools (blue), the windows (green), "More" and the clock. Each kind of tool opens a small window.
 * Phone: move, build, routes, management and "More"; building opens a sheet of tools, and a strip of the chosen kind stays afterwards.
 */
export class BottomBar {
  private readonly host: HTMLElement;
  private readonly bar = document.createElement('div');
  private readonly wins = new Map<BarGroupId, ToolWindow>();
  private readonly sheet: BuildSheet;
  readonly other: OtherMenu;
  private readonly media = matchMedia(PHONE);
  private tool: Tool = 'pan';
  private under = false;
  private picked: BarGroupId | null = null;
  private newsUnread = false;
  /** While a button of the bar chooses a tool: its side (surface or underground) is already set */
  private picking = false;

  constructor(private readonly o: BottomBarOptions) {
    this.host = document.getElementById('bottomBar')!;
    this.bar.className = 'bb-bar';
    this.host.append(this.bar);
    this.sheet = new BuildSheet(
      this.host,
      (d, g) => this.pick(d, g),
      () => this.o.onTool({ tool: 'pan', icon: '', label: () => '', title: () => '' }),
      () => this.refresh(),
      { close: () => t('ui.menuX.title'), more: () => t('ui.bar.moreTools') },
      (g) => (g === 'subway' ? this.o.undergroundButton() : null),
    );
    this.other = new OtherMenu(
      this.host,
      o.phoneItems,
      () => this.isPhone,
      () => t('ui.bar.mapView'),
      () => this.refresh(),
    );
    this.media.addEventListener('change', () => this.render());
    onLangChange(() => this.render());
    this.render();
    // The green buttons show which window is open; cheap enough to check a few times a second
    window.setInterval(() => this.refresh(), 400);
    document.addEventListener('toolwin:moved', () => this.avoidOptions());
  }

  get isPhone(): boolean {
    return this.media.matches;
  }

  /** Builds the bar again (the layout or the language changed) */
  render(): void {
    const phone = this.isPhone;
    this.host.classList.toggle('phone', phone);
    const chat = document.getElementById('chatBtn');
    const clock = document.getElementById('clock');
    const parts: HTMLElement[] = [];
    if (phone) {
      parts.push(
        this.button('pan', '✋', toolName('pan'), 'b', () => this.o.onTool(this.panDef())),
        this.button('build', '🏗', t('ui.bar.build'), 'b', () => {
          this.other.close();
          if (this.sheet.isOpen) this.sheet.close();
          else this.sheet.open(this.groupNow() ?? undefined);
        }),
        this.green('routes'),
        this.green('fin'),
        this.button('other', '☰', t('ui.bar.other'), 'g', () => {
          this.sheet.close();
          this.other.toggle();
        }),
      );
      for (const w of this.wins.values()) w.close();
      // Chat at the top left, the clock inside the company's figures at the top right
      if (chat) document.getElementById('hud')?.append(chat);
      if (clock) document.getElementById('status')?.prepend(clock);
    } else {
      this.sheet.close();
      const tools = document.createElement('div');
      tools.className = 'bb-group';
      tools.append(this.button('pan', '✋', toolName('pan'), 'b', () => this.o.onTool(this.panDef())));
      for (const g of BAR_GROUPS) tools.append(this.button(g.id, g.icon, g.label(), 'b', () => this.pressGroup(g.id)));
      const wins = document.createElement('div');
      wins.className = 'bb-group';
      for (const g of GREEN) wins.append(this.green(g.id));
      const more = this.button('other', '☰', t('ui.bar.other'), 'g', () => this.other.toggle());
      if (chat) parts.push(chat);
      parts.push(tools, this.sep(), wins, this.sep(), more);
      if (clock) parts.push(clock);
    }
    this.bar.replaceChildren(...parts);
    for (const w of this.wins.values()) if (w.isOpen) this.fill(w);
    this.sheet.render();
    if (this.other.isOpen) this.other.render();
    this.refresh();
  }

  private panDef(): ToolDef {
    return { tool: 'pan', icon: '✋', label: () => toolName('pan'), title: () => '' };
  }

  private sep(): HTMLElement {
    const s = document.createElement('span');
    s.className = 'bb-sep';
    return s;
  }

  private button(id: string, icon: string, name: string, color: 'b' | 'g', onClick: () => void, title?: string): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `bb-btn ${color}`;
    b.dataset.bar = id;
    if (title) b.title = title;
    const ic = document.createElement('span');
    ic.className = 'bb-ic';
    ic.textContent = icon;
    const nm = document.createElement('span');
    nm.className = 'bb-name';
    nm.textContent = name;
    b.append(ic, nm);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  private green(id: BarWindowId): HTMLButtonElement {
    const g = GREEN.find((x) => x.id === id)!;
    return this.button(
      id,
      g.icon,
      nameOf(g.key),
      'g',
      () => {
        this.o.windows[id].open();
        this.refresh();
      },
      stripIcons(t(`${g.key}.title`)),
    );
  }

  /** A kind's button on the bar (computer): a small window, or the tool at once for the airport and demolish */
  private pressGroup(id: BarGroupId): void {
    const g = BAR_GROUPS.find((x) => x.id === id)!;
    if (g.direct) return this.pick(toolRows(id)[0][0], id);
    let w = this.wins.get(id);
    if (w?.isOpen) return w.close();
    if (!w) {
      w = new ToolWindow(
        id,
        (d) => this.pick(d, id),
        () => this.refresh(),
        () => t('ui.menuX.title'),
        id === 'subway' ? () => this.o.undergroundButton() : undefined,
      );
      this.wins.set(id, w);
    }
    this.fill(w);
    w.open();
    this.refresh();
  }

  private fill(w: ToolWindow): void {
    w.render(BAR_GROUPS.find((g) => g.id === w.group)!.label(), toolRows(w.group));
    this.markTools(w.el, w.group);
  }

  private pick(d: ToolDef, group: BarGroupId): void {
    this.picked = group;
    this.under = !!d.under;
    this.picking = true;
    try {
      this.o.onTool(d);
    } finally {
      this.picking = false;
    }
  }

  /** The kind the chosen tool belongs to */
  private groupNow(): BarGroupId | null {
    if (this.tool === 'pan' || this.tool === 'route') return null;
    return groupOf(this.tool, this.picked, this.under ? true : undefined);
  }

  /** The chosen tool changed (by a button, a key, or the game itself). The bar's names stay; the kind's button gets a mark */
  highlight(tool: Tool): void {
    // A key or the game chose it: the surface side
    if (!this.picking && tool !== this.tool) this.under = false;
    this.tool = tool;
    const g = this.groupNow();
    if (g) this.picked = g;
    for (const w of this.wins.values()) this.markTools(w.el, w.group);
    this.sheet.highlight(tool, this.under, g);
    this.refresh();
    requestAnimationFrame(() => this.avoidOptions());
  }

  private markTools(root: HTMLElement, group: BarGroupId): void {
    const g = this.groupNow();
    root.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => {
      const sameSide = b.dataset.tool !== 'signal' && b.dataset.tool !== 'signalline' ? true : !!b.dataset.under === this.under;
      b.classList.toggle('on', b.dataset.tool === this.tool && group === g && sameSide);
    });
  }

  /** The marks on the bar: the chosen tool's kind, open small windows and windows, and new news */
  refresh(): void {
    const g = this.groupNow();
    const phone = this.isPhone;
    const root = document.documentElement;
    this.bar.querySelectorAll<HTMLElement>('[data-bar]').forEach((b) => {
      const id = b.dataset.bar!;
      let on = false;
      let open = false;
      if (id === 'pan') on = this.tool === 'pan' && !this.sheet.isOpen;
      else if (id === 'build') on = this.sheet.isOpen || !!this.sheet.stripShown || !!g;
      else if (id === 'other') on = this.other.isOpen;
      else if (GREEN.some((x) => x.id === id)) on = this.o.windows[id as BarWindowId].isOpen();
      else {
        on = g === id;
        open = !!this.wins.get(id as BarGroupId)?.isOpen;
      }
      b.classList.toggle('on', on);
      b.classList.toggle('open', open);
      if (id === 'news') b.classList.toggle('unread', this.newsUnread);
      if (id === 'other') b.classList.toggle('unread', phone ? this.other.hasBadge() : false);
    });
    const strip = phone && this.sheet.stripShown ? this.sheet.strip.offsetHeight + 8 : 0;
    const bar = phone ? `calc(62px + ${strip}px + env(safe-area-inset-bottom))` : '';
    if (root.style.getPropertyValue('--bar-h') !== bar) root.style.setProperty('--bar-h', bar);
  }

  setNewsUnread(on: boolean): void {
    this.newsUnread = on;
    this.refresh();
  }

  /** Esc: closes the top small window (the one in front). True when one was closed */
  closeTop(): boolean {
    if (this.other.isOpen) {
      this.other.close();
      return true;
    }
    if (this.sheet.isOpen) {
      this.sheet.close();
      return true;
    }
    const open = [...this.wins.values()].filter((w) => w.isOpen).sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex));
    if (!open.length) return false;
    open[0].close();
    return true;
  }

  /**
   * What the first-steps guide points at for `selector` (design 7): the tool itself when it is in view,
   * otherwise the button that brings it into view (the kind on a computer; the build button or the tab on a phone).
   */
  guideTarget(selector: string): HTMLElement | null {
    if (selector === '#routesBtn') return this.bar.querySelector<HTMLElement>('[data-bar="routes"]');
    const m = /data-tool="(\w+)"/.exec(selector);
    if (!m) return document.querySelector<HTMLElement>(selector);
    const tool = m[1] as Tool;
    const open = [...this.wins.values()].find((w) => w.isOpen && w.el.querySelector(`[data-tool="${tool}"]`));
    const group = open?.group ?? groupOf(tool);
    if (!group) return null;
    if (this.isPhone) return this.sheet.targetFor(tool, group) ?? this.bar.querySelector<HTMLElement>('[data-bar="build"]');
    const w = this.wins.get(group);
    if (w?.isOpen) return w.el.querySelector<HTMLElement>(`[data-tool="${tool}"]`);
    return this.bar.querySelector<HTMLElement>(`[data-bar="${group}"]`);
  }

  /** The option windows of a tool (station, facility and so on) move off an open small window that they would cover (computer) */
  avoidOptions(): void {
    if (this.isPhone) return;
    const wins = [...this.wins.values()].filter((w) => w.isOpen).map((w) => w.el.getBoundingClientRect());
    for (const id of ['stationOpts', 'facilityOpts', 'centerOpts', 'airportOpts', 'bulldozeOpts', 'signalOpts', 'subwayOpts']) {
      const el = document.getElementById(id);
      if (!el || el.hidden) continue;
      el.style.left = el.style.top = '';
      for (const r of wins) {
        const o = el.getBoundingClientRect();
        if (o.right <= r.left || o.left >= r.right || o.bottom <= r.top || o.top >= r.bottom) continue;
        // To the right of the small window when there is room, otherwise above it
        if (r.right + 8 + o.width <= innerWidth) el.style.left = `${r.right + 8}px`;
        else el.style.top = `${Math.max(0, r.top - o.height - 8)}px`;
      }
    }
  }
}
