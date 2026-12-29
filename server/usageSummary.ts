/**
 * The figures of the operator's first screen and of the morning message: the last seven full days against the seven before,
 * and how far the accounts of each sign-up week got. Pure functions over the usage record (no names, nothing per account).
 */
import { dayKey, type Usage } from './usage';

type Days = ReturnType<Usage['daily']>;
export type Signup = ReturnType<Usage['signups']>[number];

const DAY = 86_400_000;
const JST = 9 * 3600_000;
const WEEKS = 4;

export interface Totals {
  signups: number;
  /** Accounts that played, averaged over the days */
  playersPerDay: number;
  playSec: number;
  visits: number;
  registerOpens: number;
}

export interface Reach {
  signups: number;
  stops: number;
  routes: number;
  /** Came back on a later day */
  returned: number;
  /** Signed up before today: only these have had a later day to come back on */
  canReturn: number;
}

const reachOf = (list: Signup[], today: string): Reach => ({
  signups: list.length,
  // A route needs stops, so an account with a route has got past the stop step as well
  stops: list.filter((p) => p.firstStopAt || p.firstRouteAt).length,
  routes: list.filter((p) => p.firstRouteAt).length,
  returned: list.filter((p) => p.returnedAt).length,
  canReturn: list.filter((p) => dayKey(p.signedAt) < today).length,
});

/** `n` dates in a row, oldest first, the last being `endAgo` days before now */
const dates = (now: number, n: number, endAgo: number): string[] => Array.from({ length: n }, (_, i) => dayKey(now - (endAgo + n - 1 - i) * DAY));

export function dashboard(days: Days, signups: Signup[], now: number) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const today = dayKey(now);
  const recordedFrom = days[0]?.date ?? null;
  const week = dates(now, 7, 1);
  const before = dates(now, 7, 8);
  const totals = (keys: string[]): Totals => {
    const sum = (k: 'signups' | 'players' | 'playSec' | 'visits' | 'registerOpens') => keys.reduce((n, d) => n + (byDate.get(d)?.[k] ?? 0), 0);
    return { signups: sum('signups'), playersPerDay: sum('players') / keys.length, playSec: sum('playSec'), visits: sum('visits'), registerOpens: sum('registerOpens') };
  };
  /** A day before the record began is unknown (null), not zero */
  const players = (date: string): number | null => (recordedFrom && date >= recordedFrom ? (byDate.get(date)?.players ?? 0) : null);
  const t = byDate.get(today);

  // Weeks start on Monday (Japan time). The newest one is the week in progress
  const sinceMonday = (new Date(now + JST).getUTCDay() + 6) % 7;
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const from = dayKey(now - (sinceMonday + i * 7) * DAY);
    const to = i ? dayKey(now - (sinceMonday + i * 7 - 6) * DAY) : today;
    const inWeek = signups.filter((p) => dayKey(p.signedAt) >= from && dayKey(p.signedAt) <= to);
    return { from, to, ...reachOf(inWeek, today) };
  });
  const from = weeks[WEEKS - 1].from;
  const seen = days.filter((d) => d.date >= from);
  return {
    recordedFrom,
    today: { signups: t?.signups ?? 0, players: t?.players ?? 0, visits: t?.visits ?? 0, registerOpens: t?.registerOpens ?? 0 },
    week: { from: week[0], to: week[6], ...totals(week) },
    /** Null while the record does not reach back that far: a comparison would be against days nobody counted */
    before: recordedFrom && recordedFrom <= before[0] ? { from: before[0], to: before[6], ...totals(before) } : null,
    perDay: week.map((date, i) => ({ date, players: players(date), before: players(before[i]) })),
    reach: {
      from,
      visits: seen.reduce((n, d) => n + d.visits, 0),
      registerOpens: seen.reduce((n, d) => n + d.registerOpens, 0),
      ...reachOf(
        signups.filter((p) => dayKey(p.signedAt) >= from),
        today,
      ),
    },
    weeks,
  };
}

const WEEKDAYS = '日月火水木金土';
const weekday = (date: string): string => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
const duration = (sec: number): string => {
  const min = Math.round(sec / 60);
  return min >= 60 ? `${Math.floor(min / 60)}時間${min % 60}分` : `${min}分`;
};

/** The one thing worth a look about a day, or null when nothing stands out */
function concern(d: Days[number], reach: Reach, lastWeek: number | null): string | null {
  const idle = reach.signups - reach.stops;
  if (idle > 0 && idle * 2 >= reach.signups) return `登録した${reach.signups}人のうち${idle}人が、まだ駅・停留所を作っていません。`;
  if (d.registerOpens >= 3 && d.signups * 2 <= d.registerOpens) return `登録画面は${d.registerOpens}回開かれましたが、登録した人は${d.signups}人でした。`;
  if (d.visits >= 10 && !d.signups) return `ページは${d.visits}回開かれましたが、新しい登録はありませんでした。`;
  if (lastWeek !== null && lastWeek >= 4 && d.players * 2 <= lastWeek) return `遊んだ人が、先週の${weekday(d.date)}曜日の半分以下でした。`;
  return null;
}

/** The morning message: the whole of yesterday, next to the same weekday a week earlier */
export function morningText(days: Days, signups: Signup[], now: number): string {
  const date = dayKey(now - DAY);
  const lastDate = dayKey(now - 8 * DAY);
  const title = `**${Number(date.slice(5, 7))}月${Number(date.slice(8))}日(${weekday(date)})のまとめ**`;
  const d = days.find((x) => x.date === date);
  if (!d) return `${title}\nこの日の記録はありません。`;
  const lastWeek = days[0].date <= lastDate ? (days.find((x) => x.date === lastDate)?.players ?? 0) : null;
  const reach = reachOf(
    signups.filter((p) => dayKey(p.signedAt) === date),
    dayKey(now),
  );
  const note = concern(d, reach, lastWeek);
  return [
    title,
    `遊んだ人 ${d.players}人${lastWeek === null ? '' : `(先週の${weekday(date)}曜日は${lastWeek}人)`}`,
    `新規登録 ${d.signups}人${reach.signups ? `、そのうち駅・停留所を作った人 ${reach.stops}人` : ''}`,
    `プレイ時間の合計 ${duration(d.playSec)}`,
    `ページが開かれた回数 ${d.visits}回、登録画面が開かれた回数 ${d.registerOpens}回`,
    ...(note ? ['', '**気になる点**', note] : []),
  ].join('\n');
}
