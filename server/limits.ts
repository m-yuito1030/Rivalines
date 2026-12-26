import type { Cmd } from '../src/shared/protocol';

/** Max messages per second per connection (normal play sends about 20/s of view updates plus actions). Excess is dropped; over 3x closes the connection */
export const MSG_PER_SEC = 80;

/** Per-connection rate limit. Call once per received message: 'ok' = handle it / 'drop' = discard it / 'close' = close the connection */
export function messageLimit(now: () => number = Date.now): () => 'ok' | 'drop' | 'close' {
  let windowStart = now();
  let count = 0;
  return () => {
    const t = now();
    if (t - windowStart >= 1000) {
      windowStart = t;
      count = 0;
    }
    count++;
    if (count > MSG_PER_SEC * 3) return 'close';
    return count > MSG_PER_SEC ? 'drop' : 'ok';
  };
}

/** Operations that can stall the server for a while (long auto-laying can take about a second even when it fails) */
export const isHeavy = (cmd: unknown): boolean => !!cmd && typeof cmd === 'object' && (cmd as Cmd).t === 'build' && (cmd as { tool?: unknown }).tool === 'railauto';

/**
 * Server-wide spacing between heavy operations. After one takes T ms, the next is refused for 3T
 * (so all players' heavy operations together use at most a quarter of server time). At least 1.5 s
 */
export class Governor {
  private until = 0;

  constructor(private now: () => number = Date.now) {}

  /** True while heavy operations are refused (the cool-down after the previous one) */
  busy(): boolean {
    return this.now() < this.until;
  }

  /** A heavy operation took ms milliseconds */
  used(ms: number): void {
    this.until = this.now() + Math.max(1500, ms * 3);
  }
}

/**
 * Cap on events per time window (default 1 hour). Used for server-wide new registrations
 * (there is no cap on the number of accounts, but bots must not be able to create a flood of accounts in a short time)
 */
export class WindowLimiter {
  private times: number[] = [];

  constructor(
    private max: number,
    private windowMs = 3_600_000,
    private now: () => number = Date.now,
  ) {}

  /** Whether the limit is reached (counts nothing) */
  full(): boolean {
    const t = this.now();
    while (this.times.length && t - this.times[0] >= this.windowMs) this.times.shift();
    return this.times.length >= this.max;
  }

  /** If one more is allowed, count it and return true. False once the limit is reached */
  tryTake(): boolean {
    if (this.full()) return false;
    this.times.push(this.now());
    return true;
  }
}

/**
 * Whether a WebSocket connection may come from this page. Browsers always send the Origin of the page that opens the connection, so a page on
 * another site can be refused (it cannot read the player's token anyway; this is an extra layer). No Origin (not a browser) is allowed.
 * Allowed: the same host as the request (Host / X-Forwarded-Host), local development hosts, and the hosts listed in `allowed`
 */
export function originAllowed(origin: string | undefined, host: string | undefined, forwardedHost: string | undefined, allowed: string[] = []): boolean {
  if (!origin) return true;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const h = u.host.toLowerCase();
  if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]') return true;
  const same = [host, forwardedHost?.split(',')[0]].some((x) => !!x && x.trim().toLowerCase() === h);
  return same || allowed.some((a) => a.trim().toLowerCase() === h);
}

/**
 * The key a source address is counted under. An IPv4 address is its own key. An IPv6 address is cut to its /64 prefix: one subscriber
 * normally gets a whole /64 (or more), so counting each full address would let one machine dodge every per-address limit by changing it
 */
export function rateKey(ip: string): string {
  let a = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (mapped) return mapped[1];
  if (!a.includes(':')) return a;
  a = a.replace(/%.*$/, ''); // a zone id such as fe80::1%eth0
  const [head] = a.split('::');
  const first = head ? head.split(':') : [];
  // With "::" the groups of `head` are the leading ones; without it the address is in full form
  const groups = a.includes('::') ? [...first, ...new Array<string>(Math.max(0, 4 - first.length)).fill('0')] : first;
  if (groups.length < 4 || groups.slice(0, 4).some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return a; // not an address we understand: count it as is
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/**
 * Wrong passwords per name typed at login. One source can only try a few a minute, and too few to lock the name for everybody else; from all sources
 * together a name takes `perName` in 15 minutes. The text typed is what counts, not the account it belongs to: otherwise a locked address would tell
 * which name it belongs to. The source is kept for one minute (the privacy policy says so)
 */
export class PasswordGuard {
  private bySource: KeyedWindow;
  private byName: KeyedWindow;

  constructor(perSource = 3, perName = 50, now: () => number = Date.now) {
    this.bySource = new KeyedWindow(perSource, 60_000, now);
    this.byName = new KeyedWindow(perName, 15 * 60_000, now);
    this.limits = [perSource, perName];
  }
  private readonly limits: [number, number];

  private static keys(source: string, who: string): [string, string] {
    const name = who.trim().toLowerCase().slice(0, 254);
    return [`${source}|${name}`, name];
  }

  locked(source: string, who: string): boolean {
    const [s, n] = PasswordGuard.keys(source, who);
    return this.bySource.count(s) >= this.limits[0] || this.byName.count(n) >= this.limits[1];
  }

  wrong(source: string, who: string): void {
    const [s, n] = PasswordGuard.keys(source, who);
    this.bySource.add(s);
    this.byName.add(n);
  }

  /** The owner is in: forget the wrong tries */
  right(source: string, who: string): void {
    const [s, n] = PasswordGuard.keys(source, who);
    this.bySource.clear(s);
    this.byName.clear(n);
  }
}

/**
 * Events per key within a time window (a sliding window). Old keys are dropped as new ones arrive, so a flood of made-up keys
 * (one per address) cannot make the memory grow without limit
 */
export class KeyedWindow {
  private times = new Map<string, number[]>();

  constructor(
    private max: number,
    private windowMs = 60_000,
    private now: () => number = Date.now,
    private maxKeys = 20_000,
  ) {}

  private recent(key: string): number[] {
    const t = this.now();
    return (this.times.get(key) ?? []).filter((x) => t - x < this.windowMs);
  }

  /** How many events the key has in the window */
  count(key: string): number {
    return this.recent(key).length;
  }

  /** Record one event (whether or not it is allowed). Past the limit nothing more is kept, so a flood does not make each check slower */
  add(key: string): void {
    const l = this.recent(key);
    if (l.length <= this.max) l.push(this.now());
    this.times.set(key, l);
    if (this.times.size > this.maxKeys) this.sweep();
  }

  /** If one more is allowed, count it and return true. False once the limit is reached */
  take(key: string): boolean {
    if (this.count(key) >= this.max) return false;
    this.add(key);
    return true;
  }

  /** Forget a key (e.g. after a successful login) */
  clear(key: string): void {
    this.times.delete(key);
  }

  /** Drop every key with no event left in the window. If that is not enough, drop the oldest keys */
  sweep(): void {
    const t = this.now();
    for (const [k, v] of this.times) if (!v.some((x) => t - x < this.windowMs)) this.times.delete(k);
    for (const k of this.times.keys()) {
      if (this.times.size <= this.maxKeys) break;
      this.times.delete(k);
    }
  }

  get size(): number {
    return this.times.size;
  }
}
