import { modelOf } from '../../data/models';
import {
  CENTER_MAX_TRACKS,
  type CenterEdge,
  type CenterShape,
  type CenterSitePlan,
  centerCost,
  centerTiles,
  layCenterTrack,
  planCenterSite,
  sidingTiles,
  subCenterBlocked,
  trackCost,
  trackEdges,
  validCenterShape,
} from '../../world/vehicleCenter';
import { removeBuilding } from '../../world/roads';
import { subDepth } from '../../world/subway';
import { setLevel } from '../../world/terraform';
import type { Depot, Vehicle } from './types';
import type { Transit } from './transit';

/** A center (or one more track) checked and priced, not built yet: build = the price of the track, plus the clearing in plan (surface only) */
export interface CenterBuildPlan {
  reason?: string;
  plan: CenterSitePlan;
  cost: { build: number; demolish: number; terraform: number; total: number };
}

const NO_CLEARING: CenterSitePlan = { level: 0, buildings: [], buildingTiles: [], steps: 0, levelTiles: [], cost: { demolish: 0, terraform: 0 } };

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

  /** Check and price tiles (with the track `edges` on them) for a center with its entrance at (x,y) */
  private planSite(x: number, y: number, tiles: [number, number][], edges: CenterEdge[], under: boolean, build: number): CenterBuildPlan {
    const occupied = this.occupied(under);
    const plan = under ? { ...NO_CLEARING, reason: subCenterBlocked(this.t.map, x, y, tiles, occupied) } : planCenterSite(this.t.map, x, y, tiles, edges, occupied);
    const { demolish, terraform } = plan.cost;
    return { reason: plan.reason, plan, cost: { build, demolish, terraform, total: build + demolish + terraform } };
  }

  /** Check and price a center of this shape with its entrance at (x,y), without changing anything */
  planAdd(x: number, y: number, shape: CenterShape, under: boolean): CenterBuildPlan {
    if (!validCenterShape(shape)) return { reason: '車両センターの設定が正しくありません', plan: NO_CLEARING, cost: { build: 0, demolish: 0, terraform: 0, total: 0 } };
    const edges: CenterEdge[] = [];
    for (let k = 0; k < shape.tracks; k++) edges.push(...trackEdges(x, y, shape, k));
    return this.planSite(x, y, centerTiles(x, y, shape), edges, under, centerCost(shape, under));
  }

  /** Why a center of this shape cannot be built with its entrance at (x,y) (undefined: it can) */
  blocked(x: number, y: number, shape: CenterShape, under: boolean): string | undefined {
    return this.planAdd(x, y, shape, under).reason;
  }

  /** Remove the buildings and level the ground as planned (in the same tick as the plan, so the map has not changed since). Returns the tiles it changed */
  private clear(plan: CenterSitePlan): [number, number][] {
    const m = this.t.map;
    for (const [x, y] of plan.buildings) {
      const r = removeBuilding(m, x, y);
      // A building of no town loses no people, so there is nothing to tell the towns
      if (r?.townId) this.t.bus.emit('buildingDemolished', { ...r, cause: 'center' });
    }
    for (const [x, y] of plan.levelTiles) setLevel(m, x, y, plan.level);
    return plan.buildingTiles;
  }

  /** Build a center that planAdd passed (clearing its site first). The caller charges the price. depth is the subway depth (left out: on the surface) */
  commit(x: number, y: number, shape: CenterShape, plan: CenterSitePlan, depth?: number): Depot {
    const under = depth !== undefined;
    const m = this.t.map;
    const freed = under ? [] : this.clear(plan);
    const center: CenterShape = { rot: shape.rot, tracks: shape.tracks, cars: shape.cars, ...(shape.left ? { left: true as const } : {}) };
    for (let k = 0; k < center.tracks; k++) layCenterTrack(m, x, y, center, k, depth, this.t.actor);
    const id = this.t.nextId++;
    const depot: Depot = { id, kind: 'rail', idx: m.idx(x, y), under: under || undefined, x, y, name: this.t.depotName('center'), owner: this.t.actor || undefined, center };
    this.t.depots.set(id, depot);
    this.t.depotAt.set(this.t.nodeOf(depot), id);
    this.changed();
    this.t.touchNetworkTiles([...centerTiles(x, y, center), ...freed]);
    this.t.version++;
    return depot;
  }

  /** Build a center and its tracks (planAdd, then commit). The caller charges the price. depth is the subway depth (left out: on the surface) */
  add(x: number, y: number, shape: CenterShape, depth?: number): { depot?: Depot; reason?: string } {
    const p = this.planAdd(x, y, shape, depth !== undefined);
    if (p.reason) return { reason: p.reason };
    return { depot: this.commit(x, y, shape, p.plan, depth) };
  }

  /** The tiles track k alone uses (not shared with the tracks before it) */
  private ownTiles(d: Depot, shape: CenterShape, k: number): [number, number][] {
    return sidingTiles(d.x, d.y, shape, k);
  }

  /**
   * Check and price one more track beside the last one, without changing anything. Only the new siding's tiles are planned:
   * the piece of ladder that leads to it starts on the last track, which is already laid
   */
  planTrack(id: number): CenterBuildPlan & { depot?: Depot } {
    const none = (reason: string): CenterBuildPlan => ({ reason, plan: NO_CLEARING, cost: { build: 0, demolish: 0, terraform: 0, total: 0 } });
    const d = this.t.depots.get(id);
    if (!d?.center) return none('車両センターがありません');
    const k = d.center.tracks;
    if (k >= CENTER_MAX_TRACKS) return none('番線は20本までです');
    const shape = { ...d.center, tracks: k + 1 };
    const under = !!d.under;
    return { ...this.planSite(d.x, d.y, this.ownTiles(d, shape, k), trackEdges(d.x, d.y, shape, k), under, trackCost(d.center.cars, under)), depot: d };
  }

  /** Add the track that planTrack passed (clearing its tiles first). The caller charges the price */
  commitTrack(d: Depot, plan: CenterSitePlan): void {
    const k = d.center!.tracks;
    const shape = { ...d.center!, tracks: k + 1 };
    const under = !!d.under;
    const m = this.t.map;
    const freed = under ? [] : this.clear(plan);
    const depth = under ? subDepth(m.subway.get(d.idx)) : undefined;
    layCenterTrack(m, d.x, d.y, shape, k, depth, d.owner ?? 0);
    d.center = shape;
    this.changed();
    this.t.touchNetworkTiles([...this.ownTiles(d, shape, k), ...freed]);
    this.t.version++;
  }

  /** One more track beside the last one (planTrack, then commitTrack). The caller charges the price */
  addTrack(id: number): { reason?: string } {
    const p = this.planTrack(id);
    if (p.reason || !p.depot) return { reason: p.reason };
    this.commitTrack(p.depot, p.plan);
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
