import { sectionsOf, type PanelCtx, type PanelId } from './registry';

/**
 * The sections of a panel's tabs (design v3 D-ui-shell.md 4.1). A tab's sections are built once, the first time the tab opens,
 * and only the open tab's sections are updated. The tabbed window around it is made with the management screen (D4).
 */
export class TabSections {
  private built = new Map<string, { update?: (el: HTMLElement, ctx: PanelCtx) => void; el: HTMLElement }[]>();

  constructor(
    private panel: PanelId,
    private ctx: () => PanelCtx,
  ) {}

  /** The elements of the tab's sections, in order. Built the first time only; a section whose `when` is false is not built */
  open(tab: string): HTMLElement[] {
    let list = this.built.get(tab);
    if (!list) {
      const ctx = this.ctx();
      list = sectionsOf(this.panel, tab)
        .filter((s) => s.when?.(ctx) ?? true)
        .map((s) => ({ update: s.update, el: s.create(ctx) }));
      this.built.set(tab, list);
    }
    return list.map((s) => s.el);
  }

  /** Called at an interval while the panel is open, with the open tab */
  update(tab: string): void {
    const list = this.built.get(tab);
    if (!list) return;
    const ctx = this.ctx();
    for (const s of list) s.update?.(s.el, ctx);
  }
}
