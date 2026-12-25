import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Accounts, Account, Credentials } from './accounts';
import { normalizeEmail } from './accounts';
import { sendMail, type MailConfig } from './mail';
import type { Locale } from '../src/shared/i18n';

/** What an endpoint answers: the HTTP status and the JSON body */
export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

const fail = (status: number, reason: string, L: Locale): Reply => ({ status, body: { ok: false, reason: L.tr(reason) } });

/** How long a mailed code works, how many wrong tries it takes, and how many may wait at once */
const CODE_MS = 30 * 60_000;
const CODE_TRIES = 5;
const MAX_WAITING = 2000;

/** Something waiting for the code that was mailed to `address`. In memory only: a restart means asking for a new code */
interface Waiting {
  address: string;
  /** Null when no code was sent, because the address already has an account (its owner was told by mail; the screen is not told) */
  code: Buffer | null;
  tries: number;
  until: number;
  /** A sign-up */
  signup?: { name: string; cred: Credentials };
  /** A change of address: the account */
  account?: number;
}

const BAD_CODE = '確認コードが正しくないか、有効期限が切れています。入力した番号を確かめるか、最初からやり直してください';
const codeHash = (id: string, code: string): Buffer => createHash('sha256').update(`${id}|${code}`).digest();

/**
 * Everything about accounts that goes through mail: signing up (a code confirms the address before the account is made), changing the address, and
 * "forgot my name or password"; and the one-time recovery code. Everything that sends mail answers the same way whether or not the address has an
 * account, so the screens cannot be used to find out who has registered.
 */
export class Recovery {
  /** Mails sent per address hash in the last hour (an address cannot be flooded with mail from this server) */
  private sent = new Map<string, number[]>();
  private waiting = new Map<string, Waiting>();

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

  /** Mail a code to an address and wait for it. The answer has the ID to send back with the code */
  private async askCode(address: string, forWhat: Pick<Waiting, 'signup' | 'account'>, L: Locale): Promise<Reply> {
    if (!this.mail) return fail(503, '現在、メールを送信できません', L);
    if (!this.allowMail(address)) return fail(429, 'このメールアドレスには、しばらくメールを送れません。時間をおいてください', L);
    const id = randomBytes(16).toString('hex');
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const owner = this.accounts.byEmail(address);
    const sent = owner
      ? await sendMail(
          this.mail,
          address,
          L.tr('Rivalines: このメールアドレスは登録済みです'),
          L.tr(
            'このメールアドレスは、アカウント「{name}」に登録されています。新しい登録や変更は行っていません。パスワードを忘れたときは、ログイン画面の「名前やパスワードを忘れた方へ」から再設定できます。\n\n心当たりがない場合は、このメールを無視してください。',
            { name: owner.name },
          ),
          this.fetcher,
        )
      : await sendMail(
          this.mail,
          address,
          L.tr('Rivalines: 確認コード {code}', { code }),
          L.tr('確認コードは {code} です。30分以内に、Rivalines の画面に入力してください。\n\n心当たりがない場合は、このメールを無視してください。', { code }),
          this.fetcher,
        );
    if (!sent) return fail(502, 'メールを送れませんでした。しばらくしてからもう一度お試しください', L);
    const now = Date.now();
    for (const [k, w] of this.waiting) if (w.until < now || this.waiting.size >= MAX_WAITING) this.waiting.delete(k); // oldest first
    this.waiting.set(id, { ...forWhat, address, code: owner ? null : codeHash(id, code), tries: 0, until: now + CODE_MS });
    return { status: 200, body: { ok: true, pending: id } };
  }

  /** The right code takes the waiting entry away (it works once) */
  private takeCode(id: unknown, code: unknown, ok: (w: Waiting) => boolean): Waiting | null {
    const w = typeof id === 'string' ? this.waiting.get(id) : undefined;
    if (!w || !ok(w)) return null;
    if (w.until < Date.now() || ++w.tries > CODE_TRIES) {
      this.waiting.delete(id as string);
      return null;
    }
    const typed = String(code ?? '')
      .normalize('NFKC')
      .replace(/\D/g, ''); // full-width digits and spaces are fine
    if (!w.code || !timingSafeEqual(w.code, codeHash(id as string, typed))) return null;
    this.waiting.delete(id as string);
    return w;
  }

  /** Sign-up, step 1: nothing is made yet. The caller has checked the name and the password (registerProblem) */
  async startSignup(name: string, password: string, email: unknown, L: Locale): Promise<Reply> {
    const address = normalizeEmail(email);
    if (!address) return fail(400, 'メールアドレスが正しくありません', L);
    return this.askCode(address, { signup: { name, cred: await this.accounts.credentials(password) } }, L);
  }

  /** Sign-up, step 2: the code is right, so the account is made */
  finishSignup(id: unknown, code: unknown, L: Locale): Reply & { account?: Account } {
    const w = this.takeCode(id, code, (x) => !!x.signup);
    if (!w) return fail(400, BAD_CODE, L);
    const r = this.accounts.create(w.signup!.name, w.signup!.cred, w.address);
    return r.ok ? { status: 200, body: { ok: true }, account: r.account } : fail(400, r.reason, L);
  }

  /** Change of address, step 1 (the caller has checked the password): a code goes to the new address */
  async startChange(a: Account, email: unknown, L: Locale): Promise<Reply> {
    const address = normalizeEmail(email);
    if (!address) return fail(400, 'メールアドレスが正しくありません', L);
    return this.askCode(address, { account: a.id }, L);
  }

  /** Change of address, step 2. The old address is told, in case it was not the owner who changed it */
  async finishChange(a: Account, id: unknown, code: unknown, L: Locale): Promise<Reply> {
    const w = this.takeCode(id, code, (x) => x.account === a.id);
    if (!w) return fail(400, BAD_CODE, L);
    const old = this.accounts.emailOf(a.id);
    if (!this.accounts.setEmail(a.id, w.address)) return fail(400, 'そのメールアドレスは、ほかのアカウントで使われています', L);
    if (old && old !== w.address && this.mail)
      await sendMail(
        this.mail,
        old,
        L.tr('Rivalines: メールアドレスが変更されました'),
        L.tr('アカウント「{name}」のメールアドレスが、別のアドレスに変更されました。心当たりがない場合は、パスワードを変更し、Discord で運営者に連絡してください。', {
          name: a.name,
        }),
        this.fetcher,
      );
    return { status: 200, body: { ok: true } };
  }

  /** "Forgot": mail the account name and a reset link to the address typed. Always the same answer */
  async forgot(email: unknown, L: Locale): Promise<Reply> {
    if (!this.mail) return fail(503, '現在、メールを送信できません', L);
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
}
