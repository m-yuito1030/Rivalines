/**
 * Usage record for the operator: how many people reach each step, and how long each account has played.
 *
 * Two kinds of data, both small:
 *   - Daily totals (Japan time): page opens, register-screen opens, sign-ups, first stations, accounts that played, seconds played.
 *     Nothing in them says who or from where. They are kept for good.
 *   - Per account: the last time it was connected, the total seconds played and when it first built a stop. These go away with the account.
 * Kept in USAGE_DAY and ACCOUNT_USAGE of the server's database, written every 30 seconds (only the rows that changed). A failure is logged and tried again.
 */
import type { DatabaseSync } from 'node:sqlite';
import { SYSTEM, transaction, upsert } from './sqlite';

export type Counter = 'visits' | 'registerOpens' | 'signups' | 'firstStops' | 'firstRoutes' | 'returns';

/** Most different source tags kept for one day (the rest are counted as "other"), so that made-up tags cannot make the record grow */
const MAX_SOURCES = 20;
/** What a source tag may look like (the page sends a link's `?src=` or the kind of site that linked to it) */
export const SOURCE_TAG = /^[a-z0-9_-]{1,16}$/;

export interface Day {
  /** Page opens (one per browser tab session) */
  visits: number;
  /** Times the register screen was opened */
  registerOpens: number;
  /** New accounts */
  signups: number;
  /** Accounts that built their first stop or station that day */
  firstStops: number;
  /** Different accounts that were connected that day */
  players: number;
  /** Seconds played, all accounts together */
  playSec: number;
  /** Accounts that created their first route that day */
  firstRoutes: number;
  /** Accounts that came back on a later day than the one they signed up on (counted once per account, on the day they came back) */
  returns: number;
  /** The most accounts connected at the same time */
  peakOnline: number;
  /** The most watchers (people on the watch page) at the same time */
  peakWatch: number;
  /** Page opens by where they came from (a link's tag, or the kind of site). Nothing says who */
  sources: Record<string, number>;
  /** Page opens in each hour of the day (Japan time, 0-23) */
  hourVisits: number[];
  /** The most accounts connected at the same time in each hour */
  hourPeak: number[];
}

export interface PlayerUse {
  /** Last time the account was connected (ms). Updated on login, on logout and while connected */
  lastAt: number;
  /** Total seconds played */
  playSec: number;
  /** When the account first had a stop (ms) */
  firstStopAt?: number;
  /** When the account signed up (ms). Missing for accounts from before it was recorded */
  signedAt?: number;
  /** When the account first created a route (ms) */
  firstRouteAt?: number;
  /** When the account first came back on a later day than its sign-up day (ms) */
  returnedAt?: number;
}

const JST = 9 * 3600 * 1000;
/** The date in Japan (YYYY-MM-DD) of a time */
export const dayKey = (ms: number): string => new Date(ms + JST).toISOString().slice(0, 10);
/** The day number in Japan of a time (days since 1970-01-01 JST). The server passes this to the simulation as today's real day */
export const realDayOf = (ms: number): number => Math.floor((ms + JST) / 86_400_000);

const blank = (): Day => ({
  visits: 0,
  registerOpens: 0,
  signups: 0,
  firstStops: 0,
  players: 0,
  playSec: 0,
  firstRoutes: 0,
  returns: 0,
  peakOnline: 0,
  peakWatch: 0,
  sources: {},
  hourVisits: new Array<number>(24).fill(0),
  hourPeak: new Array<number>(24).fill(0),
});
const hourOf = (ms: number): number => new Date(ms + JST).getUTCHours();
const hours = (v: unknown): number[] => {
  const a = new Array<number>(24).fill(0);
  if (Array.isArray(v)) for (let i = 0; i < 24; i++) a[i] = num(v[i]);
  return a;
};
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** Read the v2 file usage.json (anything that does not look right is left out) */
export function parseUsageFile(text: string): { days: Map<string, Day>; players: Map<number, PlayerUse> } {
  const d = JSON.parse(text) as { days?: Record<string, Partial<Day>>; players?: Record<string, Partial<PlayerUse>> };
  const days = new Map<string, Day>();
  const players = new Map<number, PlayerUse>();
  for (const [k, v] of Object.entries(d.days ?? {})) if (/^\d{4}-\d{2}-\d{2}$/.test(k)) days.set(k, readDay(v));
  for (const [k, v] of Object.entries(d.players ?? {})) {
    const id = Number(k);
    if (Number.isInteger(id)) players.set(id, readPlayer(v));
  }
  return { days, players };
}

const readDay = (v: Partial<Day>): Day => ({
  visits: num(v.visits),
  registerOpens: num(v.registerOpens),
  signups: num(v.signups),
  firstStops: num(v.firstStops),
  players: num(v.players),
  playSec: num(v.playSec),
  firstRoutes: num(v.firstRoutes),
  returns: num(v.returns),
  peakOnline: num(v.peakOnline),
  peakWatch: num(v.peakWatch),
  sources: Object.fromEntries(
    Object.entries(v.sources ?? {})
      .filter(([t]) => SOURCE_TAG.test(t))
      .map(([t, n]) => [t, num(n)]),
  ),
  hourVisits: hours(v.hourVisits),
  hourPeak: hours(v.hourPeak),
});
const opt = (v: unknown): number | undefined => (v ? num(v) || undefined : undefined);
const readPlayer = (v: Partial<PlayerUse>): PlayerUse => ({
  lastAt: num(v.lastAt),
  playSec: num(v.playSec),
  firstStopAt: opt(v.firstStopAt),
  signedAt: opt(v.signedAt),
  firstRouteAt: opt(v.firstRouteAt),
  returnedAt: opt(v.returnedAt),
});

const DAY_COLUMNS = [
  'VISITS',
  'REGISTER_OPENS',
  'SIGNUPS',
  'FIRST_STOPS',
  'PLAYERS',
  'PLAY_SEC',
  'FIRST_ROUTES',
  'RETURNS',
  'PEAK_ONLINE',
  'PEAK_WATCH',
  'SOURCES_JSON',
  'HOUR_VISITS_JSON',
  'HOUR_PEAK_JSON',
];
const PLAYER_COLUMNS = ['LAST_CONNECTED_AT', 'PLAY_SEC', 'FIRST_STOP_AT', 'SIGNED_UP_AT', 'FIRST_ROUTE_AT', 'RETURNED_AT'];

/** Write days and accounts (also used to move the v2 file usage.json in). `at`: the time of the change; a new row of an account counts as made when it signed up */
export function putUsage(db: DatabaseSync, days: Iterable<[string, Day]>, players: Iterable<[number, PlayerUse]>, at: number): void {
  const day = upsert(db, 'USAGE_DAY', ['USAGE_DATE'], DAY_COLUMNS);
  for (const [k, d] of days)
    day(
      [
        k,
        d.visits,
        d.registerOpens,
        d.signups,
        d.firstStops,
        d.players,
        d.playSec,
        d.firstRoutes,
        d.returns,
        d.peakOnline,
        d.peakWatch,
        JSON.stringify(d.sources),
        JSON.stringify(d.hourVisits),
        JSON.stringify(d.hourPeak),
      ],
      SYSTEM,
      at,
    );
  const player = db.prepare(
    `INSERT INTO ACCOUNT_USAGE (ACCOUNT_ID, ${PLAYER_COLUMNS.join(', ')}, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT) VALUES (${new Array(PLAYER_COLUMNS.length + 5).fill('?').join(', ')})
     ON CONFLICT (ACCOUNT_ID) DO UPDATE SET ${PLAYER_COLUMNS.map((c) => `${c} = excluded.${c}`).join(', ')}, UPDATED_BY = excluded.UPDATED_BY, UPDATED_AT = excluded.UPDATED_AT,
     UPDATE_COUNT = UPDATE_COUNT + 1`,
  );
  for (const [id, p] of players)
    player.run(id, p.lastAt, p.playSec, p.firstStopAt ?? null, p.signedAt ?? null, p.firstRouteAt ?? null, p.returnedAt ?? null, id, p.signedAt ?? at, id, at);
}

export class Usage {
  private days = new Map<string, Day>();
  private players = new Map<number, PlayerUse>();
  /** Accounts connected now: when this stretch started counting */
  private open = new Map<number, number>();
  /** What changed since the last write */
  private dirtyDays = new Set<string>();
  private dirtyPlayers = new Set<number>();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Times the rows were written (for the tests) */
  writes = 0;

  /** `db` is the server's database (shared: this class never closes it). Without it the record lives in memory only */
  constructor(private readonly db: DatabaseSync | null) {
    if (!db) return;
    try {
      type Row = Record<string, number | string | null>;
      for (const r of db.prepare(`SELECT USAGE_DATE, ${DAY_COLUMNS.join(', ')} FROM USAGE_DAY WHERE DELETE_FLAG = 0`).all() as Row[])
        this.days.set(
          String(r.USAGE_DATE),
          readDay({
            visits: r.VISITS as number,
            registerOpens: r.REGISTER_OPENS as number,
            signups: r.SIGNUPS as number,
            firstStops: r.FIRST_STOPS as number,
            players: r.PLAYERS as number,
            playSec: r.PLAY_SEC as number,
            firstRoutes: r.FIRST_ROUTES as number,
            returns: r.RETURNS as number,
            peakOnline: r.PEAK_ONLINE as number,
            peakWatch: r.PEAK_WATCH as number,
            sources: JSON.parse(String(r.SOURCES_JSON)) as Record<string, number>,
            hourVisits: JSON.parse(String(r.HOUR_VISITS_JSON)) as number[],
            hourPeak: JSON.parse(String(r.HOUR_PEAK_JSON)) as number[],
          }),
        );
      for (const r of db.prepare(`SELECT ACCOUNT_ID, ${PLAYER_COLUMNS.join(', ')} FROM ACCOUNT_USAGE WHERE DELETE_FLAG = 0`).all() as Row[])
        this.players.set(
          Number(r.ACCOUNT_ID),
          readPlayer({
            lastAt: r.LAST_CONNECTED_AT as number,
            playSec: r.PLAY_SEC as number,
            firstStopAt: r.FIRST_STOP_AT as number,
            signedAt: r.SIGNED_UP_AT as number,
            firstRouteAt: r.FIRST_ROUTE_AT as number,
            returnedAt: r.RETURNED_AT as number,
          }),
        );
    } catch (e) {
      console.error('[usage] 利用の記録を読めません:', (e as Error).message);
    }
    this.timer = setInterval(() => this.flush(), 30_000);
    this.timer.unref();
  }

  /** The account's row has changed */
  private touch(id: number): void {
    this.dirtyPlayers.add(id);
  }

  private day(now: number): Day {
    const k = dayKey(now);
    let d = this.days.get(k);
    if (!d) this.days.set(k, (d = blank()));
    this.dirtyDays.add(k);
    return d;
  }

  count(kind: Counter, now = Date.now()): void {
    const d = this.day(now);
    d[kind]++;
    if (kind === 'visits') d.hourVisits[hourOf(now)]++;
  }

  /** A page open, with where it came from. A tag that does not look right, or too many different ones in a day, is counted as "other" */
  visit(source: unknown, now = Date.now()): void {
    this.count('visits', now);
    const d = this.day(now);
    let tag = typeof source === 'string' && SOURCE_TAG.test(source) ? source : 'other';
    if (!(tag in d.sources) && Object.keys(d.sources).length >= MAX_SOURCES) tag = 'other';
    d.sources[tag] = (d.sources[tag] ?? 0) + 1;
  }

  /** A new account */
  signup(id: number, now = Date.now()): void {
    this.count('signups', now);
    // lastAt stays 0 so that the first connection still counts the account for its day
    const p = this.players.get(id) ?? { lastAt: 0, playSec: 0 };
    p.signedAt = now;
    this.players.set(id, p);
    this.touch(id);
  }

  /** How many are connected now (players) and watching now (watchers). Call every so often: the day and the hour keep the largest numbers */
  observe(online: number, watching: number, now = Date.now()): void {
    const d = this.day(now);
    const h = hourOf(now);
    if (online > d.peakOnline) d.peakOnline = online;
    if (watching > d.peakWatch) d.peakWatch = watching;
    if (online > d.hourPeak[h]) d.hourPeak[h] = online;
  }

  /** The account has created a route. True only the first time. `silent`: it had one before the record began */
  firstRoute(id: number, now = Date.now(), silent = false): boolean {
    const p = this.players.get(id) ?? { lastAt: now, playSec: 0 };
    this.players.set(id, p);
    if (p.firstRouteAt) return false;
    p.firstRouteAt = now;
    this.touch(id);
    if (!silent) this.count('firstRoutes', now);
    return true;
  }

  hasFirstRoute(id: number): boolean {
    return !!this.players.get(id)?.firstRouteAt;
  }

  /** An account connected */
  login(id: number, now = Date.now()): void {
    this.settle(id, now);
    const p = this.players.get(id) ?? { lastAt: 0, playSec: 0 };
    // The first connection of the day counts the account once for that day
    if (!p.lastAt || dayKey(p.lastAt) !== dayKey(now)) this.day(now).players++;
    p.lastAt = now;
    // Coming back on a later day than the sign-up day counts once for the account
    if (p.signedAt && !p.returnedAt && dayKey(now) > dayKey(p.signedAt)) {
      p.returnedAt = now;
      this.count('returns', now);
    }
    this.players.set(id, p);
    this.open.set(id, now);
    this.touch(id);
  }

  /** An account disconnected */
  logout(id: number, now = Date.now()): void {
    this.settle(id, now);
    this.open.delete(id);
  }

  /** Add the time an account has been connected since it was last counted */
  private settle(id: number, now: number): void {
    const since = this.open.get(id);
    const p = this.players.get(id);
    if (since === undefined || !p) return;
    // Cap one stretch at a day, so a clock that jumps does not invent hours
    const sec = Math.max(0, Math.min(86_400, Math.round((now - since) / 1000)));
    p.playSec += sec;
    p.lastAt = now;
    this.day(now).playSec += sec;
    this.open.set(id, now);
    this.touch(id);
  }

  /** The account has a stop now. True only the first time. `silent`: it had one before the record began, so it is not added to the day's total */
  firstStop(id: number, now = Date.now(), silent = false): boolean {
    const p = this.players.get(id) ?? { lastAt: now, playSec: 0 };
    this.players.set(id, p);
    if (p.firstStopAt) return false;
    p.firstStopAt = now;
    this.touch(id);
    if (!silent) this.count('firstStops', now);
    return true;
  }

  hasFirstStop(id: number): boolean {
    return !!this.players.get(id)?.firstStopAt;
  }

  /** What is known about one account (the time connected so far is included) */
  player(id: number, now = Date.now()): { lastAt: number; playSec: number; online: boolean } | undefined {
    const p = this.players.get(id);
    if (!p) return undefined;
    const since = this.open.get(id);
    const extra = since === undefined ? 0 : Math.max(0, Math.min(86_400, Math.round((now - since) / 1000)));
    return { lastAt: since === undefined ? p.lastAt : now, playSec: p.playSec + extra, online: since !== undefined };
  }

  /** The real day (realDayOf) the account was last connected: today while it is connected. Undefined when never connected */
  lastDay(id: number, now = Date.now()): number | undefined {
    const at = this.player(id, now)?.lastAt;
    return at ? realDayOf(at) : undefined;
  }

  /** Every account that has connected, with the real day it last did (lastDay) */
  lastDays(now = Date.now()): [id: number, day: number][] {
    return [...this.players.keys()].flatMap((id): [number, number][] => {
      const day = this.lastDay(id, now);
      return day === undefined ? [] : [[id, day]];
    });
  }

  /** Every account whose sign-up was recorded: when it signed up and first got to each step (no names or numbers) */
  signups(): { signedAt: number; firstStopAt?: number; firstRouteAt?: number; returnedAt?: number }[] {
    return [...this.players.values()].flatMap(({ signedAt, firstStopAt, firstRouteAt, returnedAt }) => (signedAt ? [{ signedAt, firstStopAt, firstRouteAt, returnedAt }] : []));
  }

  /** An account was deleted: its row goes at once */
  forget(id: number): void {
    this.players.delete(id);
    this.open.delete(id);
    this.dirtyPlayers.delete(id);
    if (!this.db) return;
    try {
      this.db.prepare('DELETE FROM ACCOUNT_USAGE WHERE ACCOUNT_ID = ?').run(id);
    } catch (e) {
      console.error(`[usage] #${id} の利用の記録を消せませんでした:`, (e as Error).message);
    }
  }

  /** The daily totals, oldest first */
  daily(): ({ date: string } & Day)[] {
    return [...this.days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, d]) => ({ date, ...d }));
  }

  /** Write the rows that changed, in one transaction (the time of accounts still connected is counted first). Every 30 seconds and when the server stops */
  flush(now = Date.now()): void {
    for (const id of this.open.keys()) this.settle(id, now);
    if (!this.db || (!this.dirtyDays.size && !this.dirtyPlayers.size)) return;
    const days = [...this.dirtyDays].flatMap((k): [string, Day][] => (this.days.has(k) ? [[k, this.days.get(k)!]] : []));
    const players = [...this.dirtyPlayers].flatMap((id): [number, PlayerUse][] => (this.players.has(id) ? [[id, this.players.get(id)!]] : []));
    try {
      transaction(this.db, () => putUsage(this.db!, days, players, now));
      this.writes++;
      this.dirtyDays.clear();
      this.dirtyPlayers.clear();
    } catch (e) {
      console.warn('[usage] 記録の保存に失敗:', (e as Error).message);
    }
  }

  /** Stop writing every 30 seconds (what is left is written first) */
  close(): void {
    this.flush();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
