import { modelOf } from '../../data/models';
import { CENTER_MAX_TRACKS, CenterShape, centerBlocked, centerTiles, layCenterTrack, sidingTiles, validCenterShape } from '../../world/vehicleCenter';
import { subDepth } from '../../world/subway';
import type { Depot, Vehicle } from './types';
import type { Transit } from './transit';

/** Vehicle centers: depots made of parallel sidings that hold one train per track (see world/vehicleCenter) */
export class CenterOps {
  /** Node -> center id, for every tile a center covers. Rebuilt when the depots change */
  private index: { of: Map<number, Depot>; nodes: Map<number, number> } | null = null;

  constructor(private readonly t: Transit) {}

  /** Forget the tile index (call after adding, removing or resizing a center) */
  changed(): void {
    this.index = null;
  }

  /** The center covering a rail node */
  at(node: number): Depot | undefined {
    if (this.index?.of !== this.t.depots) {
      const nodes = new Map<number, number>();
      const m = this.t.map;
      for (const d of this.t.depots.values()) {
        if (!d.center) continue;
        for (const [x, y] of centerTiles(d.x, d.y, d.center)) if (m.inBounds(x, y)) nodes.set(m.node(m.idx(x, y), !!d.under), d.id);
      }
      this.index = { of: this.t.depots, nodes };
    }
    const id = this.index.nodes.get(node);
    return id === undefined ? undefined : this.t.depots.get(id);
  }

  private occupied(under: boolean): (idx: number) => boolean {
    const m = this.t.map;
    return (i) => !!this.t.stopAtTile(i % m.size, Math.floor(i / m.size), undefined, under) || !!this.t.depotAtTile(i % m.size, Math.floor(i / m.size), under);
  }

  /** Why a center of this shape cannot be built with its entrance at (x,y) (undefined: it can) */
  blocked(x: number, y: number, shape: CenterShape, under: boolean): string | undefined {
    return centerBlocked(this.t.map, x, y, centerTiles(x, y, shape), under, this.occupied(under));
  }

  /** Build a center and its tracks. The caller charges the price. depth is the subway depth (left out: on the surface) */
  add(x: number, y: number, shape: CenterShape, depth?: number): { depot?: Depot; reason?: string } {
    if (!validCenterShape(shape)) return { reason: '車両センターの設定が正しくありません' };
    const under = depth !== undefined;
    const why = this.blocked(x, y, shape, under);
    if (why) return { reason: why };
    const m = this.t.map;
    const center: CenterShape = { rot: shape.rot, tracks: shape.tracks, cars: shape.cars, ...(shape.left ? { left: true as const } : {}) };
    for (let k = 0; k < center.tracks; k++) layCenterTrack(m, x, y, center, k, depth, this.t.actor);
    const id = this.t.nextId++;
    const depot: Depot = { id, kind: 'rail', idx: m.idx(x, y), under: under || undefined, x, y, name: this.t.depotName('center'), owner: this.t.actor || undefined, center };
    this.t.depots.set(id, depot);
    this.t.depotAt.set(this.t.nodeOf(depot), id);
    this.changed();
    this.t.touchNetworkTiles(centerTiles(x, y, center));
    this.t.version++;
    return { depot };
  }

  /** The tiles track k alone uses (not shared with the tracks before it) */
  private ownTiles(d: Depot, shape: CenterShape, k: number): [number, number][] {
    return sidingTiles(d.x, d.y, shape, k);
  }

  /** One more track beside the last one. The caller charges the price */
  addTrack(id: number): { reason?: string } {
    const d = this.t.depots.get(id);
    if (!d?.center) return { reason: '車両センターがありません' };
    const k = d.center.tracks;
    if (k >= CENTER_MAX_TRACKS) return { reason: '番線は20本までです' };
    const shape = { ...d.center, tracks: k + 1 };
    const tiles = this.ownTiles(d, shape, k);
    const under = !!d.under;
    const why = centerBlocked(this.t.map, d.x, d.y, tiles, under, this.occupied(under));
    if (why) return { reason: why };
    const m = this.t.map;
    const depth = under ? subDepth(m.subway.get(d.idx)) : undefined;
    layCenterTrack(m, d.x, d.y, shape, k, depth, d.owner ?? 0);
    d.center = shape;
    this.changed();
    this.t.touchNetworkTiles(tiles);
    this.t.version++;
    return {};
  }

  /** Take up the last track (only when there is a free track to spare) */
  removeTrack(id: number): { reason?: string } {
    const d = this.t.depots.get(id);
    if (!d?.center) return { reason: '車両センターがありません' };
    const k = d.center.tracks - 1;
    if (k < 1) return { reason: '番線は1本より少なくできません' };
    if ((d.stock?.length ?? 0) > k) return { reason: '空いている番線がありません。先に電車を路線に出してください' };
    // A train parked on the last track moves to a free one
    for (const sv of d.stock ?? []) if (sv.slot === k) sv.slot = this.freeSlot(d);
    const tiles = this.ownTiles(d, d.center, k);
    if (tiles.some(([x, y]) => this.t.reserved.has(this.t.map.node(this.t.map.idx(x, y), !!d.under)))) return { reason: 'その番線に電車がいます' };
    d.center = { ...d.center, tracks: k };
    this.changed();
    this.t.removeTrackTiles(tiles, !!d.under);
    return {};
  }

  /** The lowest track with no train on it */
  freeSlot(d: Depot): number {
    const used = new Set((d.stock ?? []).map((s) => s.slot));
    let k = 0;
    while (used.has(k)) k++;
    return k;
  }

  /** Whether another train of this many cars can be parked */
  fits(d: Depot, cars: number): boolean {
    return !!d.center && (d.stock?.length ?? 0) < d.center.tracks && cars <= d.center.cars;
  }

  /** The nearest of the owner's centers that has a free track for the train and that it can drive to */
  homeFor(v: Vehicle): Depot | undefined {
    const owner = this.t.routes.get(v.routeId)?.owner;
    const m = this.t.map;
    const from = v.trail[0] ?? v.path[0];
    return [...this.t.depots.values()]
      .filter((d) => d.center && d.owner === owner && this.fits(d, v.cars))
      .sort((a, b) => Math.hypot(a.x - m.xOf(from), a.y - m.yOf(from)) - Math.hypot(b.x - m.xOf(from), b.y - m.yOf(from)))
      .find((d) => this.t.planner.route(from, this.t.nodeOf(d), true));
  }

  /**
   * A train that was told to go back reaches its next station: it leaves the line and is parked.
   * Returns whether it was parked (if the center filled up or is gone in the meantime, the order is dropped and the train runs on).
   */
  park(v: Vehicle): boolean {
    const d = v.home === undefined ? undefined : this.t.depots.get(v.home);
    if (!d || !this.fits(d, v.cars) || !modelOf(v.modelId)) {
      v.home = undefined;
      return false;
    }
    (d.stock ??= []).push({ id: this.t.nextId++, modelId: v.modelId, cars: v.cars, slot: this.freeSlot(d) });
    return true;
  }
}
