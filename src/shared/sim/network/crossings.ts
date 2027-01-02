import type { Transit } from './transit';
import type { Vehicle } from './types';

/** A train closes a level crossing this many ticks (at its full speed) before it gets there (I-crossing-passengers.md 3.3; 4 game minutes, 10 real seconds) */
export const CROSSING_LEAD_TICKS = 50;

/** The crossings on a train's path: the path they were found on, their indexes into it (ascending), and the first one not closed yet */
interface Plan {
  path: Float64Array;
  xing: number[];
  xi: number;
}

/**
 * Level crossings and their gates (I-crossing-passengers.md 3.2, 3.3). Nothing here is saved: the list is made from the map,
 * and the gates are closed again from where the trains are (`resyncAll` after loading).
 * A crossing is a surface tile with a road and a surface rail on it. Its surface rail node is the tile index itself,
 * so subway and deck nodes (index + size² and more) never match.
 */
export class Crossings {
  /** The crossing tiles */
  readonly tiles = new Set<number>();
  /** Crossing -> the trains that keep it closed (vehicle id -> owning company, 0 = none) */
  readonly closedBy = new Map<number, Map<number, number>>();
  /** Train -> the crossings it keeps closed */
  readonly byTrain = new Map<number, Set<number>>();
  private readonly plans = new Map<number, Plan>();
  /** Screen: the closed crossings the server last reported (frame.xc) */
  readonly shown = new Set<number>();

  constructor(private readonly t: Transit) {}

  /** Make the list from the map (after loading a world) */
  rebuild(): void {
    const m = this.t.map;
    this.tiles.clear();
    m.road.forEachNonZero((i) => {
      if (m.isLevelCrossing(i)) this.tiles.add(i);
    });
    for (const i of [...this.closedBy.keys()]) if (!this.tiles.has(i)) this.drop(i);
  }

  /** A new crossing (`crossingAdded`): add it, and close it again for the trains whose path goes over it */
  add(x: number, y: number): void {
    const m = this.t.map;
    if (!m.inBounds(x, y)) return;
    const i = m.idx(x, y);
    if (this.tiles.has(i) || !m.isLevelCrossing(i)) return;
    this.tiles.add(i);
    for (const v of this.t.vehicles) {
      if (v.mode !== 'rail' || !(v.path.includes(i) || v.trail.includes(i))) continue;
      this.plans.delete(v.id);
      this.resync(v);
    }
  }

  /** The network changed in these rectangles (x0 < 0 = anywhere): crossings there that are gone leave the list */
  recheck(rects: { x0: number; y0: number; x1: number; y1: number }[]): void {
    if (!this.tiles.size) return;
    const m = this.t.map;
    const all = rects.some((r) => r.x0 < 0);
    for (const i of [...this.tiles]) {
      if (m.isLevelCrossing(i)) continue;
      const x = m.xOf(i);
      const y = m.yOf(i);
      if (all || rects.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1)) {
        this.tiles.delete(i);
        this.drop(i);
      }
    }
  }

  /** Whether the gates are down: some train keeps it closed whose company is not logged out (a stopped train does not close crossings) */
  isClosed(i: number): boolean {
    const c = this.closedBy.get(i);
    if (!c) return false;
    for (const owner of c.values()) if (!owner || !this.t.frozen.has(owner)) return true;
    return false;
  }

  /** The crossings whose gates are down now */
  closedTiles(): number[] {
    const out: number[] = [];
    for (const i of this.closedBy.keys()) if (this.isClosed(i)) out.push(i);
    return out;
  }

  /** How many tiles ahead a train closes a crossing */
  private lead(v: Vehicle): number {
    return Math.ceil(v.speed * CROSSING_LEAD_TICKS);
  }

  private planOf(v: Vehicle): Plan {
    let p = this.plans.get(v.id);
    if (p && p.path === v.path) return p;
    const xing: number[] = [];
    for (let k = 0; k < v.path.length; k++) if (this.tiles.has(v.path[k])) xing.push(k);
    p = { path: v.path, xing, xi: 0 };
    this.plans.set(v.id, p);
    return p;
  }

  /**
   * Work out again from nothing which crossings this train keeps closed, and change only the difference.
   * Those under the train, and those on its path at most `lead` tiles ahead that it has reserved.
   * Called when its path is decided, when its reservation is extended, after a split or a couple, when it leaves a crossing, and after loading
   */
  resync(v: Vehicle): void {
    if (v.mode !== 'rail') return;
    const want = new Set<number>();
    for (const n of v.trail) if (this.tiles.has(n)) want.add(n);
    const p = this.planOf(v);
    const lead = this.lead(v);
    let k = 0;
    while (k < p.xing.length && p.xing[k] <= v.pi) k++;
    for (; k < p.xing.length; k++) {
      const at = p.xing[k];
      if (at - v.pi > lead || at > v.resTo) break;
      if (this.tiles.has(v.path[at])) want.add(v.path[at]);
    }
    p.xi = k;
    const had = this.byTrain.get(v.id);
    if (had) for (const i of had) if (!want.has(i)) this.open(v.id, i);
    for (const i of want) this.close(v, i);
  }

  /** The head moved on one tile (stepRail, after pi++): close the crossings that came within reach. One comparison when none did */
  advance(v: Vehicle): void {
    const p = this.plans.get(v.id);
    if (!p || p.path !== v.path) return this.resync(v);
    const lead = this.lead(v);
    while (p.xi < p.xing.length && p.xing[p.xi] - v.pi <= lead && p.xing[p.xi] <= v.resTo) {
      const n = v.path[p.xing[p.xi++]];
      if (this.tiles.has(n)) this.close(v, n);
    }
  }

  /** The tail left a crossing tile */
  leave(v: Vehicle): void {
    this.resync(v);
  }

  /** The train is gone: open everything it kept closed */
  release(vid: number): void {
    const had = this.byTrain.get(vid);
    if (had) for (const i of [...had]) this.open(vid, i);
    this.plans.delete(vid);
  }

  /** After loading: close the gates again from where every train is */
  resyncAll(): void {
    this.closedBy.clear();
    this.byTrain.clear();
    this.plans.clear();
    for (const v of this.t.vehicles) this.resync(v);
  }

  private close(v: Vehicle, i: number): void {
    let c = this.closedBy.get(i);
    if (!c) this.closedBy.set(i, (c = new Map()));
    if (c.has(v.id)) return;
    c.set(v.id, this.t.routes.get(v.routeId)?.owner ?? 0);
    let s = this.byTrain.get(v.id);
    if (!s) this.byTrain.set(v.id, (s = new Set()));
    s.add(i);
  }

  private open(vid: number, i: number): void {
    const c = this.closedBy.get(i);
    if (c) {
      c.delete(vid);
      if (!c.size) this.closedBy.delete(i);
    }
    const s = this.byTrain.get(vid);
    if (s) {
      s.delete(i);
      if (!s.size) this.byTrain.delete(vid);
    }
  }

  /** The crossing is gone: forget who kept it closed */
  private drop(i: number): void {
    const c = this.closedBy.get(i);
    if (!c) return;
    for (const vid of c.keys()) {
      const s = this.byTrain.get(vid);
      s?.delete(i);
      if (s && !s.size) this.byTrain.delete(vid);
    }
    this.closedBy.delete(i);
  }
}
