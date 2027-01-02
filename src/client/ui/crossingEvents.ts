import { tr } from '../i18n';
import type { CompanyEvent } from '../../shared/protocol/events';
import { DAY_TICKS } from '../../shared/sim/network/types';
import type { Notice } from './shell/notice';
import { registerEventText } from './shell/registry';

type Accident = Extract<CompanyEvent, { kind: 'crossingAccident' }>;

/** The notice of a crossing accident, for the train's side or the bus's side (I-crossing-passengers.md 4.2). Pressing it goes to the crossing */
export function crossingAccidentNotice(ev: Accident): Notice {
  const company = ev.counterpartName;
  const lines: string[] = [];
  if (ev.role === 'train') {
    lines.push(tr('踏切で、自社の電車が{company}のバスと衝突しました。', { company }));
    lines.push(tr('電車は約{h}時間、その場で止まります。', { h: Math.max(1, Math.round((ev.haltTicks / DAY_TICKS) * 24)) }));
  } else {
    lines.push(tr('踏切で、{company}の電車と自社のバスが衝突し、バスを{n}台失いました。', { company, n: ev.lostBuses }));
    if (ev.lostPassengers > 0) lines.push(tr('乗っていた乗客{p}人の運賃は入りません。', { p: ev.lostPassengers.toLocaleString() }));
    if (ev.lostFreight > 0) lines.push(tr('積んでいた貨物{f}トンは届きません。', { f: ev.lostFreight.toLocaleString() }));
  }
  return {
    key: `crossing-accident:${ev.tick}:${ev.crossing.x},${ev.crossing.y}:${ev.role}`,
    title: tr('踏切事故'),
    body: lines.join('\n'),
    level: 'warn',
    action: { label: tr('この場所へ移動'), go: { kind: 'tile', x: ev.crossing.x, y: ev.crossing.y } },
  };
}

/** main.ts, once */
export function registerCrossingEventTexts(): void {
  registerEventText('crossingAccident', (ev) => crossingAccidentNotice(ev as Accident));
}
