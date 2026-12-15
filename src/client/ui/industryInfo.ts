import { tr } from '../i18n';
import type { Stop } from '../../shared/sim/network/transit';
import type { Town } from '../../shared/world/town';
import { CARGO_KEYS, CARGO_NAMES, INDUSTRY_SPECS } from '../../shared/sim/industry/config';
import { stopAccepts } from '../../shared/sim/industry/industries';
import type { IndustryView } from '../../shared/sim/industry/types';
import { industryStatus } from '../app/industryLabels';

/** The industry lines of a stop's info panel: industries nearby, cargo waiting, and the cargo it takes. Empty when there is nothing */
export function stopIndustryHtml(s: Stop, list: IndustryView[], town: Town | undefined): string {
  const byId = new Map(list.map((i) => [i.id, i]));
  const near = (s.inds ?? []).map((id) => byId.get(id)).filter((i): i is IndustryView => !!i);
  const takes = stopAccepts(s, (id) => byId.get(id)?.kind, town);
  const waiting = CARGO_KEYS.filter((k) => (s.cargo?.[k] ?? 0) >= 1);
  if (!near.length && !takes.size && !waiting.length) return '';
  let h = '';
  if (near.length)
    h += `<div class="im">${tr('近くの産業:')} ${near.map((i) => tr('{name}({status})', { name: tr(INDUSTRY_SPECS[i.kind].name), status: industryStatus(i) })).join(tr('、'))}</div>`;
  h += `<div class="im">${tr('貨物の待ち:')} ${
    waiting.length ? waiting.map((k) => tr('{cargo} {n}トン', { cargo: tr(CARGO_NAMES[k]), n: Math.floor(s.cargo?.[k] ?? 0) })).join(tr('、')) : tr('なし')
  }</div>`;
  if (takes.size) h += `<div class="im">${tr('受けとる貨物:')} ${[...takes].map((k) => tr(CARGO_NAMES[k])).join(tr('、'))}</div>`;
  return h;
}
