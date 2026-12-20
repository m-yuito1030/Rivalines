import type { Facility } from '../src/shared/world/facilities';

/**
 * Builds the facility messages once per facility version (not once per client) and sends only what changed.
 * A client that has the previous version gets a diff (changed facilities and removed ids); anyone else gets the full list.
 * Each facility is serialized once per version change, so the cost does not grow with the number of clients.
 */
export class FacilitySync {
  /** Serialized facilities of the latest version, in world order */
  private snap = new Map<number, string>();
  private ver = -1;
  /** The version the diff starts from, and the diff message (null when nothing is known to diff against) */
  private from = -1;
  private diff: string | null = null;
  private full: string | null = null;

  constructor(private readonly view: (f: Facility) => Facility = (f) => f) {}

  /** Bring the cache to `ver` (cheap when it is already there) */
  update(ver: number, facilities: readonly Facility[]): void {
    if (ver === this.ver) return;
    const next = new Map<number, string>();
    const up: string[] = [];
    for (const f of facilities) {
      const s = JSON.stringify(this.view(f));
      next.set(f.id, s);
      if (this.snap.get(f.id) !== s) up.push(s);
    }
    const del: number[] = [];
    for (const id of this.snap.keys()) if (!next.has(id)) del.push(id);
    this.from = this.ver;
    this.diff = this.ver < 0 ? null : `{"type":"facd","up":[${up.join(',')}],"del":${JSON.stringify(del)}}`;
    this.snap = next;
    this.ver = ver;
    this.full = null;
  }

  /** The message for a client whose last received version is `have` (-1 = none yet) */
  messageFor(have: number): { msg: string; diff: boolean } {
    if (have === this.from && this.diff !== null) return { msg: this.diff, diff: true };
    this.full ??= `{"type":"fac","facilities":[${[...this.snap.values()].join(',')}]}`;
    return { msg: this.full, diff: false };
  }
}
