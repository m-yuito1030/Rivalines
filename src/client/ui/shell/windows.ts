/** A full-screen window (ModalPanel, Sheet, or a wrapper around one) */
export interface ShellWindow {
  readonly isOpen: boolean;
  open(): void;
  close(): void;
}

/**
 * "Only one full-screen window open at a time" (moved from main.ts).
 * A window added with `exclusive` closes the others when it opens. One added without it is only closed by the others.
 */
export class Windows {
  private list: ShellWindow[] = [];

  add(w: ShellWindow, exclusive = true): void {
    this.list.push(w);
    if (!exclusive) return;
    const open = w.open.bind(w);
    w.open = () => {
      this.closeAll(w);
      open();
    };
  }

  /** Closes every open window except `except` */
  closeAll(except?: ShellWindow): void {
    for (const w of this.list) if (w !== except && w.isOpen) w.close();
  }
}
