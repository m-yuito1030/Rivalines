import { tr } from '../i18n';
import type { ServicePlan } from '../../shared/protocol';
import { yen } from '../../shared/sim/economy/economy';

/** Small helpers that both timetable screens (simple and detailed) use */
export const esc = (s: string) => s.replace(/[&<>"'`]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' })[c]!);
export const two = (n: number) => String(n).padStart(2, '0');
export const clock = (min: number) => `${((Math.floor(Math.round(min) / 60) % 24) + 24) % 24}:${two(((Math.round(min) % 60) + 60) % 60)}`;
export const field = (min: number) => `${two(Math.floor(min / 60) % 24)}:${two(min % 60)}`;
export const minutes = (v: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** What a timetable that needs `need` vehicles takes: how many are missing and have to be bought, in words, and why it cannot be done ('' if it can) */
export function fleetFor(p: ServicePlan, need: number): { short: number; buy: number; lines: string[]; bad: string } {
  const short = Math.max(0, need - p.have);
  const buy = Math.max(0, short - p.stock);
  const bad = buy > 0 && p.blocked ? p.blocked : '';
  const lines: string[] = [];
  if (!bad && short > buy) lines.push(tr('車両基地に置いてある{n}台を使います。', { n: short - buy }));
  if (!bad && buy > 0) lines.push(tr('追加する{n}台の購入費：{price}', { n: buy, price: yen(buy * p.price) }));
  if (need < p.have) lines.push(tr('余る{n}台は、車両基地で待機します。', { n: p.have - need }));
  return { short, buy, lines, bad };
}
