/**
 * Posts the daily usage totals to the operator's Discord channel through a webhook, as a CSV file a spreadsheet can open.
 *
 * Only the daily totals leave the server (see Usage.daily): no account names, no per-account figures. The webhook address is a secret
 * (anyone who has it can post to the channel), so it comes from the environment and is never logged.
 */
import type { Usage } from './usage';

/** Only real Discord webhook addresses are accepted */
export const isDiscordWebhook = (url: string): boolean => /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url);

const HEAD = ['日付', 'ページを開いた回数', '登録画面を開いた回数', '登録した人数', '最初の駅を作った人数', '遊んだ人数', '遊んだ時間(分)'];

/** The daily totals as CSV. It starts with a byte order mark so Excel reads the Japanese header as UTF-8 */
export function usageCsv(days: ReturnType<Usage['daily']>): string {
  const rows = days.map((d) => [d.date, d.visits, d.registerOpens, d.signups, d.firstStops, d.players, Math.round(d.playSec / 60)].join(','));
  return `﻿${[HEAD.join(','), ...rows].join('\r\n')}\r\n`;
}

/** The message text: today's row in a few words (the file has the rest) */
export function usageText(days: ReturnType<Usage['daily']>, now: Date): string {
  const t = days[days.length - 1];
  const at = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
  if (!t) return `利用状況(日本時間 ${at} 現在): まだ記録がありません`;
  return `利用状況(日本時間 ${at} 現在)\n今日: ページを開いた ${t.visits}回 / 登録画面 ${t.registerOpens}回 / 登録 ${t.signups}人 / 最初の駅 ${t.firstStops}人 / 遊んだ ${t.players}人(${Math.round(t.playSec / 60)}分)`;
}

export type Post = (url: string, init: { method: string; body: FormData; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

/** Send one report. Returns whether Discord accepted it */
export async function sendUsageReport(usage: Usage, url: string, post: Post = fetch as unknown as Post, now = new Date()): Promise<boolean> {
  const days = usage.daily();
  const form = new FormData();
  form.set('payload_json', JSON.stringify({ content: usageText(days, now), allowed_mentions: { parse: [] } }));
  form.set('files[0]', new Blob([usageCsv(days)], { type: 'text/csv; charset=utf-8' }), 'usage.csv');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const r = await post(url, { method: 'POST', body: form, signal: ctl.signal });
    if (!r.ok) console.warn(`[usage] Discord への送信が断られました(${r.status})`);
    return r.ok;
  } catch (e) {
    console.warn('[usage] Discord への送信に失敗:', (e as Error).name);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Start sending every `everyMs`. Does nothing without a valid address or when the record is off (the follower world) */
export function startUsageReport(usage: Usage, url: string | undefined, everyMs = 10 * 60_000): ReturnType<typeof setInterval> | null {
  if (!usage.enabled || !url) return null;
  if (!isDiscordWebhook(url)) {
    console.warn('[usage] USAGE_WEBHOOK_URL が Discord の Webhook の形ではないので、送りません');
    return null;
  }
  const t = setInterval(() => void sendUsageReport(usage, url), everyMs);
  t.unref();
  console.log(`[usage] ${Math.round(everyMs / 60_000)}分ごとに、利用の合計を Discord へ送ります`);
  return t;
}
