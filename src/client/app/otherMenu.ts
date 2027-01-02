import { mapToggles, otherItems, switchMapToggle, type MapToggle, type OtherItem } from '../ui/shell/registry';

/**
 * "More" on the bottom bar (design v3 D-ui-shell.md 1 and 6): named buttons for what is not on the bar, and below them the map display switches.
 * On a computer it pops up above its button; on a phone it is a sheet from the bottom. The items come from `registerOtherItem`
 * (this bundle's own, and other bundles' such as the goals), plus on a phone the windows the bar has no room for.
 */
export class OtherMenu {
  readonly el = document.createElement('div');

  constructor(
    host: HTMLElement,
    /** Items shown first, only on a phone (timetable, list, ranking, news) */
    private readonly phoneItems: () => readonly OtherItem[],
    private readonly isPhone: () => boolean,
    private readonly toggleHead: () => string,
    private readonly onChange: () => void,
  ) {
    this.el.className = 'other-menu';
    this.el.hidden = true;
    this.el.setAttribute('role', 'menu');
    host.append(this.el);
    document.addEventListener('pointerdown', (e) => {
      if (this.el.hidden) return;
      const t = e.target as HTMLElement;
      if (this.el.contains(t) || t.closest('[data-bar="other"]')) return;
      this.close();
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    this.render();
    this.el.hidden = false;
    this.onChange();
  }

  close(): void {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.onChange();
  }

  /** The items in the order they are shown */
  items(): OtherItem[] {
    return [...(this.isPhone() ? this.phoneItems() : []), ...otherItems()];
  }

  /** Whether any item has a mark (new news and so on): the "More" button gets one too */
  hasBadge(): boolean {
    return this.items().some((i) => (i.badge?.() ?? 0) > 0);
  }

  render(): void {
    const list = document.createElement('div');
    list.className = 'om-items';
    for (const it of this.items()) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.item = it.id;
      b.setAttribute('role', 'menuitem');
      b.textContent = `${it.icon} ${it.label()}`;
      if ((it.badge?.() ?? 0) > 0) b.classList.add('unread');
      b.addEventListener('click', () => {
        this.close();
        it.open();
      });
      list.append(b);
    }
    const parts: HTMLElement[] = [list];
    const toggles = mapToggles();
    if (toggles.length) {
      const head = document.createElement('div');
      head.className = 'om-head';
      head.textContent = this.toggleHead();
      const box = document.createElement('div');
      box.className = 'om-toggles';
      for (const t of toggles) box.append(this.toggle1(t));
      parts.push(head, box);
    }
    this.el.replaceChildren(...parts);
  }

  private toggle1(t: MapToggle): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.toggle = t.id;
    b.setAttribute('role', 'menuitemcheckbox');
    const sync = () => {
      const on = t.get();
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    };
    b.textContent = `${t.icon} ${t.label()}`;
    sync();
    // A switch leaves the menu open, so that several can be changed in a row
    b.addEventListener('click', () => {
      switchMapToggle(t, !t.get());
      sync();
    });
    return b;
  }
}

/** The window with the steps of "Add to Home Screen" (bundle K, R-52). Until it is there, the item shows a short message */
let addToHomeWindow: (() => void) | null = null;
export const setAddToHomeWindow = (open: () => void): void => void (addToHomeWindow = open);
export const openAddToHome = (fallback: () => void): void => (addToHomeWindow ?? fallback)();
