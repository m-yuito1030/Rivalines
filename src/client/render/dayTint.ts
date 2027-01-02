import { type ColorSource, Container } from 'pixi.js';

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
export const times = (a: number, b: number): number => {
  const ch = (s: number) => Math.round((((a >> s) & 255) * ((b >> s) & 255)) / 255) << s;
  return ch(16) | ch(8) | ch(0);
};

/** The ground of the map (the subway's backdrop, the chunks, the subway's tracks, in this order). It is tinted as one */
export function mapGround(chunks: Container): Container {
  const ground = new Container();
  ground.label = 'dayGround';
  ground.addChild(chunks);
  return ground;
}

/** The grey backdrop of the subway goes under the (see-through) chunks, its tunnels right above them (below the stops and vehicles) */
export function addUnderground(ground: Container, backdrop: Container, tracks: Container): void {
  ground.addChildAt(backdrop, 0);
  ground.addChildAt(tracks, 2);
}

/**
 * Day and night. The world is darkened by tinting what is drawn, not by laying a dark sheet over the screen: that way the lamps of the vehicles
 * (drawn later) can stay bright. A layer added later goes into the map ground or among the children of the transit layer (both are tinted
 * by themselves); anywhere else it must be one of the parts given here.
 * What is left out on purpose: the preview of what is being built (it stays easy to see at night), the labels and the HUD.
 */
export class Daylight {
  private last = -1;

  constructor(
    private readonly background: { color: ColorSource } | null,
    private readonly transitLayer: { setDaylight(tint: number): void },
    /** The other parts of the world: the map ground, the construction effects */
    private readonly parts: Container[],
  ) {}

  /** The colour of the light (0xffffff = as drawn) */
  update(tint: number): void {
    if (tint === this.last) return;
    this.last = tint;
    this.transitLayer.setDaylight(tint);
    for (const p of this.parts) p.tint = tint;
    if (this.background) this.background.color = times(BACKGROUND, tint);
  }
}
