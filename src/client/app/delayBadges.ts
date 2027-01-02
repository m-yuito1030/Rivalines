import type { Transit, Vehicle } from '../../shared/sim/network/transit';
import type { ToScreen } from './moneyFloat';

/** Cap on how many are shown (so a crowded town does not fill the screen with text) */
const MAX_BADGES = 40;
/** Not shown when zoomed out beyond this (small display) */
const MIN_ZOOM = 0.3;

/** The minutes the server sent for one of the company's own vehicles (VehDelayField.dl), while the display is on */
export const lateOf = (v: Vehicle): number => (v as Vehicle & { dl?: number }).dl ?? 0;

/**
 * The map's delay display (I-crossing-passengers.md 5.5, R-40): below each of the company's own vehicles that is late, "N min late".
 * Switched in "More" (registerMapToggle, kept on the device). The numbers come from the server only while it is on, so nothing is drawn when off.
 * A label like the boarding badges: outside the world layer, so the night tint does not darken it (C-sprites.md 2.3)
 */
export class DelayBadges {
  on = false;
  private pool: HTMLElement[] = [];

  constructor(
    private transit: Transit,
    private toScreen: ToScreen,
    private zoom: () => number,
    private text: (min: number) => string,
  ) {}

  /** Call every frame */
  update(): void {
    let n = 0;
    if (this.on && this.zoom() >= MIN_ZOOM) {
      for (const v of this.transit.vehicles) {
        if (n >= MAX_BADGES) break;
        const min = lateOf(v);
        if (min < 1) continue;
        const p = this.transit.position(v);
        const s = this.toScreen(p.x + 0.5, p.y + 0.5);
        if (!s) continue;
        const el = this.el(n++);
        const text = this.text(min);
        if (el.textContent !== text) el.textContent = text;
        el.style.display = '';
        // Below the vehicle, so it does not cover the boarding badge above it
        el.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y + 10 * Math.min(1.5, this.zoom() + 0.4))}px) translate(-50%, 0)`;
      }
    }
    for (let i = n; i < this.pool.length; i++) this.pool[i].style.display = 'none';
  }

  private el(i: number): HTMLElement {
    let e = this.pool[i];
    if (!e) {
      e = document.createElement('div');
      e.className = 'pax-badge delay-badge';
      // Placed before the HUD (and without a z-index) so panels and windows cover the badges
      document.body.insertBefore(e, document.getElementById('hud'));
      this.pool[i] = e;
    }
    return e;
  }
}
