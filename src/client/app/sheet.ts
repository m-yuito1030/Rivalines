/** A full-screen window that is opened by a menu button and closed by its own button or Esc */
export class Sheet {
  private readonly listeners: (() => void)[] = [];

  constructor(
    readonly modal: HTMLElement,
    opener: HTMLElement,
    closer: HTMLElement,
  ) {
    opener.addEventListener('click', () => this.open());
    closer.addEventListener('click', () => this.close());
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.isOpen && this.close());
  }

  get isOpen(): boolean {
    return !this.modal.hidden;
  }

  /** Called each time the window is opened, to fill it with the latest content */
  onOpen(fn: () => void): void {
    this.listeners.push(fn);
  }

  open(): void {
    for (const fn of this.listeners) fn();
    this.modal.hidden = false;
  }

  close(): void {
    this.modal.hidden = true;
  }
}
