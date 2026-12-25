import type { PlayerInfo } from '../../shared/protocol';
import type { Transit } from '../../shared/sim/network/transit';
import { yen } from '../../shared/sim/economy/economy';
import { net } from '../connection/net';
import { AI_KIND_LABEL, AI_STYLE_LABEL } from '../../shared/sim/economy/aiCompanies';
import { onCurrencyChange, tr } from '../i18n';
import { $, esc } from './dom';
import type { Sheet } from './sheet';

interface Deps {
  transit: Transit;
  players: () => PlayerInfo[];
  /** Notification of a result (toast) */
  notify: (msg: string) => void;
  sheet: Sheet;
}

/** The player list: remittances, reports, and granting access to all your stations */
export class PlayersWindow {
  private readonly list = $('menuPlayers');

  constructor(private readonly d: Deps) {
    d.sheet.onOpen(() => this.renderList());
    onCurrencyChange(() => d.sheet.isOpen && this.renderList());
    this.list.addEventListener('change', (e) => {
      const cb = e.target as HTMLInputElement;
      if (cb.dataset.cgrant) void net.cmd({ t: 'companyAllow', who: Number(cb.dataset.cgrant), allow: cb.checked }).then((r) => r.msg && d.notify(r.msg));
    });
    this.list.addEventListener('click', (e) => {
      const rep = (e.target as HTMLElement).closest<HTMLElement>('[data-report]');
      if (rep) {
        const why = window.prompt(tr('通報する理由(200文字まで)。運営だけが見ます'), '');
        if (why) void net.report(Number(rep.dataset.report), why).then((r) => d.notify(r.msg ?? (r.ok ? tr('通報しました') : tr('処理に失敗しました。もう一度お試しください'))));
        return;
      }
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-gift]');
      if (!b) return;
      const v = window.prompt(tr('送金額(円)。10,000円以上'), '1000000');
      if (v)
        void net
          .cmd({ t: 'gift', to: Number(b.dataset.gift), amount: Number(v.replace(/[,，]/g, '')) })
          .then((r) => d.notify(r.msg ?? (r.ok ? tr('送金しました') : tr('処理に失敗しました。もう一度お試しください'))));
    });
  }

  /** The list of players. Redrawn when the display currency changes, because it shows market caps */
  private renderList(): void {
    const grants = this.d.transit.grants.get(net.id);
    this.list.innerHTML = this.d
      .players()
      .map(
        (p) =>
          `<div class="im"><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#${p.color.toString(16).padStart(6, '0')}"></i> ${p.online ? '🟢' : '⚪'} ${esc(p.company)}${p.ai ? '' : `<small class="muted"> (${esc(p.name)})</small>`} ・ ${tr('時価総額')} ${yen(p.marketCap)}${p.bio ? `<div class="muted">${esc(p.bio)}</div>` : ''}${p.id === net.id ? ` ${tr('(あなた)')}` : p.ai ? ` <span class="muted">${tr('(コンピューターが運営)')} ${tr(AI_KIND_LABEL[p.ai.kind])}・${tr(AI_STYLE_LABEL[p.ai.style])}</span>` : ` <button data-gift="${p.id}">${tr('送金')}</button> <button data-report="${p.id}" title="${tr('迷惑行為・不適切な名前や文章などを運営に知らせます')}">${tr('通報')}</button> <label class="muted" title="${tr('自社の全停留所をこの会社の路線が使えるようにします')}"><input type="checkbox" data-cgrant="${p.id}" ${grants?.has(p.id) ? 'checked' : ''}> ${tr('全駅を許可')}</label>`}</div>`,
      )
      .join('');
  }
}
