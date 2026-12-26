import { Depot, Flight, KIND_INDEX, Route, Stop, Vehicle } from './types';
import { cumulative } from './flightPath';
import type { Transit } from './transit';
import type { StructDelta, TableDelta } from '../../protocol';

const STALL_GLIDE = 600;
/** The usual time between two states from the server (ms) */
const NORMAL_GAP = 100;

/** The list with the changes applied. A changed object is a new object (nothing on screen can hold on to a half-changed one) */
function applyDelta<T extends { id: number }>(list: Map<number, T>, d: TableDelta | undefined): T[] {
  const out = new Map(list);
  for (const id of d?.del ?? []) out.delete(id);
  for (const [fields, unset] of d?.up ?? []) {
    const o = { ...out.get(fields.id), ...fields } as unknown as T;
    for (const k of unset ?? []) delete (o as Record<string, unknown>)[k];
    out.set(o.id, o);
  }
  return [...out.values()];
}

/** Client: apply the structure, waiting counts, and vehicles that arrived from the server, and animate them smoothly */
export class MirrorSync {
  constructor(private readonly t: Transit) {}

  /** Client (viewer side): replace with the structure received from the server (stops, routes, depots, signals). The breakdown of waiting people is not kept */
  mirrorStruct(d: { nextId: number; routes: Route[]; stops: Stop[]; depots: Depot[]; signals: [number, number][]; grants?: [number, number[]][] }): void {
    this.t.nextId = d.nextId;
    this.t.grants = new Map((d.grants ?? []).map(([o, l]) => [o, new Set(l)]));
    const old = this.t.stops;
    this.t.stops = new Map(d.stops.map((s) => [s.id, { ...s, frac: 0, wait: new Map(), waiting: old.get(s.id)?.waiting ?? 0 }]));
    this.t.stopAt = new Map(d.stops.flatMap((s) => this.t.stopTiles(s).map((i) => [i * 3 + KIND_INDEX[s.kind], s.id] as [number, number])));
    this.t.routes = new Map(d.routes.map((r) => [r.id, r]));
    this.t.signals = new Map(d.signals);
    this.t.depots = new Map(d.depots.map((x) => [x.id, x]));
    this.t.depotAt = new Map(d.depots.map((x) => [this.t.nodeOf(x), x.id]));
    this.t.version++;
  }

  /** Client: apply the changes since the last structure */
  mirrorStructDelta(d: StructDelta): void {
    const t = this.t;
    this.mirrorStruct({
      nextId: d.nextId ?? t.nextId,
      routes: applyDelta(t.routes, d.routes),
      stops: applyDelta(t.stops, d.stops),
      depots: applyDelta(t.depots, d.depots),
      signals: d.signals ?? [...t.signals],
      grants: d.grants ?? [...t.grants].map(([o, l]) => [o, [...l]]),
    });
  }

  /** Client: update only the number of people waiting */
  mirrorWaiting(list: [number, number][]): void {
    for (const s of this.t.stops.values()) s.waiting = 0;
    for (const [id, n] of list) {
      const s = this.t.stops.get(id);
      if (s) s.waiting = n;
    }
  }

  /** Client: apply the latest state of in-view vehicles (a path arrives only when it changes, so keep the previous one) */
  mirrorVehicles(list: (Partial<Omit<Vehicle, 'path' | 'cargo'>> & { id: number; path?: number[] })[], gone: number[]): void {
    for (const id of gone) {
      this.t.mirrorVeh.delete(id);
      this.t.snaps.delete(id);
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let changed = false;
    for (const m of list) {
      const prev = this.t.mirrorVeh.get(m.id);
      const path = m.path ? Float64Array.from(m.path) : prev?.path;
      if (!path) continue; // the path has not arrived yet (normally does not happen)
      const old = this.t.snaps.get(m.id);
      // Only the fields that changed arrive: the others keep their last value. The position fields (pi, t, trail) on screen are interpolated,
      // so the last values the server sent are kept in the snapshot, and a field that did not arrive is taken from there
      const pi = m.pi ?? old?.cur.pi ?? prev?.pi ?? 0;
      const tt = m.t ?? old?.cur.t ?? prev?.t ?? 0;
      const trail = m.trail ?? old?.cur.trail ?? prev?.trail ?? [];
      // An aircraft's path arrives once (when it changes); afterwards only how far it has gone. No flight field at all = no change
      const fm = m.flight as unknown as { id: number; done: number; dist?: number; pts?: number[]; sp?: number[] } | null | undefined;
      let flight: Flight | null = prev?.flight ?? null;
      if (fm === null) flight = null;
      else if (fm) {
        if (fm.pts && fm.sp && fm.dist !== undefined) flight = { id: fm.id, pts: fm.pts, sp: fm.sp, cum: cumulative(fm.pts), dist: fm.dist, done: fm.done };
        else if (prev?.flight && prev.flight.id === fm.id) {
          flight = prev.flight;
          flight.done = fm.done;
        } else flight = null;
      }
      this.t.mirrorVeh.set(m.id, {
        ...(prev ?? ({ arrived: 0, until: 0, retryAt: 0, offset: 0 } as Vehicle)),
        ...m,
        pi,
        t: tt,
        trail,
        flight,
        path,
        cargo: prev?.cargo ?? new Map(),
      } as Vehicle);
      if (!prev) changed = true;
      // Record this state for interpolation (only when the path is the same can we interpolate between the previous state and this one)
      // A new aircraft path (another leg: taxiing, the flight, a lap of the holding pattern...) cannot be interpolated from the previous one
      const same = old !== undefined && old.path === path && (old.cur.fid ?? -1) === (flight?.id ?? -1);
      // Start from what is on screen now (not from the previous server state), so a late or bunched-up delivery never makes the train jump.
      // The glide lasts as long as the gap since the last state (at least one normal interval, at most STALL_GLIDE)
      // If nothing was drawn since the previous state (several states in one delivery), the middle ones were never on screen: keep their start
      const undrawn = same && old.shown === undefined && old.prev !== null;
      const from = same ? (undrawn ? old.prev : (old.shown ?? old.cur)) : null;
      this.t.snaps.set(m.id, {
        path,
        prev: from,
        prevAt: same ? (undrawn ? old.prevAt : now - Math.min(STALL_GLIDE, Math.max(NORMAL_GAP, now - old.curAt))) : now,
        curAt: now,
        cur: { pi, t: tt, trail, done: !flight ? 0 : fm ? flight.done : (old?.cur.done ?? flight.done), fid: flight?.id },
      });
    }
    this.t.vehicles = [...this.t.mirrorVeh.values()];
    if (changed || gone.length) this.t.version++;
  }

  /**
   * Client: call on every draw. The server's state arrives only at about 10 Hz, so interpolate linearly between the last two states, delayed by one interval
   * (progress along the path pi+t; for trains the formation's trail; for aircraft the flight distance), so motion is smooth even at 60 fps.
   * When arrival is late, extrapolate a little, then hold. When the path changed, do not interpolate and just show the state.
   */
  smoothMirror(now: number = typeof performance !== 'undefined' ? performance.now() : Date.now()): void {
    for (const [id, v] of this.t.mirrorVeh) {
      const sn = this.t.snaps.get(id);
      if (!sn || !sn.prev) continue;
      if (sn.curAt <= sn.prevAt) continue;
      // After a stall (a hidden tab, a slow connection) the newest state is far ahead of what is on screen: glide to it over STALL_GLIDE ms,
      // starting from the moment it arrived, instead of jumping
      const dt = Math.min(STALL_GLIDE, sn.curAt - sn.prevAt);
      const delay = Math.max(60, dt);
      const a = Math.max(0, Math.min(1.25, (now - delay - (sn.curAt - dt)) / dt));
      const { prev, cur, path } = sn;
      if (v.flight) {
        const f = v.flight as Flight;
        f.done = Math.min(f.dist, prev.done + (cur.done - prev.done) * a);
        sn.shown = { pi: cur.pi, t: cur.t, trail: cur.trail, done: f.done, fid: cur.fid };
        continue;
      }
      const last = path.length - 1;
      const p = Math.max(0, Math.min(last, prev.pi + prev.t + (cur.pi + cur.t - (prev.pi + prev.t)) * a));
      const pi = Math.min(last, Math.floor(p));
      v.pi = pi;
      v.t = pi >= last ? 0 : p - pi;
      if (v.mode === 'rail' && cur.trail.length) {
        // The train's trail when its head is at pi (in head-first order): built from the current server trail and path
        const diff = cur.pi - pi; // the displayed head is diff tiles behind the server's head
        const tr: number[] = [];
        for (let j = 0; j < cur.trail.length; j++) {
          const n = j + diff; // n tiles behind the server's head
          let tile: number;
          if (n < 0) tile = path[Math.min(last, cur.pi - n)];
          else if (n < cur.trail.length) tile = cur.trail[n];
          else tile = cur.pi - n >= 0 ? path[cur.pi - n] : cur.trail[cur.trail.length - 1];
          tr.push(tile);
        }
        v.trail = tr;
      }
      sn.shown = { pi: v.pi, t: v.t, trail: v.trail, done: 0 };
    }
  }
}
