/**
 * Posts the daily usage totals to the operator's Discord channel through a webhook, as a CSV file a spreadsheet can open.
 *
 * Only the daily totals leave the server (see Usage.daily): no account names, no per-account figures. The webhook address is a secret
 * (anyone who has it can post to the channel), so it comes from the environment and is never logged.
 */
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

const line = (d: Days[number]): string =>
  `開いた ${d.visits} → 登録画面 ${d.registerOpens} → 登録 ${d.signups} → 最初の駅 ${d.firstStops} → 最初の路線 ${d.firstRoutes}(また来た ${d.returns}人)\n遊んだ ${d.players}人(${Math.round(d.playSec / 60)}分) / 同時に最大 ${d.peakOnline}人 / 観戦は最大 ${d.peakWatch}人`;

const sourcesLine = (d: Days[number]): string => {
  const list = Object.entries(d.sources).sort(([, x], [, y]) => y - x);
  return list.length ? `来た場所: ${list.map(([t, n]) => `${t} ${n}`).join(' / ')}` : '来た場所: まだ記録がありません';
};

/** The message text: today and yesterday in a few lines (the files have the rest) */
export function usageText(days: Days, now: Date): string {
  const t = days[days.length - 1];
  const at = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
  if (!t) return `利用状況(日本時間 ${at} 現在): まだ記録がありません`;
  const y = days.length > 1 ? days[days.length - 2] : undefined;
  return [`利用状況(日本時間 ${at} 現在)`, `今日(${t.date})`, line(t), sourcesLine(t), ...(y ? [`昨日(${y.date})`, line(y)] : [])].join('\n');
}

export type Post = (url: string, init: { method: string; body: FormData; signal: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

/** Send one report. Returns whether Discord accepted it */
export async function sendUsageReport(usage: Usage, url: string, post: Post = fetch as unknown as Post, now = new Date()): Promise<boolean> {
  const days = usage.daily();
  const form = new FormData();
  form.set('payload_json', JSON.stringify({ content: usageText(days, now), allowed_mentions: { parse: [] } }));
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

/** The hour (Japan time) at which the day's report is sent */
const REPORT_HOUR = 22;

/** Start sending once a day, at 22:00 Japan time. Does nothing without a valid address or when the record is off (the follower world) */
export function startUsageReport(usage: Usage, url: string | undefined, checkEveryMs = 60_000, now: () => Date = () => new Date()): ReturnType<typeof setInterval> | null {
  if (!usage.enabled || !url) return null;
  if (!isDiscordWebhook(url)) {
    console.warn('[usage] USAGE_WEBHOOK_URL が Discord の Webhook の形ではないので、送りません');
    return null;
  }
  let sentDay = '';
  const t = setInterval(() => {
    const jst = new Date(now().getTime() + 9 * 3600_000);
    const day = jst.toISOString().slice(0, 10);
    if (jst.getUTCHours() >= REPORT_HOUR && sentDay !== day) {
      sentDay = day;
      void sendUsageReport(usage, url, undefined, now());
    }
  }, checkEveryMs);
  t.unref();
  console.log(`[usage] 毎日 ${REPORT_HOUR}時(日本時間)に、利用の合計を Discord へ送ります`);
  return t;
}
