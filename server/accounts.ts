import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { validRegistrationName } from '../src/shared/accountName';
import { AI_ID_BASE } from '../src/shared/sim/economy/aiCompanies';
import { isReservedName } from './reservedNames';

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
   * Recovery only (never shown, never exported to the next world): a keyed hash of the confirmed e-mail address (not the address itself),
   * and a keyed hash of the one-time recovery code. The address is typed again when recovering, hashed, matched, and the mail goes to the typed address.
   */
  eh?: string;
  rc?: string;
}

const kdf = (pw: string, salt: Buffer) => new Promise<Buffer>((res, rej) => scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))));

export const validPassword = (p: string) => p.length >= 6 && p.length <= 72;

/** Lower-cased and trimmed address, or null when it does not look like one (kept loose on purpose: the confirmation mail is the real check) */
export const normalizeEmail = (e: unknown): string | null => {
  if (typeof e !== 'string') return null;
  const v = e.trim().toLowerCase();
  return v.length <= 254 && /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[^\s@<>"',;:\\]{2,}$/.test(v) ? v : null;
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
  /** In follower mode, how often (ms) to check whether the live side's files changed */
  refreshMs?: number;
}

/** Per-world values kept in follower mode */
type Overlay = Pick<Account, 'color' | 'company' | 'bio' | 'last' | 'releaseSeen'>;

/** Account storage (a JSON file; writes go through a temporary file so they are atomic) */
export class Accounts {
  private list: Account[] = [];
  /** Indexes by ID and by lower-cased name, so a large number of accounts does not mean scanning everyone each time */
  private byIdMap = new Map<number, Account>();
  private byNameMap = new Map<string, Account>();
  private byEmailMap = new Map<string, Account>();
  /** Token signing key (stored in the data directory, so logins survive a server restart) */
  private secret: Buffer;
  /** The next account ID to hand out. IDs of deleted accounts are never reused (so a new person cannot inherit a previous player's facilities). Stored in its own file */
  private nextId = 1;
  private readonly idFile: string;
  /** State of follower mode (using the live side's accounts read-only) */
  private readonly followDir?: string;
  private readonly refreshMs: number;
  private readonly exportDir?: string;
  private overlay: Record<number, Partial<Overlay>> = {};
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
    this.refreshMs = opts.refreshMs ?? 1000;
    this.idFile = `${dirname(file)}/accounts.nextid`;
    if (this.followDir) {
      // The follower has no signing key at all (it can check next-world tokens only, with the per-account keys from the public export)
      this.secret = Buffer.alloc(0);
      mkdirSync(dirname(file), { recursive: true });
      const of = this.overlayFile();
      if (existsSync(of)) this.overlay = JSON.parse(readFileSync(of, 'utf8')) as Record<number, Partial<Overlay>>;
      this.loadShared();
      return;
    }
    if (existsSync(file)) this.list = JSON.parse(readFileSync(file, 'utf8')) as Account[];
    for (const a of this.list) this.index(a);
    const saved = existsSync(this.idFile) ? Number(readFileSync(this.idFile, 'utf8').trim()) : 0;
    this.nextId = Math.max(saved || 0, ...this.list.map((a) => a.id + 1), 1);
    const sf = `${dirname(file)}/token.secret`;
    if (existsSync(sf)) this.secret = Buffer.from(readFileSync(sf, 'utf8').trim(), 'hex');
    else {
      this.secret = randomBytes(32);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(sf, this.secret.toString('hex'), { mode: 0o600 });
    }
    this.exportPublic();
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

  /** Follower mode: re-read the live side's accounts.json and overlay this world's own values */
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

  /** Keyed hash of a normalized address (the key is the server's signing key, so a leaked accounts file alone cannot be matched against address lists) */
  emailHash(address: string): string {
    return createHmac('sha256', this.secret).update(`email|${address}`).digest('hex');
  }

  /** The account whose confirmed address is this one */
  byEmail(address: string): Account | undefined {
    const n = normalizeEmail(address);
    return n && !this.followDir ? this.byEmailMap.get(this.emailHash(n)) : undefined;
  }

  /** A signed, time-limited token for a mail link. `kind` keeps the kinds apart; `extra` is bound into the signature */
  private mailToken(kind: 'r' | 'e', a: Account, extra = ''): string {
    const body = `${kind}${a.id}.${Date.now() + MAIL_TOKEN_MS}${extra ? `.${extra}` : ''}`;
    return `${body}.${createHmac('sha256', this.secret)
      .update(`mail|${body}|${kind === 'r' ? a.hash.slice(0, 16) : ''}`)
      .digest('hex')
      .slice(0, 32)}`;
  }

  /** Check a mail token and return the account and the extra part. A reset token stops working once the password changes (so it is used once) */
  private readMailToken(kind: 'r' | 'e', t: unknown): { a: Account; extra: string } | null {
    if (typeof t !== 'string' || t.length > 200 || this.followDir) return null;
    const m = new RegExp(`^${kind}(\\d{1,9})\\.(\\d{10,15})(?:\\.([0-9a-f]{64}))?\\.([0-9a-f]{32})$`).exec(t);
    if (!m || Number(m[2]) < Date.now()) return null;
    const a = this.byId(Number(m[1]));
    if (!a || a.banned) return null;
    const body = t.slice(0, t.lastIndexOf('.'));
    const sig = createHmac('sha256', this.secret)
      .update(`mail|${body}|${kind === 'r' ? a.hash.slice(0, 16) : ''}`)
      .digest('hex')
      .slice(0, 32);
    return timingSafeEqual(Buffer.from(sig), Buffer.from(m[4])) ? { a, extra: m[3] ?? '' } : null;
  }

  /** Step 1 of registering an address: a token to put in the confirmation mail. Null when the address is invalid or another account has it */
  emailConfirmToken(id: number, address: unknown): { token: string; address: string } | null {
    const a = this.byId(id);
    const n = normalizeEmail(address);
    if (!a || !n || this.followDir) return null;
    const h = this.emailHash(n);
    const owner = this.byEmailMap.get(h);
    if (owner && owner.id !== id) return null;
    return { token: this.mailToken('e', a, h), address: n };
  }

  /** Step 2: the owner opened the link in the mail, so the address is confirmed and kept (as a hash only) */
  confirmEmail(token: unknown): Account | null {
    const r = this.readMailToken('e', token);
    if (!r || r.extra.length !== 64) return null;
    const owner = this.byEmailMap.get(r.extra);
    if (owner && owner.id !== r.a.id) return null;
    if (r.a.eh) this.byEmailMap.delete(r.a.eh);
    r.a.eh = r.extra;
    this.byEmailMap.set(r.extra, r.a);
    this.save();
    return r.a;
  }

  /** Forget the address (the owner confirms with the password at the caller) */
  clearEmail(id: number): boolean {
    const a = this.byId(id);
    if (!a || this.followDir) return false;
    if (a.eh) this.byEmailMap.delete(a.eh);
    a.eh = undefined;
    this.save();
    return true;
  }

  /** A link token for resetting the password of this account (mailed to the address the owner typed) */
  resetToken(a: Account): string {
    return this.mailToken('r', a);
  }

  /** Set a new password with a mailed reset token. Returns the account (to log in and cut old connections), or the reason */
  async resetWithToken(token: unknown, password: string): Promise<{ ok: true; account: Account } | { ok: false; reason: string }> {
    const r = this.readMailToken('r', token);
    if (!r) return { ok: false, reason: 'このリンクは無効か、期限が切れています。もう一度、メールを送ってください' };
    const why = await this.setPassword(r.a.id, password);
    return why ? { ok: false, reason: why } : { ok: true, account: r.a };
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
    const bytes = randomBytes(20);
    const chars = [...bytes].map((b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]);
    const code = [0, 5, 10, 15].map((i) => chars.slice(i, i + 5).join('')).join('-');
    a.rc = this.recoveryHash(code);
    this.save();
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

  /** Whether the account has an address / a recovery code (for the settings screen; the values themselves are never given out) */
  recoveryState(id: number): { hasEmail: boolean; hasCode: boolean } {
    const a = this.byId(id);
    return { hasEmail: !!a?.eh, hasCode: !!a?.rc };
  }

  /** The signature also mixes in part of the password hash (changing the password invalidates every earlier token) */
  private sign(body: string, a: Account): string {
    return createHmac('sha256', this.secret)
      .update(`${body}.${a.hash.slice(0, 16)}`)
      .digest('hex')
      .slice(0, 32);
  }

  private save(): void {
    if (this.followDir) {
      writeFileSync(this.overlayFile() + '.tmp', JSON.stringify(this.overlay));
      renameSync(this.overlayFile() + '.tmp', this.overlayFile());
      return;
    }
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file + '.tmp', JSON.stringify(this.list));
    renameSync(this.file + '.tmp', this.file);
    writeFileSync(this.idFile, String(this.nextId));
    this.exportPublic();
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
    this.save();
    return null;
  }

  releaseAtLogin(id: number, latest: number, hasCompany: boolean): number {
    const a = this.byId(id);
    if (!a) return 0;
    if (a.releaseSeen === undefined && !a.last && !hasCompany) this.markReleaseSeen(id, latest);
    return a.releaseSeen ?? 0;
  }

  markReleaseSeen(id: number, latest: number): void {
    const a = this.byId(id);
    if (!a || (a.releaseSeen ?? 0) >= latest) return;
    a.releaseSeen = latest;
    if (this.followDir) this.recordOverlay(a);
    this.save();
  }

  setLast(id: number, x: number, y: number): void {
    const a = this.byId(id);
    if (!a) return;
    a.last = { x, y };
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

  /** Register. There is no cap on the number of accounts (only concurrent connections are capped) */
  async register(name: string, password: string): Promise<{ ok: true; account: Account } | { ok: false; reason: string }> {
    const reason = this.registerProblem(name, password);
    if (reason) return { ok: false, reason };
    // IDs above this are kept for the computer-run companies (the tile owner layers are 16-bit)
    if (this.nextId >= AI_ID_BASE) return { ok: false, reason: '登録できる人数の上限に達しました' };
    const salt = randomBytes(16);
    const hash = await kdf(password, salt);
    const account: Account = {
      id: 0,
      name,
      salt: salt.toString('hex'),
      hash: hash.toString('hex'),
      createdAt: Date.now(),
      color: Math.floor(Math.random() * 0xffffff),
    };
    // There is an await (the hash computation) after the checks, so check once more right before saving that nobody registered the same name meanwhile
    if (this.byNameMap.has(name.toLowerCase())) return { ok: false, reason: 'その名前は使われています' };
    account.id = this.nextId++;
    this.list.push(account);
    this.index(account);
    this.save();
    return { ok: true, account };
  }

  async verify(name: string, password: string): Promise<Account | null> {
    if (this.followDir) return null; // the follower has no password hashes: logging in is done on the live side
    this.refresh();
    const a = this.byNameMap.get(name.toLowerCase());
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
    this.save();
    return true;
  }

  /** Remove an inappropriate company name and profile (the company name reverts to the account name) */
  clearText(id: number): boolean {
    if (this.followDir) return false;
    const a = this.byId(id);
    if (!a) return false;
    a.company = undefined;
    a.bio = undefined;
    this.save();
    return true;
  }

  /** Change the password (the owner confirms with the current one; an operator needs no confirmation). Changing it invalidates every issued token */
  async setPassword(id: number, password: string): Promise<string | null> {
    if (this.followDir) return 'パスワードの変更はメインワールドで行ってください';
    const a = this.byId(id);
    if (!a) return 'アカウントがありません';
    if (!validPassword(password)) return 'パスワードは6文字以上72文字以下です';
    const salt = randomBytes(16);
    const hash = await kdf(password, salt);
    a.salt = salt.toString('hex');
    a.hash = hash.toString('hex');
    this.save();
    return null;
  }

  /** Delete the account (the caller cleans up the world's company data) */
  remove(id: number): boolean {
    if (this.followDir) return false;
    const a = this.byId(id);
    if (!a) return false;
    this.list = this.list.filter((x) => x.id !== id);
    this.byIdMap.delete(id);
    this.byNameMap.delete(a.name.toLowerCase());
    if (a.eh) this.byEmailMap.delete(a.eh);
    this.save();
    return true;
  }
}
