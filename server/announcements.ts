import type { DatabaseSync } from 'node:sqlite';
import { OPERATOR } from './sqlite';

export interface Announcement {
  id: number;
  at: number;
  title: string;
  body: string;
  /** English text (optional). Players who do not use Japanese see it when present */
  titleEn?: string;
  bodyEn?: string;
  /** Shown once as a modal on top of the game, in real time (old records have none: not forced) */
  force?: boolean;
}

export interface NoticeOptions {
  force?: boolean;
  titleEn?: string;
  bodyEn?: string;
}

/** How many are shown (the rows stay until ANNOUNCEMENT_DAYS) */
const MAX_KEPT = 30;
/** Rows are deleted this many days after they were posted */
export const ANNOUNCEMENT_DAYS = 180;
const clean = (s: string, max: number): string | null => {
  const v = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f<>]/g, '').trim(); // keep newlines
  return v && [...v].length <= max ? v : null;
};

/** Announcements from the operators (shown in the menu), in ANNOUNCEMENT of the server's database. Added and removed through the admin commands.
 * They are read once and kept here; only the newest MAX_KEPT are shown. A removed one keeps its row with DELETE_FLAG = 1; rows go after ANNOUNCEMENT_DAYS (db/cleanup.ts) */
export class Announcements {
  private cache: Announcement[] = [];

  /** `db` is the server's database (shared: this class never closes it). Without it they live in memory only */
  constructor(private readonly db: DatabaseSync | null) {
    if (!db) return;
    try {
      const rows = db
        .prepare(
          `SELECT ANNOUNCEMENT_ID AS id, POSTED_AT AS at, TITLE_TEXT AS title, BODY_TEXT AS body, TITLE_EN AS titleEn, BODY_EN AS bodyEn, FORCE_FLAG AS force
           FROM ANNOUNCEMENT WHERE DELETE_FLAG = 0 ORDER BY ANNOUNCEMENT_ID DESC LIMIT ?`,
        )
        .all(MAX_KEPT) as { id: number; at: number; title: string; body: string; titleEn: string | null; bodyEn: string | null; force: number }[];
      this.cache = rows.map((r) => {
        const a: Announcement = { id: r.id, at: r.at, title: r.title, body: r.body };
        if (r.titleEn) a.titleEn = r.titleEn;
        if (r.bodyEn) a.bodyEn = r.bodyEn;
        if (r.force) a.force = true;
        return a;
      });
      const last = db.prepare('SELECT max(ANNOUNCEMENT_ID) AS n FROM ANNOUNCEMENT').get() as { n: number | null };
      this.lastId = last.n ?? 0;
    } catch (e) {
      console.error('[news] お知らせを読めません:', (e as Error).message);
    }
  }

  private lastId = 0;

  private write(what: string, fn: (db: DatabaseSync) => void): void {
    if (!this.db) return;
    try {
      fn(this.db);
    } catch (e) {
      console.error(`[news] ${what}に失敗しました:`, (e as Error).message);
    }
  }

  /** Newest first (the newest MAX_KEPT) */
  list(): Announcement[] {
    return this.cache.map((a) => ({ ...a }));
  }

  /** The daily cleanup deleted the rows older than ANNOUNCEMENT_DAYS (db/open.ts): they leave the list too, not only at the next restart */
  purge(now = Date.now()): void {
    const from = now - ANNOUNCEMENT_DAYS * 86_400_000;
    this.cache = this.cache.filter((a) => a.at >= from);
  }

  /** Add one. On failure, returns the reason */
  add(title: string, body: string, now = Date.now(), opts: NoticeOptions = {}): { ok: true; item: Announcement } | { ok: false; reason: string } {
    const t = clean(title, 40);
    const b = clean(body, 500);
    if (!t) return { ok: false, reason: 'タイトルは1〜40文字です' };
    if (!b) return { ok: false, reason: '本文は1〜500文字です' };
    const tEn = opts.titleEn ? clean(opts.titleEn, 80) : undefined;
    const bEn = opts.bodyEn ? clean(opts.bodyEn, 1000) : undefined;
    if (opts.titleEn && !tEn) return { ok: false, reason: '英語のタイトルは1〜80文字です' };
    if (opts.bodyEn && !bEn) return { ok: false, reason: '英語の本文は1〜1000文字です' };
    const item: Announcement = { id: Math.max(this.lastId, ...this.cache.map((a) => a.id)) + 1, at: now, title: t, body: b };
    if (tEn) item.titleEn = tEn;
    if (bEn) item.bodyEn = bEn;
    if (opts.force) item.force = true;
    this.lastId = item.id;
    this.write('お知らせの保存', (db) => putAnnouncement(db, item));
    this.cache = [item, ...this.cache].slice(0, MAX_KEPT);
    return { ok: true, item };
  }

  remove(id: number, now = Date.now()): boolean {
    if (!this.cache.some((a) => a.id === id)) return false;
    this.cache = this.cache.filter((a) => a.id !== id);
    this.write('お知らせの削除', (db) =>
      db.prepare('UPDATE ANNOUNCEMENT SET DELETE_FLAG = 1, UPDATED_BY = ?, UPDATED_AT = ?, UPDATE_COUNT = UPDATE_COUNT + 1 WHERE ANNOUNCEMENT_ID = ?').run(OPERATOR, now, id),
    );
    return true;
  }
}

/** One row of ANNOUNCEMENT (also used to move the v2 file announcements.json in) */
export function putAnnouncement(db: DatabaseSync, a: Announcement): void {
  db.prepare(
    `INSERT INTO ANNOUNCEMENT (ANNOUNCEMENT_ID, POSTED_AT, TITLE_TEXT, BODY_TEXT, TITLE_EN, BODY_EN, FORCE_FLAG, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(a.id, a.at, a.title, a.body, a.titleEn ?? null, a.bodyEn ?? null, a.force ? 1 : 0, OPERATOR, a.at, OPERATOR, a.at);
}
