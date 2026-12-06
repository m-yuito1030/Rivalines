import type { PlayerInfo } from '../../shared/protocol';
import { net, toLoginScreen } from '../connection/net';
import { tr } from '../i18n';
import { $ } from './dom';
import type { Sheet } from './sheet';

interface Deps {
  players: () => PlayerInfo[];
  /** Notification of a result (toast) */
  notify: (msg: string) => void;
  sheet: Sheet;
}

/** Settings: what is shown, language and currency, your company's name, profile and color, and the account (password, leaving, logout) */
export class SettingsMenu {
  private readonly color = $<HTMLInputElement>('profColor');

  constructor(private readonly d: Deps) {
    $('profSave').addEventListener('click', () => {
      void net
        .profile($<HTMLInputElement>('profCompany').value, $<HTMLTextAreaElement>('profBio').value, parseInt(this.color.value.slice(1), 16))
        .then((r) => d.notify(r.msg ?? (r.ok ? tr('保存しました') : tr('失敗しました'))));
    });
    d.sheet.onOpen(() => this.fillProfile());
    const pw = () => $<HTMLInputElement>('accPw').value;
    $('accChange').addEventListener('click', () => {
      void net.account('password', net.you, pw(), $<HTMLInputElement>('accNewPw').value).then((r) => {
        d.notify(r.ok ? tr('パスワードを変更しました(ほかの端末は、ログインし直しが必要です)') : r.reason ? tr(r.reason) : tr('失敗しました'));
        if (r.ok) $<HTMLInputElement>('accNewPw').value = $<HTMLInputElement>('accPw').value = '';
      });
    });
    $('accLeave').addEventListener('click', () => {
      if (!window.confirm(tr('本当に退会しますか？アカウントと会社が消え、元に戻せません。'))) return;
      void net.account('leave', net.you, pw()).then((r) => {
        if (!r.ok) return d.notify(r.reason ? tr(r.reason) : tr('失敗しました'));
        alert(tr('退会しました。ご利用ありがとうございました'));
        toLoginScreen();
      });
    });
    $('logoutBtn').addEventListener('click', () => {
      net.logout();
      toLoginScreen();
    });
  }

  private fillProfile(): void {
    const me = this.d.players().find((p) => p.id === net.id);
    if (!me) return;
    $<HTMLInputElement>('profCompany').value = me.company === me.name ? '' : me.company;
    $<HTMLTextAreaElement>('profBio').value = me.bio;
    this.color.value = `#${me.color.toString(16).padStart(6, '0')}`;
  }
}
