/** A full-screen window that is opened from the bottom bar or "More" (by calling open) and closed by its own button or Esc */
export class Sheet {
  private readonly listeners: (() => void)[] = [];

  constructor(
    readonly modal: HTMLElement,
    closer: HTMLElement,
  ) {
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
