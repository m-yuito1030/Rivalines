import './register.css';
import { BASE, net, type AuthReply } from '../connection/net';
import { tr } from '../i18n';
import { esc } from './dom';
import { type CaptchaHandle, captchaWaitMessage, mountCaptcha } from './captcha';

/** Whether the server works with e-mail addresses (set in /api/status). Then signing up needs one */
export const mailAvailable = (): Promise<boolean> =>
  fetch(`${BASE}api/status`, { cache: 'no-store' })
    .then((r) => r.json())
    .then((s: { mail?: boolean }) => !!s.mail)
    .catch(() => false);

/** A window on the same style as the sign-up window. Returns the form, a way to find parts, and a way to close it */
function modal(title: string, body: string) {
  const prev = document.activeElement as HTMLElement | null;
  const wrap = document.createElement('div');
  wrap.className = 'register-modal';
  wrap.innerHTML = `<form class="box" role="dialog" aria-modal="true" aria-label="${esc(title)}" autocomplete="off"><h2>${esc(title)}</h2>${body}</form>`;
  const $ = <T extends HTMLElement>(sel: string) => wrap.querySelector<T>(sel)!;
  const closers: (() => void)[] = [];
  const close = () => {
    closers.forEach((f) => f());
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
  window.addEventListener('keydown', onKey, true);
  document.body.appendChild(wrap);
  return { wrap, $, close, onClose: (f: () => void) => closers.push(f) };
}

/**
 * Show a one-time recovery code and wait until the player says they saved it. The code cannot be shown again (the server keeps only a hash),
 * so the window stays until they tick the box.
 */
export function showRecoveryCode(code: string, note = ''): Promise<void> {
  return new Promise((resolve) => {
    const m = modal(
      tr('復旧コード'),
      `<p>${esc(tr('パスワードの再設定には、名前とこのコードが必要です。コードは一度しか表示されません。画面を閉じる前に、メモを取るかパスワード管理アプリに保存してください。'))}</p>
       <input id="rcCode" readonly value="${esc(code)}" style="font-family:monospace;font-size:18px;text-align:center" aria-label="${esc(tr('復旧コード'))}">
       <div class="row"><button type="button" id="rcCopy">${esc(tr('コピー'))}</button></div>
       ${note ? `<p>${esc(note)}</p>` : ''}
       <label class="agree"><input id="rcSaved" type="checkbox"><span>${esc(tr('復旧コードを保存しました'))}</span></label>
       <div class="row"><button type="submit" id="rcGo" class="primary" disabled>${esc(tr('閉じる'))}</button></div>`,
    );
    const saved = m.$<HTMLInputElement>('#rcSaved');
    const go = m.$<HTMLButtonElement>('#rcGo');
    saved.addEventListener('change', () => (go.disabled = !saved.checked));
    m.$('#rcCopy').addEventListener('click', () => void navigator.clipboard?.writeText(code).catch(() => {}));
    m.wrap.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!saved.checked) return;
      m.close();
      resolve();
    });
  });
}

/**
 * Ask for the 6-digit code that was mailed to `address`. `confirm` sends it to the server; the window stays open while the code is wrong.
 * Resolves with the server's answer, or null when the player closes the window.
 */
export function askMailCode<R extends AuthReply>(address: string, confirm: (code: string) => Promise<R>): Promise<R | null> {
  return new Promise((resolve) => {
    const m = modal(
      tr('確認コードを入力'),
      `<p>${esc(tr('{address} にメールを送りました。届いた6桁の確認コードを、30分以内に入力してください。届かない場合は、迷惑メールフォルダも確認してください。', { address }))}</p>
       <label><span>${esc(tr('確認コード(6桁)'))}</span><input id="mcCode" inputmode="numeric" maxlength="12" autocomplete="one-time-code" style="font-family:monospace;font-size:20px;text-align:center"></label>
       <p id="mcMsg" class="err" role="alert"></p>
       <div class="row"><button type="button" id="mcClose">${esc(tr('キャンセル'))}</button><button type="submit" id="mcGo" class="primary">${esc(tr('登録する'))}</button></div>`,
    );
    let answer: R | null = null;
    m.onClose(() => resolve(answer));
    m.$('#mcClose').addEventListener('click', m.close);
    const go = m.$<HTMLButtonElement>('#mcGo');
    m.wrap.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      go.disabled = true;
      void confirm(m.$<HTMLInputElement>('#mcCode').value)
        .then((r) => {
          if (r.ok) {
            answer = r;
            return m.close();
          }
          m.$('#mcMsg').textContent = r.reason ? tr(r.reason) : tr('処理に失敗しました。もう一度お試しください');
        })
        .catch((e2: Error) => (m.$('#mcMsg').textContent = e2.message))
        .finally(() => (go.disabled = false));
    });
    m.$('#mcCode').focus();
  });
}

/** "Forgot my name or password": by mail (when the server can send it) or by name + recovery code. `onLogin` gets the saved login token after a new password is set */
export function openForgotModal(mailOn: boolean, onLogin: (token: string) => void): void {
  const mailPart = mailOn
    ? `<fieldset><legend>${esc(tr('メールで'))}</legend>
         <p>${esc(tr('登録したメールアドレスに、名前とパスワード再設定用のリンクを送ります。'))}</p>
         <label><span>${esc(tr('メールアドレス'))}</span><input id="fgEmail" type="email" maxlength="254" autocomplete="email"></label>
         <div class="row"><button type="button" id="fgSend">${esc(tr('メールを送る'))}</button></div>
       </fieldset>`
    : '';
  const m = modal(
    tr('名前やパスワードを忘れた方へ'),
    `${mailPart}
     <fieldset><legend>${esc(tr('復旧コードで'))}</legend>
       <label><span>${esc(tr('名前'))}</span><input id="fgName" maxlength="16" autocomplete="username"></label>
       <label><span>${esc(tr('復旧コード'))}</span><input id="fgCode" maxlength="40" autocomplete="off"></label>
       <label><span>${esc(tr('新しいパスワード(6文字以上)'))}</span><input id="fgPw" type="password" maxlength="72" autocomplete="new-password"></label>
       <div class="row"><button type="button" id="fgCodeGo">${esc(tr('パスワードを再設定'))}</button></div>
     </fieldset>
     <p>${esc(tr('復旧コードも登録済みのメールアドレスもない場合は、アカウントを復旧できません。'))}</p>
     <div id="fgCaptcha"></div>
     <p id="fgMsg" class="err" role="alert"></p>
     <div class="row"><button type="button" id="fgClose">${esc(tr('閉じる'))}</button></div>`,
  );
  let captcha: CaptchaHandle | null = null;
  m.onClose(() => captcha?.remove());
  void mountCaptcha(m.$('#fgCaptcha')).then((c) => (captcha = c));
  const msg = m.$('#fgMsg');
  m.$('#fgClose').addEventListener('click', m.close);
  /** One human check per request (a token works once) */
  const takeCaptcha = (): string | null => {
    if (captcha && !captcha.token()) {
      msg.textContent = captchaWaitMessage();
      return null;
    }
    const t = captcha?.token() ?? '';
    captcha?.reset();
    return t;
  };
  const busy = (b: boolean) => m.wrap.querySelectorAll('button').forEach((x) => (x.disabled = b));
  m.wrap.querySelector('#fgSend')?.addEventListener('click', () => {
    msg.textContent = '';
    const email = m.$<HTMLInputElement>('#fgEmail').value.trim();
    if (!email) return void (msg.textContent = tr('メールアドレスを入力してください'));
    const c = takeCaptcha();
    if (c === null) return;
    busy(true);
    void net
      .recovery('recover/mail', { email, captcha: c })
      .then((r) => {
        msg.textContent = r.ok
          ? tr('このアドレスが登録されていれば、メールが届きます。届かない場合は迷惑メールフォルダもご確認ください。')
          : r.reason
            ? tr(r.reason)
            : tr('処理に失敗しました。もう一度お試しください');
      })
      .catch((e: Error) => (msg.textContent = e.message))
      .finally(() => busy(false));
  });
  m.$('#fgCodeGo').addEventListener('click', () => {
    msg.textContent = '';
    const name = m.$<HTMLInputElement>('#fgName').value.trim();
    const code = m.$<HTMLInputElement>('#fgCode').value.trim();
    const pw = m.$<HTMLInputElement>('#fgPw').value;
    if (!name || !code) return void (msg.textContent = tr('名前と復旧コードを入力してください'));
    if (pw.length < 6) return void (msg.textContent = tr('パスワードは6文字以上です'));
    const c = takeCaptcha();
    if (c === null) return;
    busy(true);
    void net
      .recovery('recover/code', { name, code, newPassword: pw, captcha: c })
      .then(async (r) => {
        if (!r.ok) return void (msg.textContent = r.reason ? tr(r.reason) : tr('処理に失敗しました。もう一度お試しください'));
        m.close();
        if (r.code) await showRecoveryCode(r.code, tr('復旧コードを更新しました。古いコードは使えません。'));
        onLogin(r.token!);
      })
      .catch((e: Error) => (msg.textContent = e.message))
      .finally(() => busy(false));
  });
  m.$<HTMLInputElement>(mailOn ? '#fgEmail' : '#fgName').focus();
}

/** The link in the mail (`?reset=`): choose a new password */
export function openResetModal(token: string, onLogin: (token: string) => void): void {
  const m = modal(
    tr('パスワードを再設定'),
    `<label><span>${esc(tr('新しいパスワード(6文字以上)'))}</span><input id="rsPw" type="password" maxlength="72" autocomplete="new-password"></label>
     <label><span>${esc(tr('パスワード(確認用)'))}</span><input id="rsPw2" type="password" maxlength="72" autocomplete="new-password"></label>
     <p id="rsMsg" class="err" role="alert"></p>
     <div class="row"><button type="button" id="rsClose">${esc(tr('キャンセル'))}</button><button type="submit" id="rsGo" class="primary">${esc(tr('決める'))}</button></div>`,
  );
  const msg = m.$('#rsMsg');
  m.$('#rsClose').addEventListener('click', m.close);
  m.wrap.querySelector('form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const pw = m.$<HTMLInputElement>('#rsPw').value;
    if (pw.length < 6) return void (msg.textContent = tr('パスワードは6文字以上です'));
    if (pw !== m.$<HTMLInputElement>('#rsPw2').value) return void (msg.textContent = tr('パスワードが一致しません'));
    m.$<HTMLButtonElement>('#rsGo').disabled = true;
    void net
      .recovery('recover/reset', { token, newPassword: pw })
      .then((r) => {
        if (!r.ok) {
          msg.textContent = r.reason ? tr(r.reason) : tr('処理に失敗しました。もう一度お試しください');
          return void (m.$<HTMLButtonElement>('#rsGo').disabled = false);
        }
        m.close();
        onLogin(r.token!);
      })
      .catch((e: Error) => {
        msg.textContent = e.message;
        m.$<HTMLButtonElement>('#rsGo').disabled = false;
      });
  });
  m.$<HTMLInputElement>('#rsPw').focus();
}
