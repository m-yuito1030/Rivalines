import type { Container, Renderer } from 'pixi.js';
import { lampLevel } from './vehicleLamps';

/** What is behind the map (seen past its edges) */
export const BACKGROUND = 0x0b1a2b;

/** Multiply color by time of day (0-24): blue and dark at night, warm at dawn and dusk */
const TINTS: [number, [number, number, number]][] = [
  [0, [78, 90, 140]],
  [5, [88, 100, 150]],
  [6.2, [255, 196, 160]],
  [7.8, [255, 242, 228]],
  [9, [255, 255, 255]],
  [16, [255, 255, 255]],
  [17.6, [255, 216, 172]],
  [19, [160, 146, 190]],
  [20.6, [86, 96, 146]],
  [24, [78, 90, 140]],
];
export function tintOf(hour: number): number {
  for (let i = 1; i < TINTS.length; i++) {
    const [h1, c1] = TINTS[i];
    if (hour <= h1) {
      const [h0, c0] = TINTS[i - 1];
      const t = (hour - h0) / (h1 - h0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * t);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * t);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * t);
      // Quantize, so the tint changes only now and then
      return ((r & 0xfc) << 16) | ((g & 0xfc) << 8) | (b & 0xfc);
    }
  }
  return 0xffffff;
}

/** Multiply two colours (0xRRGGBB) */
const times = (a: number, b: number): number => {
  const ch = (s: number) => Math.round((((a >> s) & 255) * ((b >> s) & 255)) / 255) << s;
  return ch(16) | ch(8) | ch(0);
};

/**
 * Day and night. The world is darkened by tinting what is drawn, not by laying a dark sheet over the screen: that way the lamps of the vehicles
 * can stay bright and are still hidden by the buildings in front of them.
 */
export class Daylight {
  private last = -1;

  constructor(
    private readonly renderer: Renderer,
    private readonly transitLayer: { setDaylight(tint: number, lamps: number): void },
    /** The other parts of the world (the ground, construction effects, tool previews) */
    private readonly parts: Container[],
  ) {}

  /** hour: 0-24, or null for a place where it is always the same (underground) */
  update(hour: number | null): void {
    const tint = hour === null ? 0xffffff : tintOf(hour);
    this.transitLayer.setDaylight(tint, hour === null ? 0 : lampLevel(hour));
    if (tint === this.last) return;
    this.last = tint;
    for (const p of this.parts) p.tint = tint;
    this.renderer.background.color = times(BACKGROUND, tint);
  }
}
