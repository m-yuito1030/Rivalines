import { validRegistrationName } from '../../shared/accountName';
import './register.css';
import { lang, tr } from '../i18n';
import { esc } from './dom';
import { type CaptchaHandle, captchaWaitMessage, mountCaptcha } from './captcha';

/** The result of trying to register: ok, or the reason it failed (shown inside the window) */
export interface RegisterOutcome {
  ok: boolean;
  reason?: string;
}

/**
 * The sign-up window, opened by the "Sign up" button on the login screen. Registration has its own fields, notes, and agreement
 * (separate from the login form, so the two are not mixed up). `submit` does the registration; on success the window closes.
 */
export function openRegisterModal(
  prefillName: string,
  submit: (name: string, password: string, captcha: string, email: string) => Promise<RegisterOutcome>,
  prefillPw = '',
  mailOn = false,
): void {
  const ext = lang() === 'ja' ? '.html' : '.en.html';
  const prev = document.activeElement as HTMLElement | null;
  const wrap = document.createElement('div');
  wrap.className = 'register-modal';
  wrap.innerHTML = `<form class="box" role="dialog" aria-modal="true" aria-labelledby="regTitle" autocomplete="off">
    <h2 id="regTitle">${esc(tr('新規登録'))}</h2>
    <p>${esc(tr('登録に本名は必要ありません。'))}</p>
    <label><span>${esc(tr('名前(半角英数字と「_」で2〜16文字)'))}</span><input id="regName" maxlength="16" autocomplete="username" value="${esc(prefillName)}"></label>
    <label><span>${esc(tr('パスワード(6文字以上)'))}</span><input id="regPw" type="password" maxlength="72" autocomplete="new-password"></label>
    <label><span>${esc(tr('パスワード(確認用)'))}</span><input id="regPw2" type="password" maxlength="72" autocomplete="new-password"></label>
    ${mailOn ? `<label><span>${esc(tr('メールアドレス'))}</span><input id="regEmail" type="email" maxlength="254" autocomplete="email" required></label>` : ''}
    <ul>
      <li>${esc(tr('名前は、ほかのプレイヤーにも見えます。本名は使わないでください。'))}</li>
      <li>${esc(
        mailOn
          ? tr('入力したメールアドレスに、確認コードを送ります。アドレスは本人の確認・ログイン・パスワードの再設定だけに使い、ほかのプレイヤーには見せません。')
          : tr('登録後に表示される復旧コードを保存してください。パスワードを忘れたときに使います。'),
      )}</li>
      <li>${esc(tr('アカウントは、1人につき1つです。'))}</li>
    </ul>
    <label class="agree"><input id="regAgree" type="checkbox"><span>${esc(tr('次に同意します:'))} <a href="./terms${ext}" target="_blank" rel="noopener">${esc(tr('利用規約'))}</a> ・ <a href="./privacy${ext}" target="_blank" rel="noopener">${esc(tr('プライバシーポリシー'))}</a></span></label>
    <div id="regCaptcha"></div>
    <p id="regErr" class="err" role="alert"></p>
    <div class="row"><button type="button" id="regCancel">${esc(tr('キャンセル'))}</button><button type="submit" id="regGo" class="primary" disabled>${esc(tr('登録する'))}</button></div>
  </form>`;
  const $ = <T extends HTMLElement>(id: string) => wrap.querySelector<T>(`#${id}`)!;
  // Set as a property, not written into the markup
  $<HTMLInputElement>('regPw').value = prefillPw;
  let captcha: CaptchaHandle | null = null;
  const close = () => {
    captcha?.remove();
    window.removeEventListener('keydown', onKey, true);
    wrap.remove();
    prev?.focus?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  $('regCancel').addEventListener('click', close);
  $<HTMLInputElement>('regAgree').addEventListener('change', () => ($<HTMLButtonElement>('regGo').disabled = !$<HTMLInputElement>('regAgree').checked));
  wrap.querySelector('form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $<HTMLInputElement>('regName').value;
    const pw = $<HTMLInputElement>('regPw').value;
    const err = $('regErr');
    err.textContent = '';
    if (!validRegistrationName(name)) return void (err.textContent = tr('半角英数字とアンダースコア(_)で名前を2〜16文字にしてください。'));
    if (pw.length < 6) return void (err.textContent = tr('パスワードは6文字以上です'));
    if (pw !== $<HTMLInputElement>('regPw2').value) return void (err.textContent = tr('パスワードが一致しません'));
    const email = wrap.querySelector<HTMLInputElement>('#regEmail')?.value.trim() ?? '';
    if (mailOn && !email) return void (err.textContent = tr('メールアドレスを入力してください'));
    if (captcha && !captcha.token()) return void (err.textContent = captchaWaitMessage());
    const go = $<HTMLButtonElement>('regGo');
    go.disabled = true;
    const tok = captcha?.token() ?? '';
    captcha?.reset();
    void submit(name, pw, tok, email)
      .then((r) => {
        if (r.ok) return close();
        err.textContent = r.reason === '' ? '' : r.reason ? tr(r.reason) : tr('処理に失敗しました。もう一度お試しください');
        go.disabled = !$<HTMLInputElement>('regAgree').checked;
      })
      .catch((e2: Error) => {
        err.textContent = e2.message;
        go.disabled = !$<HTMLInputElement>('regAgree').checked;
      });
  });
  window.addEventListener('keydown', onKey, true);
  document.body.appendChild(wrap);
  void mountCaptcha($('regCaptcha')).then((c) => (captcha = c));
  $<HTMLInputElement>(!prefillName ? 'regName' : prefillPw ? 'regPw2' : 'regPw').focus();
}
