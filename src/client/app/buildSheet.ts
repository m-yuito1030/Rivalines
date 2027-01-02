import type { ToolDef } from '../ui/shell/registry';
import { BAR_GROUPS, toolsOf, type BarGroupId } from './toolGroups';

export interface BuildSheetTexts {
  close: () => string;
  /** The ∧ of the strip: back to the list of tools */
  more: () => string;
}

/**
 * The phone's building tools (design v3 D-ui-shell.md 6): a sheet from the bottom with a tab for each kind and the tools in 4 columns.
 * Choosing a tool closes the sheet and leaves a strip with the same kind's tools. ∧ brings the sheet back, ✕ goes back to moving the map.
 */
export class BuildSheet {
  readonly sheet = document.createElement('div');
  readonly strip = document.createElement('div');
  private tab: BarGroupId = 'road';
  private stripGroup: BarGroupId | null = null;
  private current: { tool: string; under: boolean; group: BarGroupId | null } = { tool: 'pan', under: false, group: null };

  constructor(
    host: HTMLElement,
    private readonly onPick: (d: ToolDef, group: BarGroupId) => void,
    private readonly onExit: () => void,
    private readonly onChange: () => void,
    private readonly texts: BuildSheetTexts,
    /** A button that is not a tool, put first in a kind's list (the underground view in the subway tab) */
    private readonly extra?: (group: BarGroupId) => HTMLElement | null,
  ) {
    this.sheet.className = 'build-sheet';
    this.sheet.hidden = true;
    this.strip.className = 'tool-strip';
    this.strip.hidden = true;
    host.append(this.sheet, this.strip);
  }

  get isOpen(): boolean {
    return !this.sheet.hidden;
  }
  get stripShown(): BarGroupId | null {
    return this.strip.hidden ? null : this.stripGroup;
  }
  get activeTab(): BarGroupId {
    return this.tab;
  }

  open(group?: BarGroupId): void {
    if (group) this.tab = group;
    else if (this.stripGroup) this.tab = this.stripGroup;
    this.strip.hidden = true;
    this.sheet.hidden = false;
    this.render();
    this.onChange();
  }

  close(): void {
    if (this.sheet.hidden) return;
    this.sheet.hidden = true;
    // Closing the list while a tool is chosen leaves its strip
    if (this.stripGroup && this.current.tool !== 'pan') this.strip.hidden = false;
    this.onChange();
  }

  /** The chosen tool changed: show the strip of its kind (or nothing while moving the map) */
  highlight(tool: string, under: boolean, group: BarGroupId | null): void {
    this.current = { tool, under, group };
    if (tool === 'pan' || tool === 'route' || !group) {
      this.stripGroup = null;
      this.strip.hidden = true;
    } else {
      this.stripGroup = group;
      this.strip.hidden = !this.sheet.hidden;
    }
    this.render();
    this.onChange();
  }

  /** Everything again (the language changed, or a bundle added tools) */
  render(): void {
    if (!this.sheet.hidden) this.renderSheet();
    if (this.stripGroup) this.renderStrip(this.stripGroup);
  }

  /** The element the first-steps guide should point at for a tool, or null when neither the sheet nor the strip shows it */
  targetFor(tool: string, group: BarGroupId): HTMLElement | null {
    if (this.stripShown === group) return this.strip.querySelector<HTMLElement>(`[data-tool="${tool}"]`);
    if (!this.isOpen) return null;
    if (this.tab !== group) return this.sheet.querySelector<HTMLElement>(`[data-tab="${group}"]`);
    return this.sheet.querySelector<HTMLElement>(`.bs-grid [data-tool="${tool}"]`);
  }

  private isOn(d: ToolDef, group: BarGroupId): boolean {
    return d.tool === this.current.tool && group === this.current.group && (d.under === undefined || !!d.under === this.current.under);
  }

  private renderSheet(): void {
    const tabs = document.createElement('div');
    tabs.className = 'bs-tabs';
    for (const g of BAR_GROUPS) {
      const t = document.createElement('button');
      t.type = 'button';
      t.dataset.tab = g.id;
      t.textContent = g.label();
      t.classList.toggle('on', g.id === this.tab);
      t.addEventListener('click', () => {
        this.tab = g.id;
        this.renderSheet();
      });
      tabs.append(t);
    }
    const grid = document.createElement('div');
    grid.className = 'bs-grid';
    const extra = this.extra?.(this.tab);
    if (extra) grid.append(extra);
    for (const d of toolsOf(this.tab)) {
      const b = this.toolButton(d, this.tab, true);
      grid.append(b);
    }
    const handle = document.createElement('div');
    handle.className = 'bs-handle';
    handle.addEventListener('click', () => this.close());
    this.sheet.replaceChildren(handle, tabs, grid);
    tabs.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private renderStrip(group: BarGroupId): void {
    const name = document.createElement('span');
    name.className = 'ts-name';
    name.textContent = BAR_GROUPS.find((g) => g.id === group)?.label() ?? '';
    const row = document.createElement('div');
    row.className = 'ts-tools';
    for (const d of toolsOf(group)) row.append(this.toolButton(d, group, false));
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'ts-more';
    more.textContent = '∧';
    more.title = more.ariaLabel = this.texts.more();
    more.addEventListener('click', () => this.open(group));
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'ts-x';
    x.textContent = '✕';
    x.title = x.ariaLabel = this.texts.close();
    x.addEventListener('click', () => this.onExit());
    this.strip.replaceChildren(name, row, more, x);
    row.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private toolButton(d: ToolDef, group: BarGroupId, named: boolean): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.tool = d.tool;
    if (d.under) b.dataset.under = '1';
    if (d.tool === 'bulldoze' || d.tool === 'subwaydel') b.classList.add('del');
    b.classList.toggle('on', this.isOn(d, group));
    b.title = d.title();
    const ic = document.createElement('span');
    ic.className = 'tw-ic';
    ic.textContent = d.icon;
    b.append(ic);
    if (named) {
      const nm = document.createElement('span');
      nm.className = 'tw-name';
      nm.textContent = d.label();
      b.append(nm);
    } else b.ariaLabel = d.label();
    b.addEventListener('click', () => {
      this.onPick(d, group);
      this.close();
    });
    return b;
  }
}
