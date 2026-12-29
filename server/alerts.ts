/**
 * Short notices to the operator's Discord channel (the same webhook as the usage report): "something is wrong" and "it is fine again".
 *
 * A problem is announced once, not on every check: it is announced again only after `cooldownMs` if it is still there, and when it goes away a
 * "recovered" notice is sent. Nothing in a notice says who (no names, no addresses). The webhook address is a secret and is never logged.
 */
import { isDiscordWebhook } from './usageReport';

export type Send = (text: string) => Promise<boolean>;

/** A sender that posts plain text to a Discord webhook. Returns false (and logs only the kind of failure) when it cannot */
export function discordSender(url: string, post: typeof fetch = fetch): Send {
  return async (text) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    try {
      const r = await post(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),
        signal: ctl.signal,
      });
      if (!r.ok) console.warn(`[alert] Discord への送信が断られました(${r.status})`);
      return r.ok;
    } catch (e) {
      console.warn('[alert] Discord への送信に失敗:', (e as Error).name);
      return false;
    } finally {
      clearTimeout(timer);
    }
  };
}

export class Alerts {
  /** Problems announced and not yet recovered: when each was last announced */
  private active = new Map<string, number>();

  constructor(
    private readonly send: Send | null,
    private readonly cooldownMs = 3 * 3600_000,
  ) {}

  /** Make one from the webhook address (null = off: an empty or wrongly formed address sends nothing) */
  static fromUrl(url: string | undefined): Alerts {
    if (!url) return new Alerts(null);
    if (!isDiscordWebhook(url)) {
      console.warn('[alert] USAGE_WEBHOOK_URL が Discord の Webhook の形ではないので、知らせは送りません');
      return new Alerts(null);
    }
    return new Alerts(discordSender(url));
  }

  get enabled(): boolean {
    return this.send !== null;
  }

  /** A problem exists. Announced the first time, and again after the cooldown if it is still there */
  raise(key: string, text: string, now = Date.now()): void {
    const last = this.active.get(key);
    if (last !== undefined && now - last < this.cooldownMs) return;
    this.active.set(key, now);
    void this.send?.(`【知らせ】${text}`);
  }

  /** The problem is gone. Announced only if it had been announced */
  clear(key: string, text: string): void {
    if (!this.active.delete(key)) return;
    void this.send?.(`【回復】${text}`);
  }

  /** A one-off notice (for example, that the server started) */
  notice(text: string): void {
    void this.send?.(`【お知らせ】${text}`);
  }
}

/**
 * A notice about something that can happen many times in a row (sign-ups, reports). The first is sent at once; those that follow within
 * `quietMs` are put together into one, so that a rush does not flood the channel.
 */
export function gathered(send: (count: number) => void, quietMs = 10 * 60_000): () => void {
  let waiting = 0;
  let quiet = false;
  const flush = () => {
    quiet = waiting > 0;
    if (!quiet) return;
    const n = waiting;
    waiting = 0;
    setTimeout(flush, quietMs).unref();
    send(n);
  };
  return () => {
    waiting++;
    if (!quiet) flush();
  };
}
