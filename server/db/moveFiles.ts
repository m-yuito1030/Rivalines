/**
 * v2 kept some records in files beside the databases. At the first start of v3 they are copied into rivalines.db, once, in one transaction:
 * reports.json -> PLAYER_REPORT, admin.jsonl(.1) -> ADMIN_ACTION, usage.json -> USAGE_DAY and ACCOUNT_USAGE, announcements.json -> ANNOUNCEMENT,
 * usage-report-sent -> META.USAGE_REPORT_SENT_DAY. META.MOVED_FILES_V3 says it is done (how many rows came from each file, and when).
 * After the commit the files are renamed to *.moved, and deleted after KEEP_OLD_DAYS with the other files put aside (open.ts).
 * A file that cannot be read is renamed to *.broken and the operator is told: none of these records is needed to run the game.
 */
import { existsSync, readFileSync, renameSync, utimesSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { Announcement } from '../announcements';
import { putAnnouncement } from '../announcements';
import { putAdminAction } from '../auditLog';
import { SYSTEM, getMeta, setMeta, transaction } from '../sqlite';
import { SENT_DAY } from '../usageReport';
import { parseUsageFile, putUsage } from '../usage';

/** The META key that says the files were moved in */
export const MOVED_FILES_V3 = 'MOVED_FILES_V3';

type Mover = (db: DatabaseSync, text: string, now: number) => number;

const str = (v: unknown, max = 1000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0);

/** Each file and how its rows go in. Each returns the number of rows it wrote */
const FILES: [string, Mover][] = [
  [
    'reports.json',
    (db, text) => {
      const list = JSON.parse(text) as Record<string, unknown>[];
      const put = db.prepare(
        `INSERT INTO PLAYER_REPORT (REPORT_ID, REPORTER_ID, REPORTER_NAME, TARGET_ID, TARGET_NAME, REASON_TEXT, REPORTED_AT, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of list)
        put.run(int(r.id), int(r.from), str(r.fromName), int(r.target), str(r.targetName), str(r.reason), int(r.at), int(r.from), int(r.at), int(r.from), int(r.at));
      return list.length;
    },
  ],
  // The older half first, so the rows are in the order they happened
  ['admin.jsonl.1', (db, text) => moveAdmin(db, text)],
  ['admin.jsonl', (db, text) => moveAdmin(db, text)],
  [
    'usage.json',
    (db, text, now) => {
      const { days, players } = parseUsageFile(text);
      putUsage(db, days, players, now);
      // A row of an account counts as changed when it was last connected (the file kept no other time)
      const touched = db.prepare('UPDATE ACCOUNT_USAGE SET UPDATED_AT = LAST_CONNECTED_AT WHERE ACCOUNT_ID = ? AND LAST_CONNECTED_AT > 0');
      for (const id of players.keys()) touched.run(id);
      return days.size + players.size;
    },
  ],
  [
    'announcements.json',
    (db, text) => {
      // Those only for the next version's world (target 'next') are not moved
      const list = (JSON.parse(text) as (Announcement & { target?: unknown })[]).filter((a) => a.target !== 'next');
      for (const a of list)
        putAnnouncement(db, {
          id: int(a.id),
          at: int(a.at),
          title: str(a.title),
          body: str(a.body),
          titleEn: str(a.titleEn) || undefined,
          bodyEn: str(a.bodyEn) || undefined,
          force: a.force === true,
        });
      return list.length;
    },
  ],
  [
    'usage-report-sent',
    (db, text, now) => {
      const day = text.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 0;
      setMeta(db, SENT_DAY, day, SYSTEM, now);
      return 1;
    },
  ],
];

function moveAdmin(db: DatabaseSync, text: string): number {
  let n = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let r: Record<string, unknown>;
    try {
      r = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue; // a line cut short when the disk was full
    }
    const at = Date.parse(str(r.at));
    if (!Number.isFinite(at)) continue;
    putAdminAction(db, {
      at,
      via: str(r.via, 8),
      ip: str(r.ip, 64),
      action: str(r.action, 32),
      target: str(r.target, 100) || undefined,
      note: str(r.note, 200) || undefined,
      result: str(r.result, 16),
    });
    n++;
  }
  return n;
}

function aside(path: string, suffix: string, now: number): void {
  let to = `${path}${suffix}`;
  if (existsSync(to)) to = `${path}.${now}${suffix}`;
  renameSync(path, to);
  utimesSync(to, new Date(now), new Date(now)); // its time now says when it was put aside
}

/** Copy the v2 files in, once (see the top of this file). Call it after the database is open */
export function moveFiles(db: DatabaseSync, dir: string, notice: (msg: string) => void, now = Date.now()): void {
  const here = FILES.filter(([f]) => existsSync(`${dir}/${f}`));
  if (getMeta(db, MOVED_FILES_V3) !== undefined) {
    // Moved already; the last start stopped after the commit and before the files were renamed
    for (const [f] of here) aside(`${dir}/${f}`, '.moved', now);
    return;
  }
  const texts = new Map<string, string>();
  for (const [f] of here)
    try {
      texts.set(f, readFileSync(`${dir}/${f}`, 'utf8'));
    } catch {
      // cannot be read: handled below like a file that cannot be parsed
    }
  const moved: Record<string, number> = {};
  const broken: string[] = [];
  transaction(db, () => {
    for (const [f, move] of here) {
      const text = texts.get(f);
      try {
        if (text === undefined) throw new Error('読めません');
        // Each file alone: one that fails leaves nothing half-written
        transaction(db, () => void (moved[f] = move(db, text, now)));
      } catch (e) {
        broken.push(f);
        console.error(`[db] ${f} を写せません:`, (e as Error).message);
      }
    }
    setMeta(db, MOVED_FILES_V3, JSON.stringify({ at: now, files: moved }), SYSTEM, now);
  });
  for (const [f] of here) aside(`${dir}/${f}`, broken.includes(f) ? '.broken' : '.moved', now);
  if (here.length) console.log(`[db] ファイルの記録をDBへ写しました: ${JSON.stringify(moved)}`);
  for (const f of broken) notice(`${f} を読めないため、写さずに ${f}.broken という名前で残しました。サーバーはこのまま動きます`);
}
