/**
 * Posts the daily usage totals to the operator's Discord channel through a webhook, as a CSV file a spreadsheet can open.
 *
 * Only the daily totals leave the server (see Usage.daily): no account names, no per-account figures. The webhook address is a secret
 * (anyone who has it can post to the channel), so it comes from the environment and is never logged.
 */
import type { DatabaseSync } from 'node:sqlite';
import { getMeta, setMeta } from './sqlite';
import { morningText } from './usageSummary';
import type { Usage } from './usage';

/** Only real Discord webhook addresses are accepted */
export const isDiscordWebhook = (url: string): boolean => /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url);

const HEAD = [
  '日付',
  'ページを開いた回数',
  '登録画面を開いた回数',
  '登録した人数',
  '最初の駅を作った人数',
  '最初の路線を作った人数',
  '遊んだ人数',
  'また来た人数',
  '同時に遊んだ最大人数',
  '同時に見た最大人数',
  '遊んだ時間(分)',
];

type Days = ReturnType<Usage['daily']>;
/** A file starts with a byte order mark so Excel reads the Japanese header as UTF-8 */
const sheet = (head: string[], rows: (string | number)[][]): string => `\uFEFF${[head.join(','), ...rows.map((r) => r.join(','))].join('\r\n')}\r\n`;

/** The daily totals as CSV, one row a day */
export function usageCsv(days: Days): string {
  return sheet(
    HEAD,
    days.map((d) => [d.date, d.visits, d.registerOpens, d.signups, d.firstStops, d.firstRoutes, d.players, d.returns, d.peakOnline, d.peakWatch, Math.round(d.playSec / 60)]),
  );
}

/** Page opens by where they came from, one row per day and source */
export function sourcesCsv(days: Days): string {
  return sheet(
    ['日付', '来た場所', 'ページを開いた回数'],
    days.flatMap((d) =>
      Object.entries(d.sources)
        .sort(([, x], [, y]) => y - x)
        .map(([tag, n]) => [d.date, tag, n]),
    ),
  );
}

/** Page opens and the most players at once, by hour (hours with nothing are left out) */
export function hoursCsv(days: Days): string {
  return sheet(
    ['日付', '時(日本時間)', 'ページを開いた回数', '同時に遊んだ最大人数'],
    days.flatMap((d) => d.hourVisits.flatMap((v, h) => (v || d.hourPeak[h] ? [[d.date, h, v, d.hourPeak[h]]] : []))),
  );
}

export type Post = (url: string, init: { method: string; body: FormData; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

/** Send one report. Returns whether Discord accepted it */
export async function sendUsageReport(usage: Usage, url: string, post: Post = fetch as unknown as Post, now = new Date()): Promise<boolean> {
  const days = usage.daily();
  const form = new FormData();
  form.set('payload_json', JSON.stringify({ content: morningText(days, usage.signups(), now.getTime()), allowed_mentions: { parse: [] } }));
  const csv = (text: string) => new Blob([text], { type: 'text/csv; charset=utf-8' });
  form.set('files[0]', csv(usageCsv(days)), 'usage.csv');
  form.set('files[1]', csv(sourcesCsv(days)), 'sources.csv');
  form.set('files[2]', csv(hoursCsv(days)), 'hours.csv');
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

/** The hour (Japan time) from which the day's report is sent. It covers the whole of the day before */
const REPORT_HOUR = 8;
/** Tries a day (one a minute) when Discord does not accept it */
const MAX_TRIES = 10;

/**
 * Start sending once a day, from 8:00 Japan time. Does nothing without a valid address or when the record is off (the follower world).
 * META.USAGE_REPORT_SENT_DAY keeps the last day sent, so that a restart during the day does not send the report again.
 */
/** The META key of the last day the report was sent (YYYY-MM-DD, Japan time) */
export const SENT_DAY = 'USAGE_REPORT_SENT_DAY';

export function startUsageReport(
  usage: Usage,
  url: string | undefined,
  db: DatabaseSync | null,
  checkEveryMs = 60_000,
  now: () => Date = () => new Date(),
  post?: Post,
): ReturnType<typeof setInterval> | null {
  if (!url) return null;
  if (!isDiscordWebhook(url)) {
    console.warn('[usage] USAGE_WEBHOOK_URL が Discord の Webhook の形ではないので、送りません');
    return null;
  }
  let sentDay = '';
  try {
    sentDay = (db && getMeta(db, SENT_DAY)) || '';
  } catch (e) {
    console.warn('[usage] 送信した日を読めません:', (e as Error).message);
  }
  let sending = false;
  let tries = { day: '', n: 0 };
  const check = async () => {
    const at = now();
    const jst = new Date(at.getTime() + 9 * 3600_000);
    const day = jst.toISOString().slice(0, 10);
    if (sending || jst.getUTCHours() < REPORT_HOUR || sentDay === day) return;
    if (tries.day !== day) tries = { day, n: 0 };
    if (tries.n >= MAX_TRIES) return;
    tries.n++;
    sending = true;
    const ok = await sendUsageReport(usage, url, post, at);
    sending = false;
    if (!ok) return;
    sentDay = day;
    try {
      if (db) setMeta(db, SENT_DAY, day);
    } catch (e) {
      console.warn('[usage] 送信した日を保存できません:', (e as Error).message);
    }
  };
  const t = setInterval(() => void check(), checkEveryMs);
  t.unref();
  console.log(`[usage] 毎日 ${REPORT_HOUR}時(日本時間)に、前の日の利用の合計を Discord へ送ります`);
  return t;
}
