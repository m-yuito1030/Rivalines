/**
 * A short usage message to the operator's Discord every few minutes: today's totals, and how much they grew in the last ten minutes.
 * Text only (the daily CSV report stays in usageReport.ts). Only totals leave the server: no names, no per-account figures.
 */
import { discordSender, type Send } from './alerts';
import { isDiscordWebhook } from './usageReport';
import type { Usage } from './usage';

type Day = ReturnType<Usage['daily']>[number];

const LABELS = ['開いた', '登録画面', '登録', '最初の駅', '最初の路線', 'また来た', '遊んだ人'] as const;
const figures = (d: Day): number[] => [d.visits, d.registerOpens, d.signups, d.firstStops, d.firstRoutes, d.returns, d.players];

export interface Snapshot {
  at: number;
  date: string;
  values: number[];
  playMin: number;
}

export const snapshotOf = (d: Day, at: number): Snapshot => ({ at, date: d.date, values: figures(d), playMin: Math.round(d.playSec / 60) });

const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);

/** The message. `before` is an earlier snapshot of the same day, or undefined (just started, or the day changed) */
export function pulseText(now: Snapshot, before: Snapshot | undefined, online: number, watching: number, at: Date): string {
  const jst = new Date(at.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
  const total = now.values.map((v, i) => `${LABELS[i]} ${v}`).join(' / ');
  const lines = [`利用状況(日本時間 ${jst})`, `今日の合計: ${total} / 遊んだ時間 ${now.playMin}分`];
  if (before && before.date === now.date) {
    const min = Math.max(1, Math.round((now.at - before.at) / 60_000));
    const diff = now.values.map((v, i) => `${LABELS[i]} ${signed(v - before.values[i])}`).join(' / ');
    lines.push(`直近${min}分の増減: ${diff} / 遊んだ時間 ${signed(now.playMin - before.playMin)}分`);
  } else lines.push('直近の増減: 計測中(次回から出ます)');
  lines.push(`いま: 遊んでいる ${online}人 / 観戦 ${watching}人`);
  return lines.join('\n');
}

/**
 * Start posting every `everyMs` (5 minutes). The change is measured against the snapshot about `windowMs` (10 minutes) ago.
 * Does nothing without a valid address or when the record is off (the follower world).
 */
export function startUsagePulse(
  usage: Usage,
  url: string | undefined,
  now: () => { online: number; watching: number },
  opts: { everyMs?: number; windowMs?: number; send?: Send; clock?: () => number } = {},
): ReturnType<typeof setInterval> | null {
  if (!usage.enabled || !url) return null;
  if (!isDiscordWebhook(url)) return null;
  const everyMs = opts.everyMs ?? 5 * 60_000;
  const windowMs = opts.windowMs ?? 10 * 60_000;
  const send = opts.send ?? discordSender(url);
  const clock = opts.clock ?? Date.now;
  let history: Snapshot[] = [];
  const t = setInterval(() => {
    const at = clock();
    const days = usage.daily();
    const today = days[days.length - 1];
    if (!today) return;
    const snap = snapshotOf(today, at);
    history = history.filter((s) => at - s.at <= windowMs + everyMs / 2 && s.date === snap.date);
    const before = history[0];
    history.push(snap);
    const { online, watching } = now();
    void send(pulseText(snap, before, online, watching, new Date(at)));
  }, everyMs);
  t.unref();
  return t;
}
