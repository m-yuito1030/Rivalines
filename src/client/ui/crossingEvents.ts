import { tr } from '../i18n';
import type { CompanyEvent, DelayReason } from '../../shared/protocol/events';
import type { Transit } from '../../shared/sim/network/transit';
import { DAY_TICKS } from '../../shared/sim/network/types';
import type { Notice } from './shell/notice';
import { registerEventText } from './shell/registry';

type Accident = Extract<CompanyEvent, { kind: 'crossingAccident' }>;

/** The notice of a crossing accident, for the train's side or the bus's side (I-crossing-passengers.md 4.2). Pressing it goes to the crossing */
export function crossingAccidentNotice(ev: Accident): Notice {
  const company = ev.counterpartName;
  const lines: string[] = [];
  if (ev.role === 'bus' && ev.counterpartId === 0) {
    // The company's own train and its own bus: one notice with both sides
    lines.push(tr('踏切で、自社の電車と自社のバスが衝突し、バスを{n}台失いました。', { n: ev.lostBuses }));
    lines.push(tr('電車は約{h}時間、その場で止まります。', { h: Math.max(1, Math.round((ev.haltTicks / DAY_TICKS) * 24)) }));
    if (ev.lostPassengers > 0) lines.push(tr('乗っていた乗客{p}人の運賃は入りません。', { p: ev.lostPassengers.toLocaleString() }));
    if (ev.lostFreight > 0) lines.push(tr('積んでいた貨物{f}トンは届きません。', { f: ev.lostFreight.toLocaleString() }));
  } else if (ev.role === 'train') {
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

type BigDelay = Extract<CompanyEvent, { kind: 'bigDelay' }>;

/** The words of each delay reason (DelayReason), for the route window and the notices */
export const delayReasonName = (r: DelayReason): string => ({ crossing: tr('踏切'), jam: tr('渋滞'), signal: tr('赤信号'), accident: tr('事故'), breakdown: tr('故障') })[r];

/** The notice of a big delay on one of the company's routes (I-crossing-passengers.md 5.6). Pressing it goes to the stop */
export function bigDelayNotice(ev: BigDelay, names: { route: (id: number) => string; stop: (id: number) => { name: string } | undefined }): Notice {
  const stop = names.stop(ev.stopId);
  const lines = [tr('{route}は、{stop}でダイヤより{min}分遅れています。', { route: names.route(ev.routeId), stop: stop?.name ?? '', min: ev.lateMin })];
  if (ev.mainReason) lines.push(tr('遅延の原因: {reason}', { reason: delayReasonName(ev.mainReason) }));
  return {
    key: `big-delay:${ev.tick}:${ev.routeId}`,
    title: tr('大幅な遅れ'),
    body: lines.join('\n'),
    level: 'warn',
    action: { label: tr('この場所へ移動'), go: { kind: 'stop', id: ev.stopId } },
  };
}

/** main.ts, once */
export function registerCrossingEventTexts(transit: Transit): void {
  registerEventText('crossingAccident', (ev) => crossingAccidentNotice(ev as Accident));
  registerEventText('bigDelay', (ev) =>
    bigDelayNotice(ev as BigDelay, {
      route: (id) => transit.routes.get(id)?.name ?? '',
      stop: (id) => transit.stops.get(id),
    }),
  );
}
