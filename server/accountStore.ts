/**
 * Where the accounts are kept: SQLite (accounts.db, beside the old accounts.json). `Accounts` holds everything in memory and calls save();
 * only the accounts that changed are written, all in one transaction.
 *
 * Moving from the JSON file happens once, at the first start: the accounts are copied in one transaction, read back and compared, and the JSON file is
 * renamed to accounts.json.before-db, which is deleted after KEEP_OLD_DAYS (it holds people who have left since). A short note stays in its place as
 * accounts.json: a version from before the database cannot read it and stops, instead of starting with no accounts. To go back to a version that reads JSON, run server/accountsExport.ts.
 * Unlike the long-term records, a problem here stops the server: starting with no accounts would let anyone take the names of existing players.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { Account } from './accounts';
import { AUDIT, SYSTEM, openDatabase, transaction, upsert } from './sqlite';

/** Schema steps, applied in order. Never edit one that was released: add another */
export const MIGRATIONS = [
  `CREATE TABLE accounts (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL,
     created_at INTEGER NOT NULL, color INTEGER NOT NULL, company TEXT, bio TEXT, last_x REAL, last_y REAL,
     banned_reason TEXT, banned_at INTEGER, release_seen INTEGER, email_hash TEXT, recovery_hash TEXT);
   CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;`,
  `ALTER TABLE accounts ADD COLUMN email_sealed TEXT;`,
  // UPPER_SNAKE names and the audit columns. An account that left keeps its row (DELETE_FLAG = 1) with nothing personal in it, so only live names are unique.
  // Accounts made themselves; when they last changed was not recorded, so it starts from when they were made
  `CREATE TABLE ACCOUNT (
     ACCOUNT_ID INTEGER PRIMARY KEY, ACCOUNT_NAME TEXT NOT NULL, NAME_KEY TEXT NOT NULL, PASSWORD_SALT TEXT NOT NULL, PASSWORD_HASH TEXT NOT NULL,
     COMPANY_COLOR INTEGER NOT NULL, COMPANY_NAME TEXT, PROFILE_TEXT TEXT, LAST_VIEW_X REAL, LAST_VIEW_Y REAL,
     BAN_REASON TEXT, BANNED_AT INTEGER, SEEN_RELEASE_ID INTEGER, EMAIL_HASH TEXT, EMAIL_ENCRYPTED TEXT, RECOVERY_CODE_HASH TEXT,
     ${AUDIT});
   INSERT INTO ACCOUNT SELECT id, name, name_key, salt, hash, color, company, bio, last_x, last_y, banned_reason, banned_at, release_seen, email_hash, email_sealed, recovery_hash,
     id, created_at, id, created_at, 0, 0 FROM accounts;
   DROP TABLE accounts;
   CREATE UNIQUE INDEX UX_ACCOUNT_NAME_KEY ON ACCOUNT (NAME_KEY) WHERE DELETE_FLAG = 0;
   ALTER TABLE meta RENAME TO META_OLD;
   CREATE TABLE META (META_KEY TEXT PRIMARY KEY, META_VALUE TEXT NOT NULL, ${AUDIT}) WITHOUT ROWID;
   INSERT INTO META SELECT key, value, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000, 0, 0 FROM META_OLD;
   DROP TABLE META_OLD;`,
];

const KEEP_OLD_DAYS = 14;
/** What stands in accounts.json once the accounts are in the database. Not JSON on purpose */
const NOTE = 'The accounts are in accounts.db (see docs/OPERATIONS.md)\n';

/** Text SQLite can store as it is: half of a surrogate pair cannot be, and becomes U+FFFD */
const text = (s: string | undefined): string | null => (typeof s === 'string' ? Buffer.from(s, 'utf8').toString('utf8') : null);

type Row = Record<string, string | number | null>;

/** Everything but ACCOUNT_ID and the audit columns (CREATED_AT is the account's createdAt) */
const toRow = (a: Account): Row => {
  const last = a.last && Number.isFinite(a.last.x) && Number.isFinite(a.last.y) ? a.last : null;
  return {
    ACCOUNT_NAME: a.name,
    NAME_KEY: a.name.toLowerCase(),
    PASSWORD_SALT: a.salt,
    PASSWORD_HASH: a.hash,
    COMPANY_COLOR: a.color,
    COMPANY_NAME: text(a.company),
    PROFILE_TEXT: text(a.bio),
    LAST_VIEW_X: last?.x ?? null,
    LAST_VIEW_Y: last?.y ?? null,
    BAN_REASON: text(a.banned?.reason),
    BANNED_AT: a.banned?.at ?? null,
    SEEN_RELEASE_ID: a.releaseSeen ?? null,
    EMAIL_HASH: a.eh ?? null,
    EMAIL_ENCRYPTED: a.sealed ?? null,
    RECOVERY_CODE_HASH: a.rc ?? null,
  };
};

const fromRow = (r: Row): Account => {
  const a: Account = {
    id: r.ACCOUNT_ID as number,
    name: r.ACCOUNT_NAME as string,
    salt: r.PASSWORD_SALT as string,
    hash: r.PASSWORD_HASH as string,
    createdAt: r.CREATED_AT as number,
    color: r.COMPANY_COLOR as number,
  };
  if (r.COMPANY_NAME !== null) a.company = r.COMPANY_NAME as string;
  if (r.PROFILE_TEXT !== null) a.bio = r.PROFILE_TEXT as string;
  if (r.LAST_VIEW_X !== null && r.LAST_VIEW_Y !== null) a.last = { x: r.LAST_VIEW_X as number, y: r.LAST_VIEW_Y as number };
  if (r.BAN_REASON !== null) a.banned = { reason: r.BAN_REASON as string, at: (r.BANNED_AT as number) ?? 0 };
  if (r.SEEN_RELEASE_ID !== null) a.releaseSeen = r.SEEN_RELEASE_ID as number;
  if (r.EMAIL_HASH !== null) a.eh = r.EMAIL_HASH as string;
  if (r.EMAIL_ENCRYPTED !== null) a.sealed = r.EMAIL_ENCRYPTED as string;
  if (r.RECOVERY_CODE_HASH !== null) a.rc = r.RECOVERY_CODE_HASH as string;
  return a;
};

/** What stays of an account that left: its number and the audit columns */
const WIPED = toRow({ id: 0, name: '', salt: '', hash: '', createdAt: 0, color: 0 });
const COLUMNS = Object.keys(WIPED);
const INSERT = `INSERT INTO ACCOUNT (ACCOUNT_ID, ${COLUMNS.join(', ')}, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT) VALUES (${'?, '.repeat(COLUMNS.length + 4)}?)`;
const UPDATE = `UPDATE ACCOUNT SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, DELETE_FLAG = ?, UPDATED_BY = ?, UPDATED_AT = ?, UPDATE_COUNT = UPDATE_COUNT + 1
  WHERE ACCOUNT_ID = ? AND DELETE_FLAG = 0`;

/** An account to write (undefined = it was deleted), and who changed it: an account ID, SYSTEM or OPERATOR */
export type AccountChange = readonly [id: number, account: Account | undefined, by: number];

export class AccountStore {
  private db?: DatabaseSync;
  private readonly dbFile: string;
  private readonly idFile: string;
  private readonly keptFile: string;

  /** `jsonFile` is the old file; the database sits beside it */
  constructor(private readonly jsonFile: string) {
    this.dbFile = `${jsonFile.replace(/\.json$/, '')}.db`;
    this.idFile = `${dirname(jsonFile)}/accounts.nextid`;
    this.keptFile = `${jsonFile}.before-db`;
  }

  load(): { list: Account[]; nextId: number } {
    const hasDb = existsSync(this.dbFile);
    const noted = this.hasNote();
    const hasJson = existsSync(this.jsonFile) && !noted;
    if (!hasDb && !hasJson) {
      if (noted || existsSync(this.keptFile)) throw new Error(`アカウントのDB(${this.dbFile})がありません。バックアップから戻してください`);
      return { list: [], nextId: 1 }; // a new server. The file is made at the first save
    }
    const db = this.open();
    const imported = this.meta('imported_mtime');
    if (hasJson) {
      const mtime = String(statSync(this.jsonFile).mtimeMs);
      if (imported === undefined && this.readAll().length === 0) this.import(db, mtime);
      // Copied already, but stopped before the rename: finish it. Any other JSON file is not ours to guess about
      else if (imported !== mtime) throw new Error(`アカウントのDBと ${this.jsonFile} の両方があります。どちらを使うか決めて、使わない方を別の場所へ移してください`);
      const kept = existsSync(this.keptFile) ? `${this.keptFile}.${Date.now()}` : this.keptFile;
      renameSync(this.jsonFile, kept);
      chmodSync(kept, 0o600);
      utimesSync(kept, new Date(), new Date()); // its time now says when it was put aside
    }
    this.note();
    this.dropOld();
    const list = this.readAll();
    return { list, nextId: Number(this.meta('next_id') ?? 1) };
  }

  private hasNote(): boolean {
    return existsSync(this.jsonFile) && statSync(this.jsonFile).size === NOTE.length && readFileSync(this.jsonFile, 'utf8') === NOTE;
  }

  private note(): void {
    if (!existsSync(this.jsonFile)) writeFileSync(this.jsonFile, NOTE);
  }

  /** Delete the files put aside by a move to or from the database once they are old */
  private dropOld(now = Date.now()): void {
    const dir = dirname(this.jsonFile);
    for (const f of readdirSync(dir)) {
      if (!f.startsWith(basename(this.keptFile)) && !f.startsWith(`${basename(this.dbFile)}.exported-`)) continue;
      if (now - statSync(`${dir}/${f}`).mtimeMs > KEEP_OLD_DAYS * 86_400_000) rmSync(`${dir}/${f}`);
    }
  }

  private open(): DatabaseSync {
    if (this.db) return this.db;
    mkdirSync(dirname(this.dbFile), { recursive: true });
    this.db = openDatabase(this.dbFile, MIGRATIONS);
    chmodSync(this.dbFile, 0o600);
    return this.db;
  }

  private readAll(): Account[] {
    return (this.open().prepare('SELECT * FROM ACCOUNT WHERE DELETE_FLAG = 0 ORDER BY ACCOUNT_ID').all() as Row[]).map(fromRow);
  }

  private meta(key: string): string | undefined {
    return (this.open().prepare('SELECT META_VALUE AS value FROM META WHERE META_KEY = ? AND DELETE_FLAG = 0').get(key) as { value: string } | undefined)?.value;
  }

  private setMeta(key: string, value: string): void {
    if (this.meta(key) !== value) upsert(this.open(), 'META', ['META_KEY'], ['META_VALUE'])([key, value], SYSTEM, Date.now());
  }

  private import(db: DatabaseSync, mtime: string): void {
    const list = JSON.parse(readFileSync(this.jsonFile, 'utf8')) as Account[];
    const saved = existsSync(this.idFile) ? Number(readFileSync(this.idFile, 'utf8').trim()) : 0;
    transaction(db, () => {
      const put = db.prepare(INSERT);
      for (const a of list) put.run(a.id, ...Object.values(toRow(a)), a.id, a.createdAt, a.id, a.createdAt);
      this.setMeta('next_id', String(list.reduce((n, a) => Math.max(n, a.id + 1), saved || 1)));
      this.setMeta('imported_mtime', mtime);
      const rows = (l: Account[]) => JSON.stringify([...l].sort((a, b) => a.id - b.id).map((a) => [a.id, a.createdAt, toRow(a)]));
      if (rows(this.readAll()) !== rows(list)) throw new Error('アカウントをDBへ移せませんでした(移した内容が元と一致しません)');
    });
    console.log(`[accounts] ${list.length}件のアカウントをDBへ移しました`);
  }

  /** Write these accounts, all or none */
  save(changed: readonly AccountChange[], nextId: number): void {
    const db = this.open();
    const now = Date.now();
    transaction(db, () => {
      const update = db.prepare(UPDATE);
      // Deletions first: a name can be taken again right after its owner left. Everything about the person is wiped, only the number and the times stay
      for (const [id, a, by] of changed) if (!a) update.run(...Object.values(WIPED), 1, by, now, id);
      const insert = db.prepare(INSERT);
      for (const [id, a, by] of changed) {
        if (!a) continue;
        const row = Object.values(toRow(a));
        if (!update.run(...row, 0, by, now, id).changes) insert.run(id, ...row, by, a.createdAt, by, a.createdAt);
      }
      this.setMeta('next_id', String(nextId));
    });
    this.note();
  }

  /** Go back to the JSON file (for a version from before the database). The database is moved aside. Run it only while the server is stopped */
  exportJson(): number {
    if (!existsSync(this.dbFile)) throw new Error(`アカウントのDB(${this.dbFile})がありません`);
    if (existsSync(this.jsonFile) && !this.hasNote()) throw new Error(`${this.jsonFile} がすでにあります`);
    const { list, nextId } = this.load();
    writeFileSync(this.idFile, String(nextId));
    writeFileSync(`${this.jsonFile}.tmp`, JSON.stringify(list), { mode: 0o600 });
    this.close();
    renameSync(this.dbFile, `${this.dbFile}.exported-${Date.now()}`);
    renameSync(`${this.jsonFile}.tmp`, this.jsonFile);
    return list.length;
  }

  close(): void {
    this.db?.close();
    this.db = undefined;
  }
}
