import type { Accounts, Account } from './accounts';
import { normalizeEmail } from './accounts';
import { sendMail, type MailConfig } from './mail';
import type { Locale } from '../src/shared/i18n';

/** What an endpoint answers: the HTTP status and the JSON body */
export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

const fail = (status: number, reason: string, L: Locale): Reply => ({ status, body: { ok: false, reason: L.tr(reason) } });

/**
 * Account recovery: the confirmed-address mail ("forgot my name or password"), registering and removing an address, and the one-time recovery code.
 * The address is never stored: only a keyed hash, once the owner has opened the confirmation link. Everything that sends mail answers the same
 * way whether or not an account exists, so the screens cannot be used to find out who has registered.
 */
export class Recovery {
  /** Mails sent per address hash in the last hour (an address cannot be flooded with mail from this server) */
  private sent = new Map<string, number[]>();

  constructor(
    private accounts: Accounts,
    private mail: MailConfig | null,
    private fetcher: typeof fetch = fetch,
    private perAddressPerHour = 3,
  ) {}

  get mailEnabled(): boolean {
    return !!this.mail;
  }

  private allowMail(email: string): boolean {
    const h = this.accounts.emailHash(email);
    const now = Date.now();
    const l = (this.sent.get(h) ?? []).filter((t) => now - t < 3600_000);
    if (l.length >= this.perAddressPerHour) return false;
    l.push(now);
    this.sent.set(h, l);
    if (this.sent.size > 5000) for (const [k, v] of this.sent) if (!v.some((t) => now - t < 3600_000)) this.sent.delete(k);
    return true;
  }

  /** Send the address-confirmation mail for an account (used at sign-up and from the settings screen). Returns a reason on failure */
  async sendConfirm(a: Account, email: unknown, L: Locale): Promise<string | null> {
    if (!this.mail) return 'メールの送信は、まだ使えません';
    const t = this.accounts.emailConfirmToken(a.id, email);
    if (!t) return normalizeEmail(email) ? 'そのメールアドレスは、ほかのアカウントで使われています' : 'メールアドレスが正しくありません';
    if (!this.allowMail(t.address)) return 'このメールアドレスには、しばらくメールを送れません。時間をおいてください';
    const link = `${this.mail.baseUrl}?confirm=${t.token}`;
    const ok = await sendMail(
      this.mail,
      t.address,
      L.tr('Rivalines: メールアドレスの確認'),
      L.tr('アカウント「{name}」にこのメールアドレスを登録するには、次のリンクを開いてください(30分以内)。\n{link}\n\n心当たりがない場合は、このメールを無視してください。', {
        name: a.name,
        link,
      }),
      this.fetcher,
    );
    return ok ? null : 'メールを送れませんでした。しばらくしてからもう一度お試しください';
  }

  /** "Forgot": mail the account name and a reset link to the address typed. Always the same answer */
  async forgot(email: unknown, L: Locale): Promise<Reply> {
    if (!this.mail) return fail(503, 'メールの送信は、まだ使えません', L);
    const n = normalizeEmail(email);
    if (!n) return fail(400, 'メールアドレスが正しくありません', L);
    const a = this.accounts.byEmail(n);
    if (a && !a.banned && this.allowMail(n)) {
      const link = `${this.mail.baseUrl}?reset=${this.accounts.resetToken(a)}`;
      await sendMail(
        this.mail,
        n,
        L.tr('Rivalines: 名前とパスワードの再設定'),
        L.tr('アカウント名は「{name}」です。パスワードを再設定するには、次のリンクを開いてください(30分以内)。\n{link}\n\n心当たりがない場合は、このメールを無視してください。', {
          name: a.name,
          link,
        }),
        this.fetcher,
      );
    }
    return { status: 200, body: { ok: true } };
  }

  /** The link in the mail: a new password. Returns the account too, so the caller can log the player in and cut old connections */
  async reset(token: unknown, password: unknown, L: Locale): Promise<Reply & { account?: Account }> {
    const r = await this.accounts.resetWithToken(token, String(password ?? ''));
    return r.ok ? { status: 200, body: { ok: true }, account: r.account } : fail(400, r.reason, L);
  }

  /** Name + recovery code: a new password, and a fresh code (the old one is used up) */
  async byCode(name: unknown, code: unknown, password: unknown, L: Locale): Promise<Reply & { account?: Account }> {
    const r = await this.accounts.recoverWithCode(String(name ?? ''), String(code ?? ''), String(password ?? ''));
    return r.ok ? { status: 200, body: { ok: true, code: r.code }, account: r.account } : fail(400, r.reason, L);
  }

  /** The link in the confirmation mail */
  confirm(token: unknown, L: Locale): Reply {
    const a = this.accounts.confirmEmail(token);
    return a ? { status: 200, body: { ok: true } } : fail(400, 'このリンクは無効か、期限が切れています。もう一度、メールを送ってください', L);
  }
}
