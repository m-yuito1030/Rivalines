import { Vehicle, dirBetween, signalPair } from './types';
import type { Transit } from './transit';

/** Signals and blocks (rail reservations) */
export class SignalSystem {
  constructor(private readonly t: Transit) {}

  /** Signals are kept by rail node (see GameMap.node). A signal's direction bits. If the tile is no longer a straight track, remove the signal */
  signalMask(idx: number): number {
    const mk = this.t.signals.get(idx);
    if (!mk) return 0;
    if (!signalPair(this.t.map.railAt(idx))) {
      this.t.signals.delete(idx);
      return 0;
    }
    return mk;
  }

  /**
   * Cycle a tile's signal: none -> one direction -> opposite direction -> none (a two-way signal is the same as none; do not use it on single track, use it on double track to separate up and down).
   * Only on straight (north-south / east-west) track that is not a station, bridge, or tunnel. under: on the subway rather than the surface rail.
   * Returns the new direction bits (null if it cannot be placed)
   */
  cycleSignal(x: number, y: number, under?: boolean): number | null {
    const at = this.place(x, y, under);
    if (!at) return null;
    const [a, b] = at.pair;
    const cur = this.signalMask(at.node);
    const next = cur === 0 ? a : cur === a ? b : 0;
    if (next) this.t.signals.set(at.node, next);
    else this.t.signals.delete(at.node);
    this.t.touchNetwork(x, y);
    this.t.version++;
    return next;
  }

  /** Place a signal with the given direction bits (overwrites an existing one). True if it is straight track that is not a station or bridge. False if the direction does not match the track */
  setSignal(x: number, y: number, mask: number, under?: boolean): boolean {
    const at = this.place(x, y, under);
    if (!at || (mask !== at.pair[0] && mask !== at.pair[1])) return false;
    this.t.signals.set(at.node, mask);
    this.t.touchNetwork(x, y);
    this.t.version++;
    return true;
  }

  /** Where a signal can go on a tile: the node and the two directions it can face */
  private place(x: number, y: number, under?: boolean): { node: number; pair: [number, number] } | null {
    const m = this.t.map;
    if (!m.inBounds(x, y)) return null;
    const i = m.idx(x, y);
    const u = this.t.railLayer(i, under);
    const node = m.node(i, u);
    const pair = signalPair(m.railAt(node));
    if (!pair || m.spanAt(node) || this.t.stopAtTile(x, y, 'rail', u)) return null;
    return { node, pair };
  }

  /** Whether entering path[i] is controlled by a signal (a signal in the direction path[i-1] -> path[i] exists) */
  controlled(path: Float64Array, i: number): boolean {
    if (!this.t.signals.size) return false;
    const d = dirBetween(path[i - 1], path[i], this.t.map.size);
    return d >= 0 && d < 8 && (this.signalMask(path[i]) & (1 << d)) !== 0;
  }

  /**
   * The end of the next range to reserve (an index into path). With no signals, up to the end;
   * if before a signal, up to just before that signal; if right before a signal, up to just before the next signal (= secure the block beyond the signal).
   */
  nextReserveEnd(v: Vehicle): number {
    const p = v.path;
    let m1 = -1;
    for (let i = v.resTo + 1; i < p.length; i++) {
      if (this.controlled(p, i)) {
        m1 = i;
        break;
      }
    }
    if (m1 < 0) return p.length - 1;
    if (m1 > v.resTo + 1) return m1 - 1;
    for (let i = m1 + 1; i < p.length; i++) if (this.controlled(p, i)) return i - 1;
    return p.length - 1;
  }

  /** Reserve the block ahead. If another train uses it, do nothing and return false (red signal) */
  extendReservation(v: Vehicle): boolean {
    if (v.resTo >= v.path.length - 1) return true;
    const end = this.nextReserveEnd(v);
    for (let i = v.resTo + 1; i <= end; i++) {
      const o = this.t.reserved.get(v.path[i]);
      if (o !== undefined && o !== v.id) return false;
    }
    for (let i = v.resTo + 1; i <= end; i++) this.t.reserved.set(v.path[i], v.id);
    v.resTo = end;
    if (this.t.crossings.tiles.size) this.t.crossings.resync(v); // crossings just past a red signal close now
    return true;
  }

  /** Reserve a whole path at once, or nothing if another train has any of it */
  reserveAll(v: Vehicle, path: Float64Array): boolean {
    for (const i of path) if ((this.t.reserved.get(i) ?? v.id) !== v.id) return false;
    for (const i of path) this.t.reserved.set(i, v.id);
    return true;
  }

  /** Whether the signal is red (the block being entered is already reserved) */
  signalIsRed(idx: number): boolean {
    return this.t.reserved.has(idx);
  }
}
