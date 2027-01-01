import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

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

const MAX_KEPT = 30;
const clean = (s: string, max: number): string | null => {
  const v = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f<>]/g, '').trim(); // keep newlines
  return v && [...v].length <= max ? v : null;
};

/** Announcements from the operators (shown in the menu). Added and removed through the admin commands */
export class Announcements {
  private cache: Announcement[] = [];
  private mtime = -1;

  constructor(private readonly file: string) {}

  private writeTo(file: string, text: string): void {
    if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file + '.tmp', text);
    renameSync(file + '.tmp', file);
  }

  /** Newest first. Old records may still have `target` (the world they were for): it is ignored */
  list(): Announcement[] {
    try {
      const m = statSync(this.file).mtimeMs;
      if (m !== this.mtime) {
        this.cache = (JSON.parse(readFileSync(this.file, 'utf8')) as (Announcement & { target?: unknown })[]).map(({ target: _, ...a }) => a);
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
    const t = clean(title, 40);
    const b = clean(body, 500);
    if (!t) return { ok: false, reason: 'タイトルは1〜40文字です' };
    if (!b) return { ok: false, reason: '本文は1〜500文字です' };
    const tEn = opts.titleEn ? clean(opts.titleEn, 80) : undefined;
    const bEn = opts.bodyEn ? clean(opts.bodyEn, 1000) : undefined;
    if (opts.titleEn && !tEn) return { ok: false, reason: '英語のタイトルは1〜80文字です' };
    if (opts.bodyEn && !bEn) return { ok: false, reason: '英語の本文は1〜1000文字です' };
    const all = this.list();
    const item: Announcement = { id: Math.max(0, ...all.map((a) => a.id)) + 1, at: now, title: t, body: b };
    if (tEn) item.titleEn = tEn;
    if (bEn) item.bodyEn = bEn;
    if (opts.force) item.force = true;
    this.save([item, ...all].slice(0, MAX_KEPT));
    return { ok: true, item };
  }

  remove(id: number): boolean {
    const all = this.list();
    if (!all.some((a) => a.id === id)) return false;
    this.save(all.filter((a) => a.id !== id));
    return true;
  }

  private save(list: Announcement[]): void {
    const text = JSON.stringify(list);
    this.writeTo(this.file, text);
    this.mtime = -1;
  }
}
