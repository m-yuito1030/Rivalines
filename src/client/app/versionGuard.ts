/**
 * Version check and forced reload (R-53, docs/design/v3/K-app-shell.md 2).
 * The page compares the signature it was built with (`__BUILD_ID__`) with the one of the page being served now (`build.json`, never cached),
 * and reloads itself when they differ, so a page left open (or a home-screen app) never keeps running an old build.
 * Not a cryptographic signature: it only tells that the files being served are different.
 */

/** Reloads with the same target before giving up and leaving it to the player (provisional) */
export const MAX_RELOADS = 2;
/** How long the page must have been in the background before coming back checks again (provisional) */
export const HIDDEN_MS = 5 * 60_000;
/** How often the page checks while it is open and in front */
export const PERIOD_MS = 5 * 60_000;
/** The countdown before a reload while playing (provisional) */
export const COUNTDOWN_S = 3;
/** The sessionStorage key of the reload limit (the portal uses its own key) */
export const LIMIT_KEY = 'rivalines-build-reload';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** What the guard needs from the browser (replaced in the tests) */
export interface GuardEnv {
  /** The signature of this page. `dev` never compares */
  current: string;
  /** The signature being served now; null when it cannot be read (no network, maintenance, an old server without the file, broken JSON) */
  served(): Promise<{ build: string; version?: string } | null>;
  storage: Store;
  href(): string;
  replace(url: string): void;
}

/** Read build.json. Any failure is "unknown": the page then does nothing, so a mistake can never make it reload again and again */
export async function fetchBuild(url: string): Promise<{ build: string; version?: string } | null> {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) return null;
    const j = (await r.json()) as { build?: unknown; version?: unknown };
    if (typeof j?.build !== 'string' || !j.build) return null;
    return { build: j.build, version: typeof j.version === 'string' ? j.version : undefined };
  } catch {
    return null;
  }
}

/** The address to reload to: `v=<signature>` so a stored old page is not reused. Other values (such as `src`) stay; only a previous `v` is replaced */
export function reloadUrl(href: string, build: string): string {
  const u = new URL(href);
  u.searchParams.set('v', build);
  return u.toString();
}

/**
 * Reload toward `target`, at most MAX_RELOADS times for the same target (kept for the tab in sessionStorage).
 * Returns false when the limit is reached: the caller then shows the bar and leaves it to the player.
 * `record` is the name the limit is counted under (by default the target itself).
 */
export function reloadToward(env: Pick<GuardEnv, 'storage' | 'href' | 'replace'>, target: string, key = LIMIT_KEY, record = target): boolean {
  let rec: { target?: string; count?: number } = {};
  try {
    rec = JSON.parse(env.storage.getItem(key) ?? '{}') ?? {};
  } catch {
    rec = {};
  }
  const count = rec.target === record ? (rec.count ?? 0) : 0;
  if (count >= MAX_RELOADS) return false;
  try {
    env.storage.setItem(key, JSON.stringify({ target: record, count: count + 1 }));
  } catch {
    // storage blocked: without a record there is no limit, so do not reload on our own
    return false;
  }
  env.replace(reloadUrl(env.href(), target));
  return true;
}

export type Verdict = { kind: 'same' } | { kind: 'unknown' } | { kind: 'differs'; build: string; version?: string };

/** Compare this page with the one being served. Reaching the target clears the reload limit */
export async function compare(env: GuardEnv, key = LIMIT_KEY): Promise<Verdict> {
  if (!env.current || env.current === 'dev') return { kind: 'unknown' };
  const s = await env.served();
  if (!s) return { kind: 'unknown' };
  if (s.build === env.current) {
    try {
      // Only a record of reaching this signature is cleared (a record of stale files stays, so those reloads stay limited)
      if ((JSON.parse(env.storage.getItem(key) ?? '{}') as { target?: string } | null)?.target === s.build) env.storage.removeItem(key);
    } catch {
      /* nothing to clear */
    }
    return { kind: 'same' };
  }
  return { kind: 'differs', build: s.build, version: s.version };
}

/** Whether coming back from the background should check: only after HIDDEN_MS or more */
export const longAway = (hiddenAt: number | null, now: number): boolean => hiddenAt !== null && now - hiddenAt >= HIDDEN_MS;

/** What the guard shows (the game screen passes its own) */
export interface GuardUi {
  /** Before a reload on opening or coming back */
  loading(): void;
  /** While playing: a countdown of COUNTDOWN_S seconds, then `done` */
  countdown(done: () => void): void;
  /** The limit was reached: the bar, left to the player */
  stuck(version: string): void;
}

/**
 * The checks of one page. `check('open' | 'resume')` reloads at once, `check('playing')` counts down first.
 * Returns true when a reload has started (or is about to).
 */
export function createGuard(env: GuardEnv, ui: GuardUi, key = LIMIT_KEY) {
  let busy = false;
  let gaveUp = false;
  const act = (v: Extract<Verdict, { kind: 'differs' }>, mode: 'open' | 'resume' | 'playing'): boolean => {
    const go = () => {
      if (!reloadToward(env, v.build, key)) {
        gaveUp = true;
        ui.stuck(v.version ?? v.build.split('+')[0]);
      }
    };
    if (mode === 'playing') {
      busy = true;
      ui.countdown(go);
      return true;
    }
    if (gaveUp) return false;
    ui.loading();
    go();
    return !gaveUp;
  };
  return {
    async check(mode: 'open' | 'resume' | 'playing'): Promise<boolean> {
      if (busy || gaveUp) return busy;
      const v = await compare(env, key);
      return v.kind === 'differs' ? act(v, mode) : false;
    },
    /** After a reconnect the page always reloads: toward the served signature when it differs, otherwise as before */
    async beforeReconnectReload(plainReload: () => void): Promise<void> {
      const v = await compare(env, key);
      if (v.kind === 'differs' && reloadToward(env, v.build, key)) return;
      plainReload();
    },
    /**
     * On entering a world: only when the server's version differs from this page's is build.json read,
     * and only a different build.json reloads (while an update is under way the server can be newer or older than the page; reloading would not help then).
     */
    async onServerVersion(serverVersion: string | undefined, pageVersion: string): Promise<boolean> {
      if (!serverVersion || serverVersion === pageVersion) return false;
      const v = await compare(env, key);
      return v.kind === 'differs' ? act(v, 'open') : false;
    },
    /** A stale page could not read a file that is gone: reload toward the served signature, under the same limit */
    async onStaleFiles(): Promise<void> {
      // Not compare(): a match must not clear the record here, or a page that keeps failing would reload forever
      // When the served page is the same as this one (or unknown), the limit is counted under its own name, which a matching signature does not clear
      const s = env.current && env.current !== 'dev' ? await env.served() : null;
      const newer = !!s && s.build !== env.current;
      const target = newer ? s.build : env.current;
      if (!reloadToward(env, target, key, newer ? target : target + '#stale')) {
        gaveUp = true;
        ui.stuck(s?.version ?? target.split('+')[0]);
      }
    },
  };
}

export type Guard = ReturnType<typeof createGuard>;
