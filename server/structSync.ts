import type { Transit } from '../src/shared/sim/network/transit';

/** One object as its fields, each already serialized */
type Fields = Map<string, string>;
type Table = Map<number, Fields>;
const TABLES = ['routes', 'stops', 'depots'] as const;
interface Snapshot extends Record<(typeof TABLES)[number], Table> {
  ver: number;
  nextId: number;
  signals: string;
  grants: string;
}

/** Route fields about money or ridership: never sent to watchers */
const PRIVATE = new Set(['dayRevenue', 'dayToll', 'toll', 'income', 'profit', 'carried', 'fareMul', 'late', 'legMeasured']);
/** Stop fields that change all the time and that the screen does not take from here (the number waiting comes every second in `misc`) */
const UNUSED = new Set(['wait', 'waiting', 'frac']);
const NONE: ReadonlySet<string> = new Set();

function table(list: Iterable<{ id: number }>, skip: ReadonlySet<string> = NONE): Table {
  const out: Table = new Map();
  for (const o of list) {
    const f: Fields = new Map();
    for (const [k, v] of Object.entries(o)) {
      const s = skip.has(k) ? undefined : JSON.stringify(v);
      if (s !== undefined) f.set(k, s);
    }
    out.set(o.id, f);
  }
  return out;
}

function snapshot(t: Transit): Snapshot {
  const vs = new Map<number, [number, number][]>();
  for (const v of t.vehicles) {
    const l = vs.get(v.routeId);
    if (l) l.push([v.id, v.offset]);
    else vs.set(v.routeId, [[v.id, v.offset]]);
  }
  return {
    ver: t.version,
    nextId: t.idCounter,
    routes: table(
      [...t.routes.values()].map((r) => ({
        ...r,
        rest: undefined,
        restN: r.rest?.length ?? 0,
        vs: vs.get(r.id) ?? [],
        legs: r.svc || r.orders.some((o) => o.kind === 'timed') ? t.legsOf(r) : undefined,
      })),
    ),
    stops: table(t.stops.values(), UNUSED),
    depots: table(t.depots.values()),
    signals: JSON.stringify([...t.signals]),
    grants: JSON.stringify([...t.grants].map(([o, l]) => [o, [...l]])),
  };
}

const json = (f: Iterable<[string, string]>): string => `{${[...f].map(([k, v]) => `${JSON.stringify(k)}:${v}`).join(',')}}`;

/** What changed in one table, or '' */
function tableDiff(from: Table, to: Table, hide: ReadonlySet<string>): string {
  const up: string[] = [];
  for (const [id, f] of to) {
    const old = from.get(id);
    const changed = [...f].filter(([k, v]) => !hide.has(k) && old?.get(k) !== v);
    const unset = old ? [...old.keys()].filter((k) => !hide.has(k) && !f.has(k)) : [];
    if (!changed.length && !unset.length) continue;
    if (old) changed.unshift(['id', String(id)]);
    up.push(unset.length ? `[${json(changed)},${JSON.stringify(unset)}]` : `[${json(changed)}]`);
  }
  const del = [...from.keys()].filter((id) => !to.has(id));
  return up.length || del.length ? `{"up":[${up.join(',')}],"del":${JSON.stringify(del)}}` : '';
}

/**
 * Builds the structure messages (routes, stops, depots, signals, grants) once per version, not once per client.
 * A client that has the previous version gets only the fields that changed; anyone else gets everything.
 */
export class StructSync {
  private prev: Snapshot | null = null;
  private cur: Snapshot | null = null;
  /** Messages already built for the current version, by kind */
  private built = new Map<string, string | null>();

  /** Bring the cache to the current version (cheap when it is already there) */
  update(t: Transit): void {
    if (this.cur?.ver === t.version) return;
    this.prev = this.cur;
    this.cur = snapshot(t);
    this.built.clear();
  }

  /** The message for a client whose last received version is `have` (-1 = none yet). null = nothing it can see has changed */
  messageFor(have: number, watcher = false): string | null {
    const diff = this.prev !== null && have === this.prev.ver;
    const key = `${diff}${watcher}`;
    let msg = this.built.get(key);
    if (msg === undefined) this.built.set(key, (msg = diff ? this.diff(watcher) : this.full(watcher)));
    return msg;
  }

  private full(watcher: boolean): string {
    const c = this.cur!;
    const hide = watcher ? PRIVATE : NONE;
    const lists = TABLES.map((k) => `"${k}":[${[...c[k].values()].map((f) => json([...f].filter(([n]) => !hide.has(n)))).join(',')}]`);
    return `{"type":"struct","nextId":${c.nextId},${lists.join(',')},"signals":${c.signals},"grants":${watcher ? '[]' : c.grants}}`;
  }

  private diff(watcher: boolean): string | null {
    const p = this.prev!;
    const c = this.cur!;
    const hide = watcher ? PRIVATE : NONE;
    const parts: string[] = [];
    if (p.nextId !== c.nextId) parts.push(`"nextId":${c.nextId}`);
    for (const k of TABLES) {
      const d = tableDiff(p[k], c[k], hide);
      if (d) parts.push(`"${k}":${d}`);
    }
    if (p.signals !== c.signals) parts.push(`"signals":${c.signals}`);
    if (!watcher && p.grants !== c.grants) parts.push(`"grants":${c.grants}`);
    return parts.length ? `{"type":"structd",${parts.join(',')}}` : null;
  }
}
