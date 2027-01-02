import { stationParts, stationRect } from '../../world/stations';
import { modelOf } from '../../data/models';
import { MAX_CARS, Vehicle, dirBetween, trainLen } from './types';
import type { Transit } from './transit';

/** Train formation operations (split, couple, depart while held) */
export class TrainOps {
  constructor(private readonly t: Transit) {}

  // ---------------------------------------------------------------- Splitting and coupling
  capPerCar(v: Vehicle): number {
    return modelOf(v.modelId).cap; // for rail, the capacity per car
  }

  /** An unreserved adjacent node that the track allows moving to from `from` (not part of the trail) */
  freeNeighbor(from: number, avoid: Set<number>): number {
    for (let d = 0; d < 8; d++) {
      const n = this.t.map.railNext(from, d);
      if (n >= 0 && !avoid.has(n) && !this.t.reserved.has(n)) return n;
    }
    return -1;
  }

  /**
   * Split off the rear k cars of a stopped train. The detached train becomes a held train of the same route (depart it with departHeld).
   * Returns null if there is not enough track behind.
   */
  splitTrain(vid: number, k: number, tick: number): Vehicle | null {
    const v = this.t.vehicles.find((x) => x.id === vid);
    if (!v || v.mode !== 'rail' || v.state !== 'load' || !Number.isInteger(k) || k < 1 || k >= v.cars) return null;
    const front = v.cars - k;
    const lenA = trainLen(front);
    const lenB = trainLen(k);
    const trailA = v.trail.slice(0, lenA);
    const trailB = v.trail.slice(trailA.length);
    const used = new Set<number>(v.trail);
    // If there is not enough track behind, extend further back (unreserved track only)
    while (trailB.length < lenB) {
      const last = trailB.length ? trailB[trailB.length - 1] : trailA[trailA.length - 1];
      const n = this.freeNeighbor(last, used);
      if (n < 0) break;
      trailB.push(n);
      used.add(n);
    }
    if (!trailB.length) return null;
    const per = this.capPerCar(v);
    const cargoB = new Map<number, number>();
    let loadB = 0;
    for (const [d, n] of v.cargo) {
      const nb = Math.floor((n * k) / v.cars);
      if (nb <= 0) continue;
      cargoB.set(d, nb);
      v.cargo.set(d, n - nb);
      if (n - nb <= 0) v.cargo.delete(d);
      loadB += nb;
    }
    // Freight: each lot is split by the share of cars (the remainder stays in front). The rear train gets arrays of its own
    let freightB: Vehicle['freight'];
    if (v.freight) {
      freightB = [];
      const keep: NonNullable<Vehicle['freight']> = [];
      for (const [kind, n, from] of v.freight) {
        const nb = Math.floor((n * k) / v.cars);
        if (nb > 0) freightB.push([kind, nb, from]);
        if (n - nb > 0) keep.push([kind, n - nb, from]);
        loadB += nb;
      }
      v.freight = keep;
    }
    v.load -= loadB;
    const b: Vehicle = {
      ...v,
      id: this.t.nextId++,
      path: Float64Array.of(trailB[0]),
      pi: 0,
      t: 0,
      state: 'load',
      arrived: tick,
      until: tick,
      retryAt: 0,
      load: loadB,
      cargo: cargoB,
      ...(freightB ? { freight: freightB } : {}),
      cap: per * k,
      trail: trailB,
      len: lenB,
      stuck: 0,
      cars: k,
      hold: true,
      resTo: 0,
    };
    v.cars = front;
    v.cap = per * front;
    v.len = lenA;
    v.trail = trailA;
    for (const t of trailB) this.t.reserved.set(t, b.id);
    this.t.vehicles.push(b);
    this.t.version++;
    return b;
  }

  /** Make a held train depart */
  departHeld(vid: number, tick: number): boolean {
    const v = this.t.vehicles.find((x) => x.id === vid);
    if (!v || !v.hold) return false;
    v.hold = false;
    v.until = tick;
    this.t.version++;
    return true;
  }

  /** If the ends of two stopped trains are connected by track, returns the arrangement for coupling (null if not) */
  coupleOrder(a: Vehicle, b: Vehicle): number[] | null {
    if (a === b || a.mode !== 'rail' || b.mode !== 'rail' || a.state !== 'load' || b.state !== 'load') return null;
    if (a.cars + b.cars > MAX_CARS || !a.trail.length || !b.trail.length) return null;
    if (!!modelOf(a.modelId).freight !== !!modelOf(b.modelId).freight) return null; // a freight train and a passenger train do not couple
    const m = this.t.map;
    const s = m.size;
    const adj = (p: number, q: number) => {
      const d = dirBetween(p, q, s);
      return d >= 0 && m.railNext(p, d) === q;
    };
    const aEnds: [number, boolean][] = [
      [a.trail[a.trail.length - 1], false],
      [a.trail[0], true],
    ]; // [tile, whether it is the head side]
    const bEnds: [number, boolean][] = [
      [b.trail[0], true],
      [b.trail[b.trail.length - 1], false],
    ];
    for (const [ea, aHead] of aEnds) {
      for (const [eb, bHead] of bEnds) {
        if (!adj(ea, eb)) continue;
        const aSeq = aHead ? [...a.trail].reverse() : a.trail; // so that ea comes last
        const bSeq = bHead ? b.trail : [...b.trail].reverse(); // so that eb comes first
        return [...aSeq, ...bSeq];
      }
    }
    return null;
  }

  canCouple(aId: number, bId: number): boolean {
    const a = this.t.vehicles.find((x) => x.id === aId);
    const b = this.t.vehicles.find((x) => x.id === bId);
    return !!a && !!b && this.coupleOrder(a, b) !== null;
  }

  /** Couple two trains and merge into a (b disappears). False if they cannot be coupled */
  coupleTrains(aId: number, bId: number): boolean {
    const a = this.t.vehicles.find((x) => x.id === aId);
    const b = this.t.vehicles.find((x) => x.id === bId);
    if (!a || !b) return false;
    const order = this.coupleOrder(a, b);
    if (!order) return false;
    this.t.releaseAll(b.id);
    this.t.vehicles = this.t.vehicles.filter((x) => x.id !== b.id);
    a.trail = order;
    a.cars += b.cars;
    a.cap += b.cap;
    a.len = trainLen(a.cars);
    for (const [d, n] of b.cargo) a.cargo.set(d, (a.cargo.get(d) ?? 0) + n);
    // Freight: lots of the same cargo loaded at the same stop become one
    for (const [kind, n, from] of b.freight ?? []) {
      const lots = (a.freight ??= []);
      const same = lots.find((l) => l[0] === kind && l[2] === from);
      if (same) same[1] += n;
      else lots.push([kind, n, from]);
    }
    a.load += b.load;
    a.hold = a.hold && b.hold;
    for (const t of order) this.t.reserved.set(t, a.id);
    this.t.version++;
    return true;
  }

  /** Rail trains stopped near a station (within Chebyshev distance r; 9 tiles fits a 15-car train) */
  trainsNear(stopId: number, r = 9): Vehicle[] {
    const s = this.t.stops.get(stopId);
    if (!s) return [];
    const rects = s.station ? stationParts(s).map(stationRect) : [{ x0: s.x, y0: s.y, x1: s.x, y1: s.y }];
    return this.t.vehicles.filter(
      (v) =>
        v.mode === 'rail' &&
        v.state === 'load' &&
        v.trail.some((t) => {
          if (this.t.map.isUnderNode(t) !== !!s.under) return false;
          const tx = this.t.map.xOf(t);
          const ty = this.t.map.yOf(t);
          return rects.some((q) => tx >= q.x0 - r && tx <= q.x1 + r && ty >= q.y0 - r && ty <= q.y1 + r);
        }),
    );
  }
}
