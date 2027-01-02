import { CONN, OUT } from '../../world/directions';
import { modelOf } from '../../data/models';
import { FARE, fareMulOf, linearFareMul } from './fares';
import { DECEL_TILES, Route, Stop, TrainPoint, Vehicle, dirBetween, nearestDiff, todOf } from './types';
import { flightAt, speedAt } from './flightPath';
import type { Transit } from './transit';
import { Delays } from './delays';

/** One tick of movement for running vehicles (road, rail, air), plus arrival, alighting, and position computation */
export class Motion {
  constructor(private readonly t: Transit) {}

  private staffMul(route: Route): number {
    return this.t.speedMul?.(route.owner) ?? 1;
  }

  stepAir(v: Vehicle, route: Route, tick: number): boolean {
    const f = v.flight;
    if (!f) {
      v.state = 'load';
      return true;
    }
    f.done += v.speed * this.staffMul(route) * speedAt(f, f.done);
    if (f.done >= f.dist) {
      f.done = f.dist;
      this.t.air.onFlightEnd(v, route, tick);
    }
    return true;
  }

  stepRoad(v: Vehicle, route: Route, tick: number): boolean {
    const m = this.t.map;
    const s = m.size;
    v.t += v.speed * this.staffMul(route);
    while (v.t >= 1 && v.pi < v.path.length - 1) {
      const cur0 = v.path[v.pi];
      const nxt0 = v.path[v.pi + 1];
      const d0 = dirBetween(cur0, nxt0, s);
      const nk = nxt0 * 4 + d0;
      if (this.crossingClosed(v, cur0)) {
        // The gates are down ahead: wait before the crossing (never round them, however long it takes)
        v.t = Math.min(v.t, 0.999);
        v.stuck++;
        v.waited = (v.waited ?? 0) + 1;
        Delays.wait(v, 'crossing');
        return true;
      }
      const owner = this.t.lane.get(nk);
      if (owner !== undefined && owner !== v.id && v.stuck < 300) {
        // The vehicle ahead is in the same lane: wait instead of overtaking (congestion)
        v.t = Math.min(v.t, 0.999);
        v.stuck++;
        v.waited = (v.waited ?? 0) + 1;
        Delays.wait(v, 'jam');
        return true;
      }
      v.t -= 1;
      if (this.t.lane.get(cur0 * 4 + v.dir) === v.id) this.t.lane.delete(cur0 * 4 + v.dir);
      v.pi++;
      if (this.t.onTile) this.t.onTile(v, route, v.path[v.pi]);
      v.dir = d0;
      v.stuck = 0;
      this.t.lane.set(nk, v.id);
      const cur = v.path[v.pi];
      if (m.road.get(cur) === 0) {
        v.cap = 0; // the road was removed: delete the vehicle
        return false;
      }
      if (v.pi < v.path.length - 1) {
        const nxt = v.path[v.pi + 1];
        const d = dirBetween(cur, nxt, s);
        if (d < 0 || !(m.road.get(cur) & OUT(d)) || !(m.road.get(nxt) & CONN((d + 2) & 3)) || this.t.dispatch.takeReplan(v, route)) {
          v.path = Float64Array.of(cur);
          v.pi = 0;
          v.t = 0;
          this.t.dispatch.depart(v, route, tick, false);
          return true;
        }
        // Buses do not reserve road tiles: roads have no signals, and a bus reservation on a level crossing blocked trains forever
      }
    }
    if (v.pi >= v.path.length - 1) {
      v.t = 0;
      this.arrive(v, route, tick);
    }
    return true;
  }

  /**
   * Whether a bus about to leave tile `cur` must wait for the gates: it is entering a crossing from outside, and the gates of that crossing
   * (the tiles in a row, when the road crosses several tracks) are down. A bus already on the crossing goes on
   */
  private crossingClosed(v: Vehicle, cur: number): boolean {
    const xs = this.t.crossings;
    if (!xs.tiles.size || xs.tiles.has(cur)) return false;
    for (let k = v.pi + 1; k < v.path.length && xs.tiles.has(v.path[k]); k++) if (xs.isClosed(v.path[k])) return true;
    return false;
  }

  /**
   * Rail acceleration/deceleration: after departure it speeds up gradually from a low speed (about ACCEL_TICKS), and brakes from DECEL_TILES tiles before a stop.
   * Before the end of the path (a station) it slows to at least 25% of full speed.
   */
  railSpeedFactor(v: Vehicle): number {
    const sf = Math.min(1, (v.sf ?? 0.3) + 0.03);
    v.sf = sf;
    const remain = v.path.length - 1 - v.pi - v.t;
    const dec = remain >= DECEL_TILES ? 1 : 0.25 + 0.75 * Math.max(0, remain / DECEL_TILES);
    return Math.max(0.2, Math.min(sf, dec));
  }

  /**
   * Rail: whether the track to the next tile broke, or a track on the path changed. If so, releases the reservations ahead and
   * searches again from where the head is (true)
   */
  private railAheadChanged(v: Vehicle, route: Route, tick: number): boolean {
    if (v.pi >= v.path.length - 1) return false;
    const m = this.t.map;
    const cur = v.path[v.pi];
    const nxt = v.path[v.pi + 1];
    const d = dirBetween(cur, nxt, m.size);
    if (d >= 0 && m.railNext(cur, d) === nxt && !this.t.dispatch.takeReplan(v, route)) return false;
    for (let i = v.pi + 1; i < v.path.length; i++) if (this.t.reserved.get(v.path[i]) === v.id && !v.trail.includes(v.path[i])) this.t.reserved.delete(v.path[i]);
    v.path = Float64Array.of(cur);
    v.pi = 0;
    v.t = 0;
    this.t.dispatch.depart(v, route, tick, false);
    return true;
  }

  stepRail(v: Vehicle, route: Route, tick: number): boolean {
    const m = this.t.map;
    const s = m.size;
    if (v.haltUntil !== undefined) {
      if (v.haltUntil > tick) {
        // Stopped by a crossing accident: keeps its reservations, so trains behind stop at the signals. Not counted in the leg time
        v.t = 0;
        v.waited = (v.waited ?? 0) + 1;
        Delays.wait(v, 'accident');
        // Still look at the track ahead: one removed or changed while it stands makes it search again (it stays stopped)
        this.railAheadChanged(v, route, tick);
        return true;
      }
      v.haltUntil = undefined;
    }
    // A diagonal leg is √2 times longer, so divide the per-tile progress by the distance
    if (v.pi < v.path.length - 1 && v.pi + 1 > v.resTo && !this.t.signalsSys.extendReservation(v)) {
      v.t = 0;
      v.stuck++; // stopped at a red signal
      v.waited = (v.waited ?? 0) + 1;
      Delays.wait(v, 'signal');
      return true;
    }
    const xs = this.t.crossings;
    const hop = v.pi < v.path.length - 1 && dirBetween(v.path[v.pi], v.path[v.pi + 1], s) >= 4 ? Math.SQRT2 : 1;
    v.t += (v.speed * this.staffMul(route) * this.railSpeedFactor(v)) / hop;
    while (v.t >= 1 && v.pi < v.path.length - 1) {
      v.t -= 1;
      v.pi++;
      const cur = v.path[v.pi];
      if (this.t.onTile) this.t.onTile(v, route, cur);
      if (m.railAt(cur) === 0) {
        v.cap = 0; // the track was removed: remove the train
        return false;
      }
      v.trail.unshift(cur);
      let left = false;
      while (v.trail.length > v.len) {
        const r = v.trail.pop()!;
        if (this.t.reserved.get(r) === v.id) this.t.reserved.delete(r);
        if (xs.tiles.has(r)) left = true;
      }
      if (left)
        xs.leave(v); // the tail left a crossing: its gates go up (unless the train still needs them)
      else if (xs.tiles.size) xs.advance(v);
      // The head came onto a crossing: buses still on it are hit, and the train stops there (after the checks of the track ahead below,
      // so a track removed while it stands still makes it search again rather than vanish)
      if (xs.tiles.has(cur)) xs.collide(v, cur, tick);
      const halted = v.haltUntil !== undefined;
      if (halted) v.t = 0;
      if (this.railAheadChanged(v, route, tick)) return true;
      if (halted) return true;
    }
    if (v.pi >= v.path.length - 1) {
      v.t = 0;
      this.arrive(v, route, tick);
    }
    return true;
  }

  /** Arrival: passengers at their destination get off (counted as carried), and those transferring to another route are dropped at the stop */
  alight(v: Vehicle, stop: Stop, route: Route, tick: number): void {
    // A freight vehicle delivers cargo the stop takes (fares are paid there); it carries no passengers
    if (route.freight) {
      this.t.cargoUnload?.(v, route, stop);
      return;
    }
    // The distance fare from the previous stop to here, for everyone aboard
    const prev = v.lastStop !== undefined ? this.t.stops.get(v.lastStop) : undefined;
    if (prev && v.load > 0) {
      const dist = Math.abs(prev.x - stop.x) + Math.abs(prev.y - stop.y);
      const far = modelOf(v.modelId).linear ? linearFareMul(dist) : 1;
      this.t.onFare?.(v.mode, v.load * FARE[v.mode].perTile * fareMulOf(route) * dist * far, v.routeId, v.id);
    }
    const tbl = this.t.router.table(stop.id, this.t.version);
    for (const [d, n] of v.cargo) {
      if (d === stop.id) {
        this.t.delivered += n;
        stop.traffic = (stop.traffic ?? 0) + n;
        this.t.onVisit?.(stop, n, tick);
        route.carried = (route.carried ?? 0) + n;
        this.t.flow.credit(stop, n, route.owner);
        v.cargo.delete(d);
        v.load -= n;
        v.off = (v.off ?? 0) + n;
      } else if (tbl.next.get(d) !== route.id) {
        v.cargo.delete(d);
        v.load -= n;
        v.off = (v.off ?? 0) + n;
        if (tbl.next.has(d)) {
          this.t.flow.addWaiting(stop, d, n);
          this.t.transfers += n;
          stop.traffic = (stop.traffic ?? 0) + n;
        }
      }
    }
  }

  arrive(v: Vehicle, route: Route, tick: number): void {
    if (v.back !== undefined) return this.t.service.park(v, route, tick);
    v.stuck = 0;
    const order = route.orders[v.order];
    const stop = this.t.stops.get(order.stopId);
    // The waits since the last stop go to the delay records of this stop (the only place v.wr goes back to 0)
    const main = stop ? this.t.delays.arrive(v, route.id, v.order, stop.id) : null;
    // Measure the leg (only when arriving at the next stopping stop without a conditional jump)
    if (v.from !== undefined && v.departedAt !== undefined && v.from < route.orders.length && this.t.realAfter(route, v.from) === v.order) {
      // A train held at a red signal, or for a free track, is not travelling: counted in, one long wait would make the timetable ask for more trains.
      // On the way into the first stop of a timetable, any vehicle may queue behind one that waits for its departure there
      const queued = v.mode === 'rail' || (route.svc && v.order === this.t.service.firstOrder(route)) ? (v.waited ?? 0) : 0;
      const leg = tick - v.departedAt - queued;
      const arr = (route.legMeasured ??= []);
      arr[v.from] = arr[v.from] === undefined ? leg : arr[v.from] * 0.7 + leg * 0.3;
    }
    const cameFrom = v.from;
    v.from = undefined;
    v.state = 'load';
    v.arrived = tick;
    v.on = 0;
    v.off = 0;
    if (stop) {
      this.alight(v, stop, route, tick);
      v.lastStop = stop.id;
    } else {
      v.cargo.clear();
      if (v.freight) v.freight = [];
      v.load = 0;
    }
    // Told to go back to a vehicle center: after letting passengers off, it leaves the line
    if (v.home !== undefined && stop && this.t.centers.park(v)) {
      this.t.removeVehicle(v.id);
      return;
    }
    if (route.svc) {
      const skipped = cameFrom !== undefined && cameFrom < route.orders.length && this.t.realAfter(route, cameFrom) !== v.order;
      this.t.service.arrive(v, route, tick, skipped, main);
      return;
    }
    let until = tick + order.dwell;
    if (order.kind === 'timed') {
      // Timetable with period P: the scheduled departures are departTod + k*P; take the one closest to the arrival time
      const P = route.period;
      const diff = nearestDiff(order.departTod + v.offset, todOf(tick), P);
      const late = Math.max(0, tick + order.dwell - (tick + diff));
      route.late = route.late * 0.8 + late * 0.2;
      this.t.delays.late(route, v.order, late, tick, main);
      until = Math.max(until, tick + diff);
    }
    v.until = until;
  }

  /** Draw position (tile coordinates) and heading of a road vehicle */
  position(v: Vehicle): { x: number; y: number; dx: number; dy: number } {
    const m = this.t.map;
    const i = v.path[Math.min(v.pi, v.path.length - 1)];
    const x0 = m.xOf(i);
    const y0 = m.yOf(i);
    if (v.state !== 'move' || v.pi >= v.path.length - 1) {
      const prev = v.pi > 0 ? v.path[v.pi - 1] : i;
      const dx = Math.sign(x0 - m.xOf(prev));
      const dy = Math.sign(y0 - m.yOf(prev));
      return { x: x0, y: y0, dx: dx || (dy ? 0 : 1), dy };
    }
    const n = v.path[v.pi + 1];
    const dx = m.xOf(n) - x0;
    const dy = m.yOf(n) - y0;
    return { x: x0 + dx * v.t, y: y0 + dy * v.t, dx, dy };
  }

  /**
   * Rail: the polyline from head to tail (tile coordinates, whether that point is in the subway (a train may be half way through a portal), and whether it is on a bridge deck over other tracks).
   * While moving it includes an interpolated point ahead of the head
   */
  trainPoints(v: Vehicle): TrainPoint[] {
    const m = this.t.map;
    const pts: TrainPoint[] = [];
    // On screen a train is still gliding into the station when the word that it has arrived comes in: it is between two tiles as long as t > 0
    if ((v.state === 'move' || v.t > 0) && v.pi < v.path.length - 1 && v.trail.length) {
      const h = v.trail[0];
      const n = v.path[v.pi + 1];
      const hx = m.xOf(h);
      const hy = m.yOf(h);
      pts.push([hx + (m.xOf(n) - hx) * v.t, hy + (m.yOf(n) - hy) * v.t, m.isUnderNode(v.t < 0.5 ? h : n), m.isOverNode(v.t < 0.5 ? h : n)]);
    }
    for (const t of v.trail) pts.push([m.xOf(t), m.yOf(t), m.isUnderNode(t), m.isOverNode(t)]);
    return pts;
  }

  /** Aircraft position (tile coordinates, centre-corrected), altitude (0..1), and heading */
  planePos(v: Vehicle): { x: number; y: number; alt: number; dx: number; dy: number } {
    const f = v.flight;
    if (!f) {
      const s = this.t.map.size;
      const i = v.path[0];
      return { x: (i % s) + 0.5, y: Math.floor(i / s) + 0.5, alt: 0, dx: v.hx, dy: v.hy };
    }
    const p = flightAt(f, f.done);
    return { x: p.x, y: p.y, alt: p.z, dx: p.dx, dy: p.dy };
  }
}
