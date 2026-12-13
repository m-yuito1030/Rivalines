/**
 * Usage record for the operator: how many people reach each step, and how long each account has played.
 *
 * Two kinds of data, both small:
 *   - Daily totals (Japan time): page opens, register-screen opens, sign-ups, first stations, accounts that played, seconds played.
 *     Nothing in them says who or from where. They are kept for good.
 *   - Per account: the last time it was connected, the total seconds played and when it first built a stop. These go away with the account.
 * Kept in <data>/usage.json (written through a temporary file). Only the live world records: a follower world (accounts read from another server)
 * would count the same people twice.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export type Counter = 'visits' | 'registerOpens' | 'signups' | 'firstStops';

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
}

export interface PlayerUse {
  /** Last time the account was connected (ms). Updated on login, on logout and while connected */
  lastAt: number;
  /** Total seconds played */
  playSec: number;
  /** When the account first had a stop (ms) */
  firstStopAt?: number;
}

const JST = 9 * 3600 * 1000;
/** The date in Japan (YYYY-MM-DD) of a time */
export const dayKey = (ms: number): string => new Date(ms + JST).toISOString().slice(0, 10);

const blank = (): Day => ({ visits: 0, registerOpens: 0, signups: 0, firstStops: 0, players: 0, playSec: 0 });
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

export class Usage {
  private days = new Map<string, Day>();
  private players = new Map<number, PlayerUse>();
  /** Accounts connected now: when this stretch started counting */
  private open = new Map<number, number>();
  private dirty = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly file: string,
    /** False in a follower world: every call does nothing */
    readonly enabled = true,
  ) {
    if (!enabled) return;
    try {
      const d = JSON.parse(readFileSync(file, 'utf8')) as { days?: Record<string, Partial<Day>>; players?: Record<string, Partial<PlayerUse>> };
      for (const [k, v] of Object.entries(d.days ?? {}))
        this.days.set(k, {
          visits: num(v.visits),
          registerOpens: num(v.registerOpens),
          signups: num(v.signups),
          firstStops: num(v.firstStops),
          players: num(v.players),
          playSec: num(v.playSec),
        });
      for (const [k, v] of Object.entries(d.players ?? {})) {
        const id = Number(k);
        if (Number.isInteger(id)) this.players.set(id, { lastAt: num(v.lastAt), playSec: num(v.playSec), firstStopAt: v.firstStopAt ? num(v.firstStopAt) : undefined });
      }
    } catch {
      // no file yet, or unreadable: start empty
    }
    this.timer = setInterval(() => this.flush(), 30_000);
    this.timer.unref();
  }

  private day(now: number): Day {
    const k = dayKey(now);
    let d = this.days.get(k);
    if (!d) this.days.set(k, (d = blank()));
    return d;
  }

  count(kind: Counter, now = Date.now()): void {
    if (!this.enabled) return;
    this.day(now)[kind]++;
    this.dirty = true;
  }

  /** An account connected */
  login(id: number, now = Date.now()): void {
    if (!this.enabled) return;
    this.settle(id, now);
    const p = this.players.get(id) ?? { lastAt: 0, playSec: 0 };
    // The first connection of the day counts the account once for that day
    if (!p.lastAt || dayKey(p.lastAt) !== dayKey(now)) this.day(now).players++;
    p.lastAt = now;
    this.players.set(id, p);
    this.open.set(id, now);
    this.dirty = true;
  }

  /** An account disconnected */
  logout(id: number, now = Date.now()): void {
    if (!this.enabled) return;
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
    this.dirty = true;
  }

  /** The account has a stop now. True only the first time. `silent`: it had one before the record began, so it is not added to the day's total */
  firstStop(id: number, now = Date.now(), silent = false): boolean {
    if (!this.enabled) return false;
    const p = this.players.get(id) ?? { lastAt: now, playSec: 0 };
    this.players.set(id, p);
    if (p.firstStopAt) return false;
    p.firstStopAt = now;
    this.dirty = true;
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

  /** An account was deleted */
  forget(id: number): void {
    if (this.players.delete(id)) this.dirty = true;
    this.open.delete(id);
  }

  /** The daily totals, oldest first */
  daily(): ({ date: string } & Day)[] {
    return [...this.days.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, d]) => ({ date, ...d }));
  }

  /** Write the file if anything changed (the time of accounts still connected is counted first) */
  flush(now = Date.now()): void {
    if (!this.enabled) return;
    for (const id of this.open.keys()) this.settle(id, now);
    if (!this.dirty) return;
    this.dirty = false;
    try {
      const data = { days: Object.fromEntries(this.days), players: Object.fromEntries(this.players) };
      writeFileSync(`${this.file}.tmp`, JSON.stringify(data), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } catch (e) {
      this.dirty = true;
      console.warn('[usage] 記録の保存に失敗:', (e as Error).message);
    }
  }
}
