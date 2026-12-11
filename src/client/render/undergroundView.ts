import { ColorMatrixFilter, type Container, Graphics } from 'pixi.js';
import { LEVEL_PX } from '../../shared/world/constants';
import { DX8, DY8 } from '../../shared/world/directions';
import type { GameMap } from '../../shared/world/gameMap';
import { hasSub, subConn, subDepth } from '../../shared/world/subway';
import type { View } from './chunkRenderer';

/** Colour of each depth (1 = shallow ... 4 = deep), used for the tunnel walls */
export const DEPTH_COLORS = [0x5fd3ff, 0x4aa3ff, 0x8a7cff, 0xc45cff] as const;
const MAX_TILES = 40_000;
/** The grid is left out when more tiles than this would be needed (zoomed far out) */
const MAX_GRID_TILES = 12_000;
/** How strong the surface shows in the see-through mode (0 = gone, 1 = as usual) */
const GHOST_ALPHA = 0.42;

/**
 * - solid: only the underground is shown (the surface is not drawn at all; a dim grid keeps the sense of place)
 * - ghost: the surface stays as a pale grey ghost, for the jobs that need both worlds (portals, and making a rail route)
 */
export type UndergroundMode = 'off' | 'solid' | 'ghost';

/**
 * The underground view. Surface and underground are two separate screens: underground you see the tunnels with their track,
 * and the subway stations, depots and trains, drawn the same way as on the surface.
 * It is on while a subway tool is selected, while a rail route is being made, or when the player switches it on with the button (PageDown / PageUp).
 * The tunnels are redrawn only when the subway layer changes (map.subwayVer).
 */
export class UndergroundView {
  /** The ground behind the tunnels */
  readonly backdrop = new Graphics();
  /** The subway tunnels */
  readonly tracks = new Graphics();
  private ver = -1;
  private state: UndergroundMode = 'off';
  /** The area (and zoom, subway version) the backdrop was last drawn for */
  private drawn: (View & { ver: number }) | null = null;
  private readonly ghostFilter = new ColorMatrixFilter();

  /** surface: the container that draws the surface (hidden or faded while the view is on) */
  constructor(
    private readonly map: GameMap,
    private readonly surface: Container,
  ) {
    this.backdrop.visible = false;
    this.tracks.visible = false;
    // Grey out the surface: a desaturated, slightly darkened and blue-tinted copy
    this.ghostFilter.desaturate();
    this.ghostFilter.brightness(0.85, true);
  }

  set mode(v: UndergroundMode) {
    if (v === this.state) return;
    this.state = v;
    const on = v !== 'off';
    this.backdrop.visible = on;
    this.tracks.visible = on;
    this.surface.visible = v !== 'solid';
    this.surface.filters = v === 'ghost' ? [this.ghostFilter] : null;
    this.surface.alpha = v === 'ghost' ? GHOST_ALPHA : 1;
    this.ver = -1;
    this.drawn = null;
    if (!on) {
      this.backdrop.clear();
      this.tracks.clear();
    }
  }

  get mode(): UndergroundMode {
    return this.state;
  }

  get active(): boolean {
    return this.state !== 'off';
  }

  draw(view: View): void {
    if (!this.active) return;
    this.drawBackdrop(view);
    if (this.ver === this.map.subwayVer) return;
    this.ver = this.map.subwayVer;
    this.drawTracks();
  }

  /** The dim ground: a flat colour, and (solid mode) a tile grid that follows the terrain, with water marked because nothing can be dug there */
  private drawBackdrop(view: View): void {
    const d = this.drawn;
    const m = this.map;
    if (d && d.zoom === view.zoom && d.ver === m.editVersion && view.left >= d.left && view.right <= d.right && view.top >= d.top && view.bottom <= d.bottom) return;
    const w = view.right - view.left;
    const h = view.bottom - view.top;
    const wide = { left: view.left - w * 0.4, right: view.right + w * 0.4, top: view.top - h * 0.4, bottom: view.bottom + h * 0.4, zoom: view.zoom };
    this.drawn = { ...wide, ver: m.editVersion };
    const g = this.backdrop.clear();
    g.rect(wide.left, wide.top, wide.right - wide.left, wide.bottom - wide.top).fill(this.state === 'ghost' ? 0x1b2a3a : 0x171b22);
    if (this.state !== 'solid') return;
    // A tile (x,y) is at world x = (x-y)*32, y = (x+y)*16 (minus the height), so walk the diagonals: u = x-y, s = x+y
    const u0 = Math.floor(wide.left / 32);
    const u1 = Math.ceil(wide.right / 32);
    const s0 = Math.floor(wide.top / 16) - 2;
    const s1 = Math.ceil((wide.bottom + 8 * LEVEL_PX) / 16);
    if (((u1 - u0) * (s1 - s0)) / 2 > MAX_GRID_TILES) return;
    const land: [number, number][] = [];
    const water: [number, number][] = [];
    for (let s = s0; s <= s1; s++) {
      for (let u = u0 + ((((s + u0) % 2) + 2) % 2); u <= u1; u += 2) {
        const x = (s + u) / 2;
        const y = (s - u) / 2;
        if (!m.inBounds(x, y)) continue;
        const level = m.levelAt(x, y);
        (level > 0 ? land : water).push([u * 32, s * 16 - level * LEVEL_PX]);
      }
    }
    for (const [cx, top] of water) g.poly([cx, top, cx + 32, top + 16, cx, top + 32, cx - 32, top + 16]);
    if (water.length) g.fill(0x16304a);
    for (const [cx, top] of land)
      g.moveTo(cx - 32, top + 16)
        .lineTo(cx, top)
        .lineTo(cx + 32, top + 16);
    if (land.length) g.stroke({ width: 1, color: 0x2c3542 });
  }

  /** Each tunnel is drawn as an open floor with real track on it: walls in the colour of the depth, ballast, sleepers and two rails */
  private drawTracks(): void {
    const m = this.map;
    const tiles: { u: number; v: number; level: number; s: number }[] = [];
    m.subway.forEachNonZero((i, s) => {
      if (!hasSub(s) || tiles.length >= MAX_TILES) return;
      const x = i % m.size;
      const y = (i - x) / m.size;
      tiles.push({ u: x + 0.5, v: y + 0.5, level: m.levelAt(x, y), s });
    });
    const g = this.tracks.clear();
    type Tile = (typeof tiles)[number];
    const P = (t: Tile, u: number, v: number): [number, number] => [(u - v) * 32, (u + v) * 16 - t.level * LEVEL_PX];
    /** Every half-segment of a tile (centre -> the edge toward a connected neighbour): its end and its unit vectors along and across */
    const arms = (t: Tile, fn: (du: number, dv: number, len: number) => void) => {
      const conn = subConn(t.s);
      for (let d = 0; d < 8; d++) {
        if (!(conn & (1 << d))) continue;
        const len = Math.hypot(DX8[d], DY8[d]) / 2;
        fn(DX8[d] / (2 * len), DY8[d] / (2 * len), len);
      }
    };
    /** A strip of half-width hw along one arm, plus a square at the centre so that corners have no gap */
    const strip = (t: Tile, hw: number, color: number) => {
      const corner = (u: number, v: number) => P(t, u, v);
      arms(t, (du, dv, len) => {
        const pu = -dv * hw;
        const pv = du * hw;
        const eu = t.u + du * len;
        const ev = t.v + dv * len;
        g.poly([...corner(t.u + pu, t.v + pv), ...corner(eu + pu, ev + pv), ...corner(eu - pu, ev - pv), ...corner(t.u - pu, t.v - pv)]).fill(color);
      });
      const ring: number[] = [];
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 + Math.PI / 8;
        ring.push(...corner(t.u + Math.cos(a) * hw * 1.08, t.v + Math.sin(a) * hw * 1.08));
      }
      g.poly(ring).fill(color);
    };
    // Layer by layer over all tiles, so that a neighbour's wall never covers this tile's floor
    for (const t of tiles) strip(t, 0.36, DEPTH_COLORS[subDepth(t.s) - 1]);
    for (const t of tiles) strip(t, 0.31, 0x4a4f58);
    for (const t of tiles) strip(t, 0.2, 0x77695a);
    for (const t of tiles) {
      arms(t, (du, dv, len) => {
        for (let a = 0.07; a < len; a += 0.17) {
          const cu = t.u + du * a;
          const cv = t.v + dv * a;
          g.moveTo(...P(t, cu - dv * 0.17, cv + du * 0.17)).lineTo(...P(t, cu + dv * 0.17, cv - du * 0.17));
        }
      });
    }
    if (tiles.length) g.stroke({ width: 2.6, color: 0x3b2c20 });
    for (const side of [-0.1, 0.1]) {
      for (const t of tiles) {
        const ends: [number, number, number][] = [];
        arms(t, (du, dv, len) => ends.push([du, dv, len]));
        // Two connections: one smooth curve from edge to edge. Otherwise: from each edge to the centre
        if (ends.length === 2) {
          const [[au, av, al], [bu, bv, bl]] = ends;
          // The side offset flips on the second arm, because it is travelled the other way round.
          // The control point is where the two offset lines meet (the mitre of the corner)
          const k = side / Math.max(0.25, 1 - (au * bu + av * bv));
          const from = P(t, t.u + au * al - av * side, t.v + av * al + au * side);
          const mid = P(t, t.u + (bv - av) * k, t.v + (au - bu) * k);
          const to = P(t, t.u + bu * bl + bv * side, t.v + bv * bl - bu * side);
          g.moveTo(...from).quadraticCurveTo(...mid, ...to);
        } else for (const [du, dv, len] of ends) g.moveTo(...P(t, t.u - dv * side, t.v + du * side)).lineTo(...P(t, t.u + du * len - dv * side, t.v + dv * len + du * side));
      }
    }
    if (tiles.length) g.stroke({ width: 1.5, color: 0xdfe6ee });
  }
}
