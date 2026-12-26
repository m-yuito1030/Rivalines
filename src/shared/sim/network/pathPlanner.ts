import { CONN, OUT, opposite8, sharpTurn } from '../../world/directions';
import { findPath, railReaches } from './pathfinding';
import { NET_LOG_MAX, Order, PATH_MARGIN, PathEntry, Stop, Vehicle, dirBetween } from './types';
import type { Transit } from './transit';

/** Path search, caching, and network-change notification (only paths touching the changed area are searched again) */
export class PathPlanner {
  constructor(private readonly t: Transit) {}

  /** Report individual changed tiles (after track, road, or signal edits). A running train that crosses such a tile searches its path again when it enters the next tile */
  touchNetworkTiles(tiles: [number, number][]): void {
    if (!tiles.length) return;
    const rects = tiles.length > 1500 ? [this.boundsOf(tiles)] : tiles.map(([x, y]) => ({ x0: x, y0: y, x1: x, y1: y }));
    this.applyChange(rects);
  }

  boundsOf(tiles: [number, number][]) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of tiles) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
    return { x0, y0, x1, y1 };
  }

  /** Record a change (generation and history) and mark running trains that cross it to "search the path again" */
  applyChange(rects: { x0: number; y0: number; x1: number; y1: number }[]): void {
    this.t.netGen++;
    for (const r of rects) this.t.netLog.push({ gen: this.t.netGen, x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 });
    if (this.t.netLog.length > NET_LOG_MAX) {
      const drop = Math.floor(NET_LOG_MAX / 2);
      this.t.netLogFloor = this.t.netLog[drop - 1].gen;
      this.t.netLog.splice(0, drop);
    }
    if (rects.some((r) => r.x0 < 0)) return; // a change to the whole network (area unknown) does not mark trains (only the cache)
    const s = this.t.map.size;
    const points = new Set<number>();
    const wide: typeof rects = [];
    for (const r of rects) {
      if (r.x0 === r.x1 && r.y0 === r.y1) points.add(r.y0 * s + r.x0);
      else wide.push(r);
    }
    for (const v of this.t.vehicles) {
      if (v.mode === 'air' || v.state !== 'move') continue;
      for (let i = v.pi; i < v.path.length; i++) {
        const idx = v.path[i];
        let hit = points.has(this.t.map.tileOf(idx));
        if (!hit && wide.length) {
          const x = this.t.map.xOf(idx);
          const y = this.t.map.yOf(idx);
          hit = wide.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
        }
        if (hit) {
          v.replan = true;
          break;
        }
      }
    }
  }

  /**
   * Report that the network changed (call after building, demolishing, signals, or station edits). Pass the rectangles of the changed area
   * (if omitted, it is treated as affecting everything). So even a small change, like laying a shortcut or changing a signal, makes the relevant paths be searched again at their next departure.
   */
  touchNetwork(x0 = -1, y0 = -1, x1 = x0, y1 = y0): void {
    this.applyChange([{ x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) }]);
  }

  /** Whether a change since this entry (generation ce.gen) touches the entry's search area */
  pathAffected(ce: PathEntry): boolean {
    if (ce.gen >= this.t.netGen) return false;
    if (ce.gen < this.t.netLogFloor) return true; // old history was discarded, so search again to be safe
    for (let i = this.t.netLog.length - 1; i >= 0; i--) {
      const c = this.t.netLog[i];
      if (c.gen <= ce.gen) break;
      if (c.x0 < 0) return true;
      if (c.x1 >= ce.bx0 - PATH_MARGIN && c.x0 <= ce.bx1 + PATH_MARGIN && c.y1 >= ce.by0 - PATH_MARGIN && c.y0 <= ce.by1 + PATH_MARGIN) return true;
    }
    return false;
  }

  /** Path search (the result is cached; on use, each edge is checked to still be passable, and the search is redone if not) */
  route(from: number, to: number, rail: boolean, heading = -1): Float64Array | null {
    const m = this.t.map;
    const s = m.size;
    const key = heading < 0 ? `${from}:${to}` : `${from}:${to}:${heading}`;
    const ce = this.t.pathCache.get(key);
    if (ce && !this.pathAffected(ce)) {
      if (ce.p === null) {
        ce.gen = this.t.netGen; // an unreachable result is reused too, unless a relevant change happened (the same search is not repeated)
        return null;
      }
      const c = ce.p;
      let ok = true;
      let prevDir = heading;
      for (let i = 0; i + 1 < c.length && ok; i++) {
        const d = dirBetween(c[i], c[i + 1], s);
        if (rail && sharpTurn(prevDir, d)) ok = false; // an older path may contain a sharp turn that is no longer allowed
        prevDir = d;
        ok = ok && d >= 0 && (rail ? m.railNext(c[i], d) === c[i + 1] : (m.road.get(c[i]) & OUT(d)) !== 0 && (m.road.get(c[i + 1]) & CONN(opposite8(d))) !== 0);
        if (ok && rail && this.t.signals.size && d < 8) {
          const mk = this.t.signalsSys.signalMask(c[i + 1]);
          if (mk && !(mk & (1 << d))) ok = false; // a path that runs the wrong way through a one-way signal is invalid
        }
      }
      if (ok) {
        ce.gen = this.t.netGen;
        this.t.pathCache.delete(key);
        this.t.pathCache.set(key, ce); // mark as recently used (LRU)
        return c;
      }
    }
    const p = findPath(m, from, to, rail, 300000, rail && this.t.signals.size ? (i) => this.t.signalsSys.signalMask(i) : undefined, heading);
    const fx = m.xOf(from);
    const fy = m.yOf(from);
    const tx = m.xOf(to);
    const ty = m.yOf(to);
    let bx0 = Math.min(fx, tx);
    let by0 = Math.min(fy, ty);
    let bx1 = Math.max(fx, tx);
    let by1 = Math.max(fy, ty);
    if (p) {
      for (let i = 0; i < p.length; i++) {
        const x = m.xOf(p[i]);
        const y = m.yOf(p[i]);
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
    } else {
      // An unreachable record is searched again when something changes around the start and end (the area the search spread over)
      bx0 -= 60;
      by0 -= 60;
      bx1 += 60;
      by1 += 60;
    }
    this.t.pathCache.delete(key);
    this.t.pathCache.set(key, { p, gen: this.t.netGen, bx0, by0, bx1, by1 });
    if (this.t.pathCache.size > this.t.pathCacheMax) {
      let n = Math.max(1, Math.floor(this.t.pathCacheMax / 10));
      for (const k of this.t.pathCache.keys()) {
        if (n-- <= 0) break;
        this.t.pathCache.delete(k);
      }
    }
    return p;
  }

  /**
   * Rail path for a train at `from` that came from the neighbouring node `prev` (-1 = it may leave either way), so that the joint is not
   * a sharp turn either. null if there is none, or if the way on is straight back (the caller decides whether to reverse the train).
   */
  railOnward(prev: number, from: number, to: number): Float64Array | null {
    const p = this.route(from, to, true);
    const s = this.t.map.size;
    const heading = prev < 0 ? -1 : dirBetween(prev, from, s);
    if (!p || p.length < 2 || heading < 0) return p;
    const d = dirBetween(p[0], p[1], s);
    if (!sharpTurn(heading, d)) return p;
    return d === opposite8(heading) ? null : this.route(from, to, true, heading);
  }

  /** Rail path through the nodes in order, without a sharp turn at the joints. If that is impossible, straight from the first to the last, as departing trains do */
  private railVia(nodes: number[]): number[] | null {
    const out = [nodes[0]];
    for (let q = 1; q < nodes.length; q++) {
      const p = this.railOnward(out.length > 1 ? out[out.length - 2] : -1, out[out.length - 1], nodes[q]);
      if (!p) return nodes.length > 2 ? this.railVia([nodes[0], nodes[nodes.length - 1]]) : null;
      for (let i = 1; i < p.length; i++) out.push(p[i]);
    }
    return out;
  }

  /** Rail path from stop a through the waypoint nodes to stop b. When the usual platform tracks have no gentle way between them, the other tracks are tried */
  railLeg(a: Stop, vias: number[], b: Stop): number[] | null {
    const p = this.railVia([this.t.nodeOf(a), ...vias, this.t.nodeOf(b)]);
    if (p || (!a.station && !b.station)) return p;
    for (const i of this.t.docks(a))
      for (const j of this.t.docks(b)) {
        const q = this.railVia([i.a, ...vias, j.a]);
        if (q) return q;
      }
    return null;
  }

  /** Paths of a rail leg by the platform tracks used (at most two at each end): enough to see whether trains have more than one track to run on */
  railLegChoices(a: Stop, vias: number[], b: Stop): number[][] {
    const out: number[][] = [];
    for (const i of this.t.docks(a).slice(0, 2))
      for (const j of this.t.docks(b).slice(0, 2)) {
        const p = this.railVia([i.a, ...vias, j.a]);
        if (p) out.push(p);
      }
    return out;
  }

  /**
   * The places where a rail route with these orders would need a sharp turn, so that no train could run it: two stops in a row joined only
   * through such a turn, or a stop that can be entered and left only by turning at it. Each is a key that names the stops involved.
   * Stops with no track between them yet do not count (a route may be made before the track is laid).
   */
  sharpSpots(orders: Pick<Order, 'stopId' | 'pass' | 'cond'>[]): Set<string> {
    const out = new Set<string>();
    const list = orders.map((o) => ({ s: this.t.stops.get(o.stopId), way: !!o.pass || !!this.t.stops.get(o.stopId)?.waypoint, cond: o.cond }));
    if (!list.some((o) => o.s?.kind === 'rail')) return out;
    const m = this.t.map;
    const budget = { n: 400000 }; // for the whole check, so that a long list cannot stall the server
    const nodes = (s: Stop) => this.t.docks(s).map((k) => k.a);
    const free = (s: Stop) => nodes(s).map((n): [number, number] => [n, -1]);
    const seen = new Set<string>();
    const pair = (a?: Stop, b?: Stop) => {
      if (!a || !b || a === b) return;
      const key = `${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (railReaches(m, free(a), nodes(b), false, budget) === false && railReaches(m, free(a), nodes(b), true, budget)) out.add(key);
    };
    const through = (a: Stop, b: Stop, c: Stop) => {
      if (a === b || b === c || a === c) return;
      const key = `${Math.min(a.id, c.id)}-${b.id}-${Math.max(a.id, c.id)}`;
      if (seen.has(key)) return;
      seen.add(key);
      const all = [false, false]; // whether a and c can be reached from b at all (if not, that is not this stop's fault)
      for (const n of nodes(b)) {
        // The directions in which a train can leave this platform track to get to a, and to c
        const dirs = [0, 1, 2, 3, 4, 5, 6, 7].filter((d) => m.railNext(n, d) >= 0);
        const to = [a, c].map((s) => dirs.filter((d) => railReaches(m, [[m.railNext(n, d), d]], nodes(s), false, budget) !== false));
        if (to[0].length) all[0] = true;
        if (to[1].length) all[1] = true;
        // It runs on, or turns back: either way the two directions must lie along one line, give or take 45 degrees
        if (to[0].some((d) => to[1].some((e) => !sharpTurn(d, e) || !sharpTurn(opposite8(d), e)))) return;
      }
      if (all[0] && all[1]) out.add(key);
    };
    const n = list.length;
    const realFrom = (i: number) => {
      for (let g = 0; g < n; g++) if (!list[(i + g) % n].way) return list[(i + g) % n].s;
      return undefined;
    };
    for (let i = 0; i < n; i++) pair(list[i].s, list[(i + 1) % n].s);
    // Trains skip a waypoint they cannot pass, so the stops they do call at must be joined too
    const real = list.filter((o) => !o.way).map((o) => o.s);
    for (let i = 0; i < real.length; i++) pair(real[i], real[(i + 1) % real.length]);
    for (const o of list) if (o.cond && !o.way && o.cond.to < n) pair(o.s, realFrom(o.cond.to));
    for (let i = 0; i < real.length; i++) {
      const [a, b, c] = [real[(i - 1 + real.length) % real.length], real[i], real[(i + 1) % real.length]];
      if (a && b && c) through(a, b, c);
    }
    return out;
  }

  /** Whether changing a route's orders from `before` to `after` would add a sharp turn. Ones it already has do not block other edits */
  sharpAdded(before: Pick<Order, 'stopId' | 'pass' | 'cond'>[], after: Pick<Order, 'stopId' | 'pass' | 'cond'>[]): boolean {
    const now = this.sharpSpots(after);
    if (!now.size) return false;
    const old = this.sharpSpots(before);
    return [...now].some((k) => !old.has(k));
  }

  /** Whether a train that arrived over path p can go on to the stop, ahead or by turning back */
  private leadsOn(v: Vehicle, p: number[], stop: Stop): boolean {
    const line = [...v.trail.slice(1).reverse(), ...p]; // the train may still reach back past the start of the path
    const head = line.length - 1;
    const tail = Math.max(0, line.length - v.len);
    return this.t.docks(stop, v.len).some(({ a }) => this.railOnward(line[head - 1] ?? -1, line[head], a) || this.railOnward(line[tail + 1] ?? -1, line[tail], a));
  }

  /**
   * Candidate departure paths for rail (shortest first). `after` is the stop that follows dest. They pass through the waypoints in order and end at a platform track of the station (the far end in the direction of travel).
   * Paths that would reverse (go back along the track they came on) are excluded. Empty if none is found.
   */
  railCandidates(v: Vehicle, vias: number[], dest: Stop, after?: Stop): number[][] {
    let cur = v.trail[0];
    let prev = v.trail.length > 1 ? v.trail[1] : -1;
    const base: number[] = [cur];
    for (const w of vias) {
      if (w === cur) continue;
      const seg = this.railOnward(prev, cur, w);
      if (!seg) return [];
      for (let i = 1; i < seg.length; i++) base.push(seg[i]);
      prev = base.length > 1 ? base[base.length - 2] : -1;
      cur = w;
    }
    const out: number[][] = [];
    for (const { a, b } of this.t.docks(dest, v.len)) {
      const toward = (to: number): Float64Array | null => (to === cur ? Float64Array.of(cur) : this.railOnward(prev, cur, to));
      const pa = toward(a);
      const pb = a === b ? pa : toward(b);
      let pick: Float64Array | null;
      if (pa && pb && a !== b) pick = pb.includes(a) ? pb : pa.includes(b) ? pa : pa.length <= pb.length ? pa : pb;
      else pick = pa ?? pb;
      if (pick) out.push([...base.slice(0, -1), ...pick]);
    }
    out.sort((x, y) => x.length - y.length);
    if (!after || out.length < 2) return out;
    // Do not pull into a platform track that has no gentle way on to the stop after that (unless every track is like that)
    const good = out.filter((p) => this.leadsOn(v, p, after));
    return good.length ? good : out;
  }
}
