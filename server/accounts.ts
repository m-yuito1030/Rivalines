import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { validRegistrationName } from '../src/shared/accountName';
import { AI_ID_BASE } from '../src/shared/sim/economy/aiCompanies';
import { AccountStore } from './accountStore';
import type { EmailVault } from './emailVault';
import { isReservedName } from './reservedNames';
import { OPERATOR, SYSTEM } from './sqlite';

export interface Account {
  id: number;
  name: string;
  salt: string;
  hash: string;
  createdAt: number;
  releaseSeen?: number;
  /** Company color */
  color: number;
  /** Company name (display name; falls back to the account name) and profile (self-introduction) */
  company?: string;
  bio?: string;
  /** Last place viewed (tile). The next login starts here */
  last?: { x: number; y: number };
  /** Suspension (ban). The reason is shown to the player */
  banned?: { reason: string; at: number };
  /**
   * Only on a follower (the next-version world): the key that verifies this account's tokens for the next world. It is derived on the live side
   * from the signing key with a one-way function, so the next world cannot make (or check) a live token from it.
   */
  nk?: string;
  /**
   * Never exported to the next world, never shown to other players: a keyed hash of the confirmed e-mail address (to find the account by it),
   * the address itself encrypted (see emailVault.ts), and a keyed hash of the one-time recovery code.
   */
  eh?: string;
  sealed?: string;
  rc?: string;
}

const kdf = (pw: string, salt: Buffer) => new Promise<Buffer>((res, rej) => scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))));

export const validPassword = (p: string) => p.length >= 6 && p.length <= 72;

/**
 * Lower-cased and trimmed address, or null. Only plain addresses at a real domain name: a mail server reads forms such as a%b.com@[127.0.0.1],
 * b.com!a@… or a@b.com. as another address, which would get around the limits per address
 */
export const normalizeEmail = (e: unknown): string | null => {
  if (typeof e !== 'string') return null;
  const v = e.trim().toLowerCase();
  return v.length <= 254 && /^(?!-)[a-z0-9._+'-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(v) ? v : null;
};

const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O/1/I
const MAIL_TOKEN_MS = 30 * 60 * 1000;

/** Account storage settings */
export interface AccountsOptions {
  /**
   * Follower mode: use the accounts owned by another server (the live one), read-only. Reads accounts.public.json from that directory: the names,
   * colors, suspensions and per-account next-world token keys, but never the password hashes or the live signing key.
   * Registration, logins, bans, and password changes can only be done on the live side. Only the per-world values (company name, profile, color, last place) are kept, in profiles.json in this world's own data directory.
   */
  followFrom?: string;
  /** Live side: write the public part of the accounts (accounts.public.json) into this directory every time the accounts are saved. The next world reads it */
  exportTo?: string;
  /** Encrypts the addresses. Without it no address can be registered */
  vault?: EmailVault;
  /** Live side: wait this long (ms) before writing the public part, so that many saves in a row write it once. 0 = at once */
  exportDelayMs?: number;
  /** In follower mode, how often (ms) to check whether the live side's files changed */
  refreshMs?: number;
}

/** A salted password hash */
export type Credentials = Pick<Account, 'salt' | 'hash'>;

/** Per-world values kept in follower mode */
type Overlay = Pick<Account, 'color' | 'company' | 'bio' | 'last' | 'releaseSeen'>;

/** The accounts, held in memory and kept in SQLite (see accountStore.ts) */
export class Accounts {
  private list: Account[] = [];
  /** Indexes by ID and by lower-cased name, so a large number of accounts does not mean scanning everyone each time */
  private byIdMap = new Map<number, Account>();
  private byNameMap = new Map<string, Account>();
  private byEmailMap = new Map<string, Account>();
  /** Token signing key (stored in the data directory, so logins survive a server restart) */
  private secret: Buffer;
  /** The next account ID to hand out. IDs of deleted accounts are never reused (so a new person cannot inherit a previous player's facilities). Stored with the accounts */
  private nextId = 1;
  private readonly store?: AccountStore;
  /** State of follower mode (using the live side's accounts read-only) */
  private readonly followDir?: string;
  private readonly refreshMs: number;
  private readonly exportDir?: string;
  private readonly vault?: EmailVault;
  private overlay: Record<number, Partial<Overlay>> = {};
  /** Accounts changed since the last successful save, and who changed each: only these are written (a failed save is tried again with the next one) */
  private dirty = new Map<number, number>();
  private exportTimer: NodeJS.Timeout | null = null;
  private readonly exportDelayMs: number;
  private sharedMtime = 0;
  private checkedAt = 0;

  /** Whether this is follower mode (registration, bans, and password changes are not possible) */
  get readOnly(): boolean {
    return !!this.followDir;
  }

  constructor(
    private file: string,
    opts: AccountsOptions = {},
  ) {
    this.followDir = opts.followFrom;
    this.exportDir = opts.exportTo;
    this.vault = opts.vault;
    this.refreshMs = opts.refreshMs ?? 1000;
    this.exportDelayMs = opts.exportDelayMs ?? 0;
    if (this.followDir) {
      // The follower has no signing key at all (it can check next-world tokens only, with the per-account keys from the public export)
      this.secret = Buffer.alloc(0);
      mkdirSync(dirname(file), { recursive: true });
      const of = this.overlayFile();
      if (existsSync(of)) this.overlay = JSON.parse(readFileSync(of, 'utf8')) as Record<number, Partial<Overlay>>;
      this.loadShared();
      return;
    }
    this.store = new AccountStore(file);
    const kept = this.store.load();
    this.list = kept.list;
    for (const a of this.list) this.index(a);
    this.nextId = this.list.reduce((n, a) => Math.max(n, a.id + 1), kept.nextId);
    const sf = `${dirname(file)}/token.secret`;
    if (existsSync(sf)) this.secret = Buffer.from(readFileSync(sf, 'utf8').trim(), 'hex');
    else {
      this.secret = randomBytes(32);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(sf, this.secret.toString('hex'), { mode: 0o600 });
    }
    this.checkEmails();
    this.exportPublic();
  }

  /**
   * The hash that finds an account by its address is made with EMAIL_KEY. Make it again from the stored address when it does not match (the key of the
   * hash used to be token.secret). An address that does not open means a wrong EMAIL_KEY: stop, or new addresses would be stored with a second key
   */
  private checkEmails(): void {
    if (!this.vault) return;
    for (const a of this.list) {
      if (!a.sealed) continue;
      const address = this.vault.open(a.id, a.sealed);
      if (address === null) throw new Error('EMAIL_KEY が、保存済みのメールアドレスの鍵と違います。元の EMAIL_KEY に戻してください');
      const eh = this.emailHash(address);
      if (a.eh === eh) continue;
      if (a.eh) this.byEmailMap.delete(a.eh);
      a.eh = eh;
      this.byEmailMap.set(eh, a);
      this.dirty.set(a.id, SYSTEM);
    }
    if (this.dirty.size) this.save();
  }

  /** Never hand out an ID up to this one (the world may know IDs that an older copy of the accounts does not) */
  reserveIds(upTo: number): void {
    if (!this.followDir && upTo < AI_ID_BASE) this.nextId = Math.max(this.nextId, upTo + 1);
  }

  /** Whether this ID belonged to an account that was deleted (and is not just unknown, as when the accounts come from an older copy than the world) */
  wasDeleted(id: number): boolean {
    if (this.byId(id) || !this.list.length) return false;
    return this.followDir ? id < this.list.reduce((n, a) => Math.max(n, a.id), 0) : id < this.nextId;
  }

  /** How many more accounts can be made */
  get idsLeft(): number {
    return AI_ID_BASE - this.nextId;
  }

  /** Live side: the part of the accounts the next world may see (no password hashes, no signing key), with each account's next-world token key */
  private exportPublic(): void {
    if (!this.exportDir) return;
    const out = this.list.map((a) => ({ id: a.id, name: a.name, createdAt: a.createdAt, color: a.color, company: a.company, bio: a.bio, banned: a.banned, nk: this.nextKey(a) }));
    mkdirSync(this.exportDir, { recursive: true });
    const f = `${this.exportDir}/accounts.public.json`;
    writeFileSync(f + '.tmp', JSON.stringify(out));
    renameSync(f + '.tmp', f);
  }

  /** The key that checks one account's tokens in the next world. Changing the password changes it (so the earlier next-world tokens stop working) */
  private nextKey(a: Account): string {
    return createHmac('sha256', this.secret)
      .update(`next-token-key|${a.id}|${a.hash.slice(0, 16)}`)
      .digest('hex');
  }

  private overlayFile(): string {
    return `${dirname(this.file)}/profiles.json`;
  }

  /** Follower mode: re-read the live side's public export and overlay this world's own values */
  private loadShared(): void {
    const sharedFile = `${this.followDir}/accounts.public.json`;
    // The records have no password hash or salt (placeholders keep the shape of Account; verify() refuses to work on a follower)
    this.list = existsSync(sharedFile)
      ? (JSON.parse(readFileSync(sharedFile, 'utf8')) as Partial<Account>[]).map((r) => ({ salt: '', hash: '', createdAt: 0, color: 0, ...r }) as Account)
      : [];
    this.sharedMtime = existsSync(sharedFile) ? statSync(sharedFile).mtimeMs : 0;
    this.byIdMap.clear();
    this.byNameMap.clear();
    for (const raw of this.list) {
      const o = this.overlay[raw.id] ?? {};
      const a: Account = { ...raw };
      if (o.color !== undefined) a.color = o.color;
      if ('company' in o) a.company = o.company || undefined;
      if ('bio' in o) a.bio = o.bio || undefined;
      a.releaseSeen = o.releaseSeen;
      if (o.last) a.last = o.last;
      this.index(a);
    }
  }

  /** Follower mode: re-read the live side's files if they changed (so registrations and bans take effect immediately) */
  private refresh(): void {
    if (!this.followDir) return;
    const now = Date.now();
    if (now - this.checkedAt < this.refreshMs) return;
    this.checkedAt = now;
    const sharedFile = `${this.followDir}/accounts.public.json`;
    const m = existsSync(sharedFile) ? statSync(sharedFile).mtimeMs : 0;
    if (m !== this.sharedMtime) this.loadShared();
  }

  /** Follower mode: record this world's own values */
  private recordOverlay(a: Account): void {
    this.overlay[a.id] = { color: a.color, company: a.company ?? '', bio: a.bio ?? '', last: a.last, releaseSeen: a.releaseSeen };
  }

  private index(a: Account): void {
    this.byIdMap.set(a.id, a);
    this.byNameMap.set(a.name.toLowerCase(), a);
    if (a.eh) this.byEmailMap.set(a.eh, a);
  }

  /** Keyed hash of a normalized address (the key comes from EMAIL_KEY, so a leaked data folder cannot be matched against address lists) */
  emailHash(address: string): string {
    return this.vault ? this.vault.lookup(address) : createHmac('sha256', this.secret).update(`email|${address}`).digest('hex');
  }

  /** The account whose confirmed address is this one */
  byEmail(address: string): Account | undefined {
    const n = normalizeEmail(address);
    return n && !this.followDir ? this.byEmailMap.get(this.emailHash(n)) : undefined;
  }

  /** A signed, time-limited token for the password-reset link */
  private mailToken(a: Account): string {
    const body = `r${a.id}.${Date.now() + MAIL_TOKEN_MS}`;
    return `${body}.${createHmac('sha256', this.secret)
      .update(`mail|${body}|${a.hash.slice(0, 16)}|${a.eh ?? ''}`)
      .digest('hex')
      .slice(0, 32)}`;
  }

  /** Check a reset token. It stops working once the password changes (so it is used once) or the address changes */
  private readMailToken(t: unknown): Account | null {
    if (typeof t !== 'string' || t.length > 200 || this.followDir) return null;
    const m = /^r(\d{1,9})\.(\d{10,15})\.([0-9a-f]{32})$/.exec(t);
    if (!m || Number(m[2]) < Date.now()) return null;
    const a = this.byId(Number(m[1]));
    if (!a || a.banned) return null;
    const body = t.slice(0, t.lastIndexOf('.'));
    const sig = createHmac('sha256', this.secret)
      .update(`mail|${body}|${a.hash.slice(0, 16)}|${a.eh ?? ''}`)
      .digest('hex')
      .slice(0, 32);
    return timingSafeEqual(Buffer.from(sig), Buffer.from(m[3])) ? a : null;
  }

  /** Put a confirmed address on an account (hash to find it, encrypted to show and mail it) */
  private attachEmail(a: Account, address: string): void {
    const n = normalizeEmail(address);
    if (!n || !this.vault) throw new Error('メールアドレスを保存できません(EMAIL_KEY がありません)');
    const sealed = this.vault.seal(a.id, n);
    if (a.eh) this.byEmailMap.delete(a.eh);
    a.eh = this.emailHash(n);
    a.sealed = sealed;
    this.byEmailMap.set(a.eh, a);
  }

  /** Change the address to one the owner has just confirmed. False when another account has it */
  setEmail(id: number, address: string): boolean {
    const a = this.byId(id);
    if (!a || this.followDir) return false;
    const owner = this.byEmail(address);
    if (owner && owner.id !== id) return false;
    this.attachEmail(a, address);
    this.save(id);
    return true;
  }

  /** The account's address in the clear (null: none, or it cannot be opened with this key) */
  emailOf(id: number): string | null {
    const a = this.byId(id);
    return a?.sealed && this.vault ? this.vault.open(id, a.sealed) : null;
  }

  /** A link token for resetting the password of this account (mailed to the address the owner typed) */
  resetToken(a: Account): string {
    return this.mailToken(a);
  }

  /** Set a new password with a mailed reset token. Returns the account (to log in and cut old connections), or the reason */
  async resetWithToken(token: unknown, password: string): Promise<{ ok: true; account: Account } | { ok: false; reason: string }> {
    const a = this.readMailToken(token);
    if (!a) return { ok: false, reason: 'このリンクは無効か、期限が切れています。もう一度、メールを送ってください' };
    const why = await this.setPassword(a.id, password);
    return why ? { ok: false, reason: why } : { ok: true, account: a };
  }

  private recoveryHash(code: string): string {
    return createHmac('sha256', this.secret)
      .update(`recovery|${code.replace(/[^0-9A-Za-z]/g, '').toUpperCase()}`)
      .digest('hex');
  }

  /** Make (or replace) the account's one-time recovery code. It is returned once and only a keyed hash is kept */
  issueRecoveryCode(id: number): string | null {
    const a = this.byId(id);
    if (!a || this.followDir) return null;
    const code = this.newRecoveryCode(a);
    this.save(id);
    return code;
  }

  /** Put a new recovery code on the account, without writing it yet */
  private newRecoveryCode(a: Account): string {
    const bytes = randomBytes(20);
    const chars = [...bytes].map((b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]);
    const code = [0, 5, 10, 15].map((i) => chars.slice(i, i + 5).join('')).join('-');
    a.rc = this.recoveryHash(code);
    return code;
  }

  /** Set a new password with the name and the recovery code. The code is used up: a new one is returned */
  async recoverWithCode(name: string, code: string, password: string): Promise<{ ok: true; account: Account; code: string } | { ok: false; reason: string }> {
    const bad = { ok: false as const, reason: '名前または復旧コードが違います' };
    if (this.followDir) return { ok: false, reason: 'パスワードの変更はメインワールドで行ってください' };
    const a = this.byNameMap.get(name.toLowerCase());
    const given = Buffer.from(this.recoveryHash(code), 'hex');
    // Same work whether or not the account exists or has a code (no probing of names)
    const ok = a?.rc ? timingSafeEqual(given, Buffer.from(a.rc, 'hex')) : false;
    if (!a || !ok || a.banned) return bad;
    const why = await this.setPassword(a.id, password);
    if (why) return { ok: false, reason: why };
    return { ok: true, account: a, code: this.issueRecoveryCode(a.id)! };
  }

  /** The account's address and whether it has a recovery code (for the settings screen; only its owner, after the password, may get this) */
  recoveryState(id: number): { hasEmail: boolean; email: string | null; hasCode: boolean } {
    const a = this.byId(id);
    return { hasEmail: !!a?.eh, email: this.emailOf(id), hasCode: !!a?.rc };
  }

  /** The signature also mixes in part of the password hash (changing the password invalidates every earlier token) */
  private sign(body: string, a: Account): string {
    return createHmac('sha256', this.secret)
      .update(`${body}.${a.hash.slice(0, 16)}`)
      .digest('hex')
      .slice(0, 32);
  }

  /** Write the accounts that changed. `id`: the one that has just changed, `by` whom (its owner, unless told) */
  private save(id?: number, by = id): void {
    if (id !== undefined) this.dirty.set(id, by!);
    if (this.followDir) {
      writeFileSync(this.overlayFile() + '.tmp', JSON.stringify(this.overlay));
      renameSync(this.overlayFile() + '.tmp', this.overlayFile());
      return;
    }
    if (!this.dirty.size) return;
    this.store!.save(
      [...this.dirty].map(([i, who]) => [i, this.byIdMap.get(i), who] as const),
      this.nextId,
    );
    this.dirty.clear();
    if (!this.exportDelayMs) return this.tryExport();
    this.exportTimer ??= setTimeout(() => this.exportNow(), this.exportDelayMs).unref();
  }

  /** Write the public part if it is waiting to be written (also at shutdown) */
  exportNow(): void {
    if (!this.exportTimer) return;
    clearTimeout(this.exportTimer);
    this.exportTimer = null;
    this.tryExport();
  }

  /** The accounts themselves are stored already: a failure here is not a failure of the change */
  private tryExport(): void {
    try {
      this.exportPublic();
    } catch (e) {
      console.error('[accounts] テストワールド用の書き出しに失敗しました:', (e as Error).message);
    }
  }

  /** Follower mode: forget what this world keeps about accounts that no longer exist */
  dropGoneProfiles(): void {
    if (!this.followDir || !this.count) return;
    const gone = Object.keys(this.overlay).filter((id) => !this.byIdMap.has(Number(id)));
    for (const id of gone) delete this.overlay[Number(id)];
    if (gone.length) this.save();
  }

  /** Set company name, profile, and color. On invalid input, returns the reason */
  setProfile(id: number, p: { company?: unknown; bio?: unknown; color?: unknown }): string | null {
    const a = this.byId(id);
    if (!a) return 'アカウントがありません';
    const clean = (s: unknown, max: number): string | null => {
      if (typeof s !== 'string') return null;
      const v = s.replace(/[\u0000-\u001f\u007f<>]/g, '').trim(); // strip control characters and tags
      return [...v].length > max ? null : v;
    };
    const company = clean(p.company, 20);
    const bio = clean(p.bio, 120);
    if (company === null) return '会社名は20文字までです';
    if (company && isReservedName(company)) return 'その名前は使われています'; // hide the reason for the ban: use the same wording as "already taken"
    if (bio === null) return 'プロフィールは120文字までです';
    if (!Number.isInteger(p.color) || (p.color as number) < 0 || (p.color as number) > 0xffffff) return '色が正しくありません';
    a.company = company || undefined;
    a.bio = bio || undefined;
    a.color = p.color as number;
    if (this.followDir) this.recordOverlay(a);
    this.save(id);
    return null;
  }

  releaseAtLogin(id: number, latest: number, hasCompany: boolean): number {
    const a = this.byId(id);
    if (!a) return 0;
    if (a.releaseSeen === undefined && !a.last && !hasCompany) {
      // Written with the next save (at the latest when they leave), not now: losing it only means the release notes are shown once
      a.releaseSeen = latest;
      this.dirty.set(id, id);
      if (this.followDir) this.recordOverlay(a);
    }
    return a.releaseSeen ?? 0;
  }

  markReleaseSeen(id: number, latest: number): void {
    const a = this.byId(id);
    if (!a || (a.releaseSeen ?? 0) >= latest) return;
    a.releaseSeen = latest;
    if (this.followDir) this.recordOverlay(a);
    this.save(id);
  }

  setLast(id: number, x: number, y: number): void {
    const a = this.byId(id);
    if (!a) return;
    a.last = { x, y };
    this.dirty.set(id, id);
    if (this.followDir) this.recordOverlay(a);
  }

  /** Save (on disconnect and periodically) */
  flush(): void {
    this.save();
  }

  get count(): number {
    this.refresh();
    return this.list.length;
  }

  /** Every account (for the operator's screen) */
  all(): readonly Account[] {
    this.refresh();
    return this.list.map((a) => this.byIdMap.get(a.id) ?? a);
  }

  byId(id: number): Account | undefined {
    this.refresh();
    return this.byIdMap.get(id);
  }

  /** Why a registration would fail right now (or null), without changing anything. Lets the caller refuse before it spends any allowance */
  registerProblem(name: string, password: string): string | null {
    if (this.followDir) return '新規登録はメインワールドで行ってください(同じ名前とパスワードで、こちらでも遊べます)';
    if (!validRegistrationName(name)) return '半角英数字とアンダースコア(_)で名前を2〜16文字にしてください。';
    if (isReservedName(name)) return 'その名前は使われています'; // Use the same wording as for a name already taken.
    if (!validPassword(password)) return 'パスワードは6文字以上です';
    if (this.byNameMap.has(name.toLowerCase())) return 'その名前は使われています';
    return null;
  }

  /** Register (on a server without mail). There is no cap on the number of accounts (only concurrent connections are capped). The one-time recovery code is
   * written together with the account: every write waits for the disk, and everyone in the game waits with it */
  async register(name: string, password: string): Promise<{ ok: true; account: Account; recoveryCode: string } | { ok: false; reason: string }> {
    const reason = this.registerProblem(name, password);
    if (reason) return { ok: false, reason };
    let recoveryCode = '';
    const r = this.create(name, await this.credentials(password), undefined, (a) => (recoveryCode = this.newRecoveryCode(a)));
    return r.ok ? { ...r, recoveryCode } : r;
  }

  /** The password's hash, worked out before the account exists (a sign-up waiting for its confirmation code never holds the password itself) */
  async credentials(password: string): Promise<Credentials> {
    const salt = randomBytes(16);
    return { salt: salt.toString('hex'), hash: (await kdf(password, salt)).toString('hex') };
  }

  /** Make the account. `address` is one its owner has confirmed. Everything is checked again here: time has passed since registerProblem().
   * `prepare` fills in more of the account before it is written */
  create(name: string, cred: Credentials, address?: string, prepare?: (a: Account) => void): { ok: true; account: Account } | { ok: false; reason: string } {
    if (this.followDir) return { ok: false, reason: '新規登録はメインワールドで行ってください(同じ名前とパスワードで、こちらでも遊べます)' };
    if (this.byNameMap.has(name.toLowerCase())) return { ok: false, reason: 'その名前は使われています' };
    if (address && this.byEmail(address)) return { ok: false, reason: 'そのメールアドレスは、ほかのアカウントで使われています' };
    // IDs above this are kept for the computer-run companies (the tile owner layers are 16-bit)
    if (this.nextId >= AI_ID_BASE) return { ok: false, reason: '登録できる人数の上限に達しました' };
    const account: Account = { id: this.nextId, name, ...cred, createdAt: Date.now(), color: Math.floor(Math.random() * 0xffffff) };
    if (address) this.attachEmail(account, address);
    prepare?.(account);
    this.nextId++;
    this.list.push(account);
    this.index(account);
    try {
      this.save(account.id);
    } catch (e) {
      // Not stored: the player is told it failed, so the name and the address must be free again. The ID stays used
      this.forget(account);
      this.dirty.delete(account.id);
      throw e;
    }
    return { ok: true, account };
  }

  /** The account someone means at login: its name, or its confirmed address */
  forLogin(who: string): Account | undefined {
    return this.byName(who) ?? (who.includes('@') ? this.byEmail(who) : undefined);
  }

  /** `who` is the name or the confirmed address */
  async verify(who: string, password: string): Promise<Account | null> {
    if (this.followDir) return null; // the follower has no password hashes: logging in is done on the live side
    this.refresh();
    const a = this.forLogin(who);
    // Take the same time even for a name that does not exist (defends against username probing)
    const salt = a ? Buffer.from(a.salt, 'hex') : Buffer.alloc(16);
    const h = await kdf(password, salt);
    if (!a) return null;
    return timingSafeEqual(h, Buffer.from(a.hash, 'hex')) ? a : null;
  }

  /** Login token (account ID, expiry, signature). The server keeps no state, so it stays valid across restarts */
  /** A value that changes when the password changes. A connection remembers it and is cut once it no longer matches */
  sessionStamp(id: number): string {
    const a = this.byId(id);
    if (!a) return '';
    return (this.followDir ? a.nk : a.hash?.slice(0, 16)) ?? '';
  }

  issueToken(id: number): string {
    const a = this.byId(id);
    if (!a || this.followDir) return '';
    const body = `${id}.${Date.now() + 14 * 24 * 3600 * 1000}`;
    return `${body}.${this.sign(body, a)}`;
  }

  /** Token for the next world (live side only): `n.id.expiry.signature`, signed with the account's own next-world key. The live signing key is not in it */
  issueNextToken(id: number): string {
    const a = this.byId(id);
    if (!a || this.followDir) return '';
    const body = `n.${id}.${Date.now() + 14 * 24 * 3600 * 1000}`;
    return `${body}.${createHmac('sha256', Buffer.from(this.nextKey(a), 'hex'))
      .update(body)
      .digest('hex')
      .slice(0, 32)}`;
  }

  /** The follower checks a next-world token with the account's key from the public export */
  private fromNextToken(t: string): Account | null {
    const m = /^n\.(\d{1,9})\.(\d{10,15})\.([0-9a-f]{32})$/.exec(t);
    if (!m) return null;
    const a = this.byId(Number(m[1]));
    if (!a || a.banned || !a.nk) return null;
    const sig = createHmac('sha256', Buffer.from(a.nk, 'hex')).update(`n.${m[1]}.${m[2]}`).digest('hex').slice(0, 32);
    return timingSafeEqual(Buffer.from(sig), Buffer.from(m[3])) && Number(m[2]) >= Date.now() ? a : null;
  }

  fromToken(t: string): Account | null {
    if (this.followDir) return this.fromNextToken(t);
    const m = /^(\d{1,9})\.(\d{10,15})\.([0-9a-f]{32})$/.exec(t);
    if (!m) return null;
    const a = this.byId(Number(m[1]));
    if (!a || a.banned) return null;
    const ok = timingSafeEqual(Buffer.from(this.sign(`${m[1]}.${m[2]}`, a)), Buffer.from(m[3]));
    return ok && Number(m[2]) >= Date.now() ? a : null;
  }

  byName(name: string): Account | undefined {
    this.refresh();
    return this.byNameMap.get(name.toLowerCase());
  }

  /** Find an account by name (or #ID) */
  find(who: string): Account | undefined {
    return /^#\d+$/.test(who) ? this.byId(Number(who.slice(1))) : this.byName(who);
  }

  /** Suspend / lift the suspension */
  setBan(id: number, reason: string | null): boolean {
    if (this.followDir) return false; // suspending and lifting can only be done on the live side
    const a = this.byId(id);
    if (!a) return false;
    a.banned = reason === null ? undefined : { reason: reason.slice(0, 100), at: Date.now() };
    this.save(id, OPERATOR);
    return true;
  }

  /** Remove an inappropriate company name and profile (the company name reverts to the account name) */
  clearText(id: number): boolean {
    if (this.followDir) return false;
    const a = this.byId(id);
    if (!a) return false;
    a.company = undefined;
    a.bio = undefined;
    this.save(id, OPERATOR);
    return true;
  }

  /** Change the password (the owner confirms with the current one; an operator needs no confirmation). Changing it invalidates every issued token */
  async setPassword(id: number, password: string, by = id): Promise<string | null> {
    if (this.followDir) return 'パスワードの変更はメインワールドで行ってください';
    const a = this.byId(id);
    if (!a) return 'アカウントがありません';
    if (!validPassword(password)) return 'パスワードは6文字以上72文字以下です';
    const salt = randomBytes(16);
    const hash = await kdf(password, salt);
    a.salt = salt.toString('hex');
    a.hash = hash.toString('hex');
    // Someone who knew the old password may have made a recovery code. Without an address the code is the owner's only way back in, so it stays then
    if (a.eh) a.rc = undefined;
    this.save(id, by);
    return null;
  }

  /** Delete the account (the caller cleans up the world's company data) */
  remove(id: number, by = id): boolean {
    if (this.followDir) return false;
    const a = this.byId(id);
    if (!a) return false;
    this.forget(a);
    this.save(id, by);
    return true;
  }

  private forget(a: Account): void {
    this.list = this.list.filter((x) => x.id !== a.id);
    this.byIdMap.delete(a.id);
    this.byNameMap.delete(a.name.toLowerCase());
    if (a.eh) this.byEmailMap.delete(a.eh);
  }
}
