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
import { openDatabase, transaction } from './sqlite';

const MIGRATIONS = [
  `CREATE TABLE accounts (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL,
     created_at INTEGER NOT NULL, color INTEGER NOT NULL, company TEXT, bio TEXT, last_x REAL, last_y REAL,
     banned_reason TEXT, banned_at INTEGER, release_seen INTEGER, email_hash TEXT, recovery_hash TEXT);
   CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;`,
  `ALTER TABLE accounts ADD COLUMN email_sealed TEXT;`,
];

const KEEP_OLD_DAYS = 14;
/** What stands in accounts.json once the accounts are in the database. Not JSON on purpose */
const NOTE = 'The accounts are in accounts.db (see docs/OPERATIONS.md)\n';

/** Text SQLite can store as it is: half of a surrogate pair cannot be, and becomes U+FFFD */
const text = (s: string | undefined): string | null => (typeof s === 'string' ? Buffer.from(s, 'utf8').toString('utf8') : null);

type Row = Record<string, string | number | null>;

const toRow = (a: Account): Row => ({
  id: a.id,
  name: a.name,
  name_key: a.name.toLowerCase(),
  salt: a.salt,
  hash: a.hash,
  created_at: a.createdAt,
  color: a.color,
  company: text(a.company),
  bio: text(a.bio),
  last_x: Number.isFinite(a.last?.x) && Number.isFinite(a.last?.y) ? a.last!.x : null,
  last_y: Number.isFinite(a.last?.x) && Number.isFinite(a.last?.y) ? a.last!.y : null,
  banned_reason: text(a.banned?.reason),
  banned_at: a.banned?.at ?? null,
  release_seen: a.releaseSeen ?? null,
  email_hash: a.eh ?? null,
  email_sealed: a.sealed ?? null,
  recovery_hash: a.rc ?? null,
});

const fromRow = (r: Row): Account => {
  const a: Account = { id: r.id as number, name: r.name as string, salt: r.salt as string, hash: r.hash as string, createdAt: r.created_at as number, color: r.color as number };
  if (r.company !== null) a.company = r.company as string;
  if (r.bio !== null) a.bio = r.bio as string;
  if (r.last_x !== null && r.last_y !== null) a.last = { x: r.last_x as number, y: r.last_y as number };
  if (r.banned_reason !== null) a.banned = { reason: r.banned_reason as string, at: (r.banned_at as number) ?? 0 };
  if (r.release_seen !== null) a.releaseSeen = r.release_seen as number;
  if (r.email_hash !== null) a.eh = r.email_hash as string;
  if (r.email_sealed !== null) a.sealed = r.email_sealed as string;
  if (r.recovery_hash !== null) a.rc = r.recovery_hash as string;
  return a;
};

const COLUMNS = Object.keys(toRow({ id: 0, name: '', salt: '', hash: '', createdAt: 0, color: 0 }));
const UPSERT = `INSERT INTO accounts (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})
  ON CONFLICT (id) DO UPDATE SET ${COLUMNS.slice(1)
    .map((c) => `${c} = excluded.${c}`)
    .join(', ')}`;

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
    return (this.open().prepare('SELECT * FROM accounts ORDER BY id').all() as Row[]).map(fromRow);
  }

  private meta(key: string): string | undefined {
    return (this.open().prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value;
  }

  private setMeta(key: string, value: string): void {
    this.open().prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)').run(key, value);
  }

  private import(db: DatabaseSync, mtime: string): void {
    const list = JSON.parse(readFileSync(this.jsonFile, 'utf8')) as Account[];
    const saved = existsSync(this.idFile) ? Number(readFileSync(this.idFile, 'utf8').trim()) : 0;
    transaction(db, () => {
      const put = db.prepare(UPSERT);
      for (const a of list) put.run(...Object.values(toRow(a)));
      this.setMeta('next_id', String(list.reduce((n, a) => Math.max(n, a.id + 1), saved || 1)));
      this.setMeta('imported_mtime', mtime);
      const rows = (l: Account[]) => JSON.stringify([...l].sort((a, b) => a.id - b.id).map(toRow));
      if (rows(this.readAll()) !== rows(list)) throw new Error('アカウントをDBへ移せませんでした(移した内容が元と一致しません)');
    });
    console.log(`[accounts] ${list.length}件のアカウントをDBへ移しました`);
  }

  /** Write these accounts (undefined = it was deleted), all or none */
  save(changed: readonly (readonly [id: number, account: Account | undefined])[], nextId: number): void {
    const db = this.open();
    transaction(db, () => {
      // Deletions first: a name can be taken again right after its owner left
      const del = db.prepare('DELETE FROM accounts WHERE id = ?');
      for (const [id, a] of changed) if (!a) del.run(id);
      const put = db.prepare(UPSERT);
      for (const [, a] of changed) if (a) put.run(...Object.values(toRow(a)));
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
