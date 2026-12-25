import { CompanyColors } from './companyColors';
import type { PlayerInfo } from '../../shared/protocol';
import { net, toLoginScreen } from '../connection/net';
import { tr } from '../i18n';
import { $, esc } from './dom';
import { askMailCode, mailAvailable, showRecoveryCode } from './recoveryModal';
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

  private readonly choices = new CompanyColors(this.color);

  constructor(private readonly d: Deps) {
    $('profSave').addEventListener('click', () => {
      void net
        .profile($<HTMLInputElement>('profCompany').value, $<HTMLTextAreaElement>('profBio').value, parseInt(this.color.value.slice(1), 16))
        .then((r) => d.notify(r.msg ?? (r.ok ? tr('保存しました') : tr('処理に失敗しました。もう一度お試しください'))));
    });
    d.sheet.onOpen(() => this.fillProfile());
    const pw = () => $<HTMLInputElement>('accPw').value;
    $('accChange').addEventListener('click', () => {
      void net.account('password', net.you, pw(), $<HTMLInputElement>('accNewPw').value).then((r) => {
        d.notify(r.ok ? tr('パスワードを変更しました(ほかの端末は、ログインし直しが必要です)') : r.reason ? tr(r.reason) : tr('処理に失敗しました。もう一度お試しください'));
        if (r.ok) $<HTMLInputElement>('accNewPw').value = $<HTMLInputElement>('accPw').value = '';
      });
    });
    $('accLeave').addEventListener('click', () => {
      if (!window.confirm(tr('本当に退会しますか？アカウントと会社が消え、元に戻せません。'))) return;
      void net.account('leave', net.you, pw()).then((r) => {
        if (!r.ok) return d.notify(r.reason ? tr(r.reason) : tr('処理に失敗しました。もう一度お試しください'));
        alert(tr('退会しました。ご利用ありがとうございました'));
        toLoginScreen();
      });
    });
    void this.buildRecovery(pw);
    $('logoutBtn').addEventListener('click', () => {
      net.logout();
      toLoginScreen();
    });
  }

  /** "In case you forget": the e-mail address and the recovery code. All of it is confirmed with the current password typed above */
  private async buildRecovery(pw: () => string): Promise<void> {
    const mailOn = await mailAvailable();
    const box = $('recoveryBox');
    box.innerHTML = `<h4>${esc(tr('アカウントの復旧設定'))}</h4>
      <p class="muted">${esc(tr('設定を確認・変更するには、先に「現在のパスワード」を入力してください。'))}</p>
      <p id="rcState" class="muted"></p>
      ${
        mailOn
          ? `<label><span>${esc(tr('新しいメールアドレス'))}</span> <input id="rcEmail" type="email" maxlength="254" autocomplete="email"></label>
      <button type="button" id="rcMailSet">${esc(tr('確認コードを送信する'))}</button>
`
          : ''
      }
      <button type="button" id="rcNew">${esc(tr('復旧コードを再発行'))}</button>
      <button type="button" id="rcShow">${esc(tr('登録状況を確認'))}</button>`;
    const state = (r: { hasEmail?: boolean; hasCode?: boolean; email?: string | null }) => {
      $('rcState').textContent = tr('メールアドレス: {mail} / 復旧コード: {code}', {
        mail: r.email ? r.email : r.hasEmail ? tr('登録済み') : tr('未登録'),
        code: r.hasCode ? tr('発行済み') : tr('未発行'),
      });
    };
    const call = (path: string, extra: Record<string, unknown> = {}) =>
      net.recovery(`recovery/${path}`, { name: net.you, password: pw(), ...extra }).then((r) => {
        if (!r.ok) this.d.notify(r.reason ? tr(r.reason) : tr('処理に失敗しました。もう一度お試しください'));
        else state(r);
        return r;
      });
    $('rcShow').addEventListener('click', () => void call('state'));
    $('rcNew').addEventListener('click', () => {
      if (!window.confirm(tr('これまでの復旧コードは使えなくなります。新しく出しますか？'))) return;
      void call('code').then((r) => {
        if (r.ok && r.code) void showRecoveryCode(r.code);
      });
    });
    if (mailOn) {
      $('rcMailSet').addEventListener('click', () => {
        const email = $<HTMLInputElement>('rcEmail').value.trim();
        if (!email) return this.d.notify(tr('メールアドレスを入力してください'));
        const password = pw();
        void call('email', { email }).then(async (r) => {
          if (!r.ok || !r.pending) return;
          const done = await askMailCode(email, (code) => net.recovery('recovery/email-confirm', { name: net.you, password, pending: r.pending, code }));
          if (!done) return;
          state(done);
          $<HTMLInputElement>('rcEmail').value = '';
          this.d.notify(tr('メールアドレスを登録しました。'));
        });
      });
    }
  }

  private fillProfile(): void {
    const me = this.d.players().find((p) => p.id === net.id);
    if (!me) return;
    $<HTMLInputElement>('profCompany').value = me.company === me.name ? '' : me.company;
    $<HTMLTextAreaElement>('profBio').value = me.bio;
    this.choices.reset(me.color);
  }
}
