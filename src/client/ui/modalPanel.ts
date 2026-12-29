import { keepScroll } from './keepScroll';

/** After the last scroll event, how long (ms) the window waits before it redraws: a redraw stops a swipe that is still gliding */
const SCROLL_REST = 600;

/**
 * The shared part of full-screen windows (management, ranking, list, timetable, statistics, analysis, auctions).
 * Handles opening and closing, and redrawing periodically while open. Each panel writes its own content drawing (render).
 */
export abstract class ModalPanel {
  private timer = 0;
  private scrolledAt = -Infinity;
  private touching = false;

  /**
   * @param modal the element of the whole window (opened and closed with hidden)
   * @param intervalMs the interval (ms) at which render is called while open
   */
  protected constructor(
    protected readonly modal: HTMLElement,
    private readonly intervalMs: number,
  ) {
    modal.addEventListener('scroll', () => (this.scrolledAt = performance.now()), { capture: true, passive: true });
    // Once a swipe scrolls, the browser cancels the pointer, so only touch events tell that the finger is still down
    for (const type of ['touchstart', 'touchend', 'touchcancel'] as const) {
      window.addEventListener(type, (e) => (this.touching = e.touches.length > 0), { capture: true, passive: true });
    }
  }

  get isOpen(): boolean {
    return !this.modal.hidden;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    this.modal.hidden = false;
    this.onOpen();
    this.timer = window.setInterval(() => this.tick(), this.intervalMs);
  }

  /** The periodic redraw. It must not take a table away from under a swipe, nor send it back to the left */
  private tick(): void {
    if (this.touching || performance.now() - this.scrolledAt < SCROLL_REST) return;
    keepScroll(this.modal, () => this.render());
  }

  close(): void {
    this.modal.hidden = true;
    clearInterval(this.timer);
  }

  /** Once right after opening. By default, draw immediately */
  protected onOpen(): void {
    this.render();
  }

  /** Draw the content (called periodically while open) */
  protected abstract render(): void;
}
