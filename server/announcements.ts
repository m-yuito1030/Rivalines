import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Which world shows an announcement: the main world (live), the test world (next), or both */
export type NoticeTarget = 'live' | 'next' | 'both';
export const NOTICE_TARGETS: readonly NoticeTarget[] = ['live', 'next', 'both'];

export interface Announcement {
  id: number;
  at: number;
  title: string;
  body: string;
  /** English text (optional). Players who do not use Japanese see it when present */
  titleEn?: string;
  bodyEn?: string;
  /** Where it is shown (old records have none: both) */
  target?: NoticeTarget;
  /** Shown once as a modal on top of the game, in real time (old records have none: not forced) */
  force?: boolean;
}

export interface NoticeOptions {
  target?: NoticeTarget;
  force?: boolean;
  titleEn?: string;
  bodyEn?: string;
}

/** Is this announcement meant for the given world? */
export const shownIn = (a: Announcement, env: string): boolean => {
  const t = a.target ?? 'both';
  return t === 'both' || t === (env === 'live' ? 'live' : 'next');
};

const MAX_KEPT = 30;
const clean = (s: string, max: number): string | null => {
  const v = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f<>]/g, '').trim(); // keep newlines
  return v && [...v].length <= max ? v : null;
};

/**
 * Announcements from the operators (shown in the menu). Added and removed through the admin commands.
 * The next-version world reads the live world's announcements (read-only: point `file` at the live data directory).
 */
export class Announcements {
  private cache: Announcement[] = [];
  private mtime = -1;

  constructor(
    private readonly file: string,
    readonly readOnly = false,
    /** Live side: also write a copy here every time the announcements change (the next world reads this copy, not the live data directory) */
    private readonly exportFile?: string,
  ) {
    // Make the copy now too, so the next world has it after the first start
    if (exportFile && !readOnly && existsSync(file)) {
      try {
        this.writeTo(exportFile, readFileSync(file, 'utf8'));
      } catch {
        /* the copy is made again on the next change */
      }
    }
  }

  private writeTo(file: string, text: string): void {
    if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file + '.tmp', text);
    renameSync(file + '.tmp', file);
  }

  /** Newest first */
  list(): Announcement[] {
    try {
      const m = statSync(this.file).mtimeMs;
      if (m !== this.mtime) {
        this.cache = JSON.parse(readFileSync(this.file, 'utf8')) as Announcement[];
        this.mtime = m;
      }
    } catch {
      this.cache = [];
      this.mtime = -1;
    }
    return [...this.cache].sort((a, b) => b.id - a.id);
  }

  /** Add one. On failure, returns the reason */
  add(title: string, body: string, now = Date.now(), opts: NoticeOptions = {}): { ok: true; item: Announcement } | { ok: false; reason: string } {
    if (this.readOnly) return { ok: false, reason: 'お知らせはメインワールドで書いてください' };
    const t = clean(title, 40);
    const b = clean(body, 500);
    if (!t) return { ok: false, reason: 'タイトルは1〜40文字です' };
    if (!b) return { ok: false, reason: '本文は1〜500文字です' };
    const target = opts.target ?? 'both';
    if (!NOTICE_TARGETS.includes(target)) return { ok: false, reason: '出す先は live・next・both のどれかです' };
    const tEn = opts.titleEn ? clean(opts.titleEn, 80) : undefined;
    const bEn = opts.bodyEn ? clean(opts.bodyEn, 1000) : undefined;
    if (opts.titleEn && !tEn) return { ok: false, reason: '英語のタイトルは1〜80文字です' };
    if (opts.bodyEn && !bEn) return { ok: false, reason: '英語の本文は1〜1000文字です' };
    const all = this.list();
    const item: Announcement = { id: Math.max(0, ...all.map((a) => a.id)) + 1, at: now, title: t, body: b, target };
    if (tEn) item.titleEn = tEn;
    if (bEn) item.bodyEn = bEn;
    if (opts.force) item.force = true;
    this.save([item, ...all].slice(0, MAX_KEPT));
    return { ok: true, item };
  }

  remove(id: number): boolean {
    if (this.readOnly) return false;
    const all = this.list();
    if (!all.some((a) => a.id === id)) return false;
    this.save(all.filter((a) => a.id !== id));
    return true;
  }

  private save(list: Announcement[]): void {
    const text = JSON.stringify(list);
    this.writeTo(this.file, text);
    if (this.exportFile) this.writeTo(this.exportFile, text);
    this.mtime = -1;
  }
}
