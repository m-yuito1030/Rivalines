import { legacyCarsOf, modelOf } from '../../data/models';
import { KIND_INDEX, Stop, TransitSave } from './types';
import type { Transit } from './transit';

/** Save/load (turn Transit's state into a form for saving) */
export class TransitStore {
  constructor(private readonly t: Transit) {}

  save(): TransitSave {
    return {
      layers: 1,
      nextId: this.t.nextId,
      delivered: this.t.delivered,
      transfers: this.t.transfers,
      stops: [...this.t.stops.values()].map((s) => ({ ...s, wait: [...s.wait] })),
      routes: [...this.t.routes.values()],
      signals: [...this.t.signals],
      grants: [...this.t.grants].map(([o, l]) => [o, [...l]] as [number, number[]]),
      depots: [...this.t.depots.values()],
      vehicles: this.t.vehicles.map((v) => ({ ...v, path: Array.from(v.path), cargo: [...v.cargo], ...(v.wr ? { wr: [...v.wr] } : {}) })),
      delays: this.t.delays.save(),
    };
  }

  /**
   * Older saves kept one position per tile for both the surface rail and the subway (they could not share a tile, except where
   * a subway crossed under a rail). Turn the positions of what was underground into subway nodes.
   */
  private splitLayers(d: TransitSave): TransitSave {
    const m = this.t.map;
    const hasSubway = (i: number) => (m.subway.get(i) & 0x80) !== 0;
    const onlySubway = (i: number) => hasSubway(i) && !m.rail.get(i);
    const under = <T extends { idx: number; kind: string }>(s: T): T => (s.kind === 'rail' && onlySubway(s.idx) ? { ...s, under: true } : s);
    /** The tiles of a train, head to tail: where both are on a tile, it was on the one its neighbours are on */
    const nodes = (tiles: number[]): number[] =>
      tiles.map((i, k) => {
        if (!hasSubway(i)) return i;
        if (!m.rail.get(i)) return m.node(i, true);
        for (let step = 1; step < tiles.length; step++) {
          for (const j of [tiles[k - step], tiles[k + step]]) {
            if (j === undefined || (hasSubway(j) && m.rail.get(j))) continue;
            return m.node(i, onlySubway(j));
          }
        }
        return i;
      });
    return {
      ...d,
      stops: d.stops.map(under),
      depots: d.depots?.map(under),
      signals: d.signals?.map(([i, mask]) => [m.node(i, onlySubway(i)), mask]),
      vehicles: d.vehicles.map((v) => (v.mode === 'rail' ? { ...v, path: nodes(Array.from(v.path)), trail: nodes(v.trail) } : v)),
    };
  }

  restore(saved: TransitSave): void {
    const d = saved.layers ? saved : this.splitLayers(saved);
    this.t.nextId = d.nextId;
    this.t.delivered = d.delivered;
    this.t.transfers = d.transfers ?? 0;
    this.t.stops = new Map(d.stops.map((s) => [s.id, { ...s, wait: new Map(s.wait) }]));
    this.t.stopAt = new Map(d.stops.flatMap((s) => this.t.stopTiles(s as unknown as Stop).map((i) => [i * 3 + KIND_INDEX[s.kind], s.id] as [number, number])));
    this.t.routes = new Map(d.routes.map((r) => [r.id, r]));
    this.t.signals = new Map(d.signals ?? []);
    this.t.grants = new Map((d.grants ?? []).map(([o, l]) => [o, new Set(l)]));
    this.t.depots = new Map((d.depots ?? []).map((x) => [x.id, x]));
    this.t.depotAt = new Map((d.depots ?? []).map((x) => [this.t.nodeOf(x), x.id]));
    this.t.vehicles = d.vehicles.map((v) => ({
      ...v,
      path: Float64Array.from(v.path),
      cargo: new Map(v.cargo),
      cars: v.cars ?? legacyCarsOf(v.modelId) ?? modelOf(v.modelId).defaultCars,
      hold: v.hold ?? false,
      resTo: v.resTo ?? v.path.length - 1,
    }));
    this.t.delays.restore(d.delays);
    this.t.reserved.clear();
    this.t.lane.clear();
    for (const v of this.t.vehicles) {
      if (v.mode === 'road') this.t.lane.set(this.t.laneKey(v), v.id);
      if (v.mode !== 'rail') continue;
      for (const t of v.trail) this.t.reserved.set(t, v.id);
      if (v.state === 'move') for (let i = v.pi + 1; i <= Math.min(v.resTo, v.path.length - 1); i++) this.t.reserved.set(v.path[i], v.id);
    }
    this.t.crossings.rebuild();
    this.t.crossings.resyncAll();
    this.t.air.afterRestore();
    // Count each catchment's homes and offices now, so the first route tables already lean toward offices in the morning (stats are not saved)
    for (const s of this.t.stops.values()) if (!s.waypoint) this.t.flow.refreshCatchment(s);
    this.t.version++;
  }
}
