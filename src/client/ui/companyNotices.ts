import { tr } from '../i18n';
import { yen } from '../../shared/sim/economy/economy';
import type { CompanyNotice, V3UpgradeNotice } from '../../shared/protocol/notices';
import { type Notice, notify } from './shell/notice';
import { eventNotice } from './shell/registry';

/**
 * The lines of the v3 update notice. Each bundle that fills an item of the notice (B2-B4 refunds, C stations, E training and assets, J goals)
 * adds its own line here
 */
export function v3NoticeBody(n: V3UpgradeNotice): string {
  const lines: string[] = [];
  if (n.training) lines.push(tr('研修のレベル(レベル{level})は引き継がれません。v3 の研修は、実施するとすぐに熟練度が上がります。', { level: n.training }));
  if (n.assetFix)
    lines.push(
      tr('車両基地・車両センター・施設の資産の数え方を直したため、純資産が {before} から {after} になりました。', { before: yen(n.assetFix.before), after: yen(n.assetFix.after) }),
    );
  return lines.join('\n');
}

/** The screen notice for a kept company notice, or null when this screen cannot show it (an event kind no bundle has registered) */
export function noticeOf(n: CompanyNotice): Omit<Notice, 'onClose'> | null {
  const key = `company-notice:${n.id}`;
  if (n.kind === 'v3-upgrade') return { key, title: tr('v3 への更新のお知らせ'), body: v3NoticeBody(n), level: 'info', mode: 'stay' };
  const e = eventNotice(n.ev);
  return e ? { ...e, key, mode: 'stay' } : null;
}

/**
 * Shows the company's kept notices (the `notices` message) with the shell's notices, each until the player closes it.
 * Closing one sends `notice-ack`, so it does not come back at the next login. A notice is shown once, even though the server sends the whole list again
 */
export class CompanyNotices {
  private shown = new Set<number>();

  constructor(
    private ack: (id: number) => void,
    private show: (n: Notice) => void = notify,
  ) {}

  receive(list: readonly CompanyNotice[]): void {
    for (const n of list) {
      if (this.shown.has(n.id)) continue;
      const view = noticeOf(n);
      if (!view) continue; // kept on the server until a screen that knows it shows it
      this.shown.add(n.id);
      this.show({ ...view, onClose: () => this.ack(n.id) });
    }
  }
}
