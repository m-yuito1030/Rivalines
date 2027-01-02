import { $, esc } from '../app/dom';
import { tr } from '../i18n';
import type { Sheet } from '../app/sheet';
import { calendarOf } from '../../shared/sim/world/calendar';
import { DAY_TICKS, START_TOD } from '../../shared/sim/network/types';
import type { TownNews } from '../../shared/world/districts';
import { TIERS } from '../../shared/world/town';
import { navigate } from './shell/navigate';

/**
 * The sentence for one piece of town news (made here, so it follows the player's language).
 * A kind this screen does not know gives '' and is not shown (a newer server may send kinds an older screen cannot word)
 */
export function newsText(n: TownNews): string {
  const p = { town: n.town, name: n.name ?? '', n: (n.n ?? 0).toLocaleString() };
  switch (n.kind) {
    case 'plan':
      return n.d === 'danchi'
        ? tr('{town}に、新しい団地「{name}」の建設が決まりました', p)
        : n.d === 'office'
          ? tr('{town}で、オフィス街「{name}」の再開発が決まりました', p)
          : tr('{town}で、商店街「{name}」の整備が決まりました', p);
    case 'start':
      return tr('{town}の「{name}」で、古い建物の取り壊しと建て替えが始まりました', p);
    case 'done':
      return n.d === 'danchi'
        ? tr('{town}の団地「{name}」が完成しました。同じ形の大きなアパートが並んでいます', p)
        : n.d === 'office'
          ? tr('{town}のオフィス街「{name}」が完成しました', p)
          : tr('{town}の商店街「{name}」が完成しました', p);
    case 'accident':
      return n.train && n.bus
        ? tr('{town}の近くの踏切で、{train}の電車と{bus}のバスが衝突しました', { town: n.town, train: n.train, bus: n.bus })
        : tr('{town}の近くの踏切で、電車とバスが衝突しました', p);
    case 'tier':
      return TIERS[n.n ?? -1] ? tr('{town}が{tier}に発展しました', { town: n.town, tier: tr(TIERS[n.n!].name) }) : '';
    case 'decline':
      return tr('{town}の人口が減り始めました。乗客も貨物もほとんど運ばれない日が続いています', p);
    case 'pop':
      return tr('{town}の人口が{n}人を超えました', p);
    default:
      return '';
  }
}

/** The news window's "Town news": what the towns are planning, rebuilding, and finishing. Newest first */
export class TownNewsPanel {
  private lastId = -1;
  /** The items in the list, in the order shown */
  private shown: TownNews[] = [];

  constructor(
    private readonly items: () => TownNews[],
    sheet: Sheet,
  ) {
    $('townNewsTitle').textContent = tr('🏙 街のニュース');
    sheet.onOpen(() => this.update());
    const el = $('townNewsList');
    el.addEventListener('click', (e) => this.go(e));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') this.go(e);
    });
    this.update();
  }

  update(): void {
    const list = this.items();
    const top = list.length ? list[list.length - 1].id : 0;
    if (top === this.lastId) return;
    this.lastId = top;
    this.shown = [...list].reverse().filter((n) => newsText(n));
    $('townNewsList').innerHTML = this.shown.length
      ? this.shown
          .map((n, i) => {
            const d = calendarOf(Math.floor((n.tick + START_TOD) / DAY_TICKS));
            const date = `<small>${esc(tr('{month}/{day}', { month: d.month, day: d.day }))}</small>`;
            // News with a place can be pressed to move the map there (R-12)
            return hasPlace(n)
              ? `<div class="nitem go" role="button" tabindex="0" data-i="${i}">${date}${esc(newsText(n))}<i>${esc(tr('この場所へ移動'))} ›</i></div>`
              : `<div class="nitem">${date}${esc(newsText(n))}</div>`;
          })
          .join('')
      : `<div class="empty">${esc(tr('街のニュースはまだありません'))}</div>`;
  }

  /** Move the map to the place of the pressed news (on a phone, navigate closes the window) */
  private go(e: Event): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    const n = el && this.shown[Number(el.dataset.i)];
    if (n && hasPlace(n)) navigate({ kind: 'tile', x: n.x, y: n.y });
  }
}

const hasPlace = (n: TownNews): n is TownNews & { x: number; y: number } => n.x !== undefined && n.y !== undefined;
