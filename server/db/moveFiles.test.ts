import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Announcements } from '../announcements';
import { Reports } from '../reports';
import { OPERATOR, SYSTEM, getMeta } from '../sqlite';
import { Usage } from '../usage';
import { SENT_DAY } from '../usageReport';
import { MOVED_FILES_V3 } from './moveFiles';
import { openDataDb } from './open';

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'rivalines-move-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const T = Date.UTC(2026, 11, 20, 3);
const put = (name: string, text: string) => writeFileSync(join(dir, name), text);

function v2Files(): void {
  put(
    'reports.json',
    JSON.stringify([
      { id: 4, from: 1, fromName: 'a', target: 2, targetName: 'b', reason: '暴言', at: T - 5000 },
      { id: 9, from: 2, fromName: 'b', target: 3, targetName: 'c', reason: '迷惑', at: T - 4000 },
    ]),
  );
  const line = (at: number, action: string) => JSON.stringify({ at: new Date(at).toISOString(), via: 'ui', ip: '100.64.0.1', action, target: 'a', result: 'ok' });
  put('admin.jsonl.1', `${line(T - 9000, 'kick')}\n`);
  put('admin.jsonl', `${line(T - 3000, 'ban')}\n{"at":"cut short\n${line(T - 2000, 'unban')}\n`);
  put(
    'usage.json',
    JSON.stringify({
      days: { '2026-12-19': { visits: 4, signups: 1, sources: { x: 2 }, hourVisits: [1, 2] } },
      players: { '1': { lastAt: T - 1000, playSec: 60, signedAt: T - 86_400_000, firstStopAt: T - 50_000 } },
    }),
  );
  put(
    'announcements.json',
    JSON.stringify([
      { id: 2, at: T - 100, title: '次の版だけ', body: 'x', target: 'next' },
      { id: 1, at: T - 200, title: 'メンテナンス', body: '本文', titleEn: 'Maintenance', force: true, target: 'both' },
    ]),
  );
  put('usage-report-sent', '2026-12-19\n');
}

describe('PT-A-17・23: v2 のファイルを DB に写す', () => {
  it('中身が DB で同じに読め、6列が決まりどおり。ファイルは .moved になり、2回目は写さない', () => {
    v2Files();
    const db = openDataDb(dir, () => {}, T);
    const reports = new Reports(db).all();
    expect(reports).toEqual([
      { id: 4, from: 1, fromName: 'a', target: 2, targetName: 'b', reason: '暴言', at: T - 5000 },
      { id: 9, from: 2, fromName: 'b', target: 3, targetName: 'c', reason: '迷惑', at: T - 4000 },
    ]);
    const audit = (sql: string) =>
      db
        .prepare(sql)
        .all()
        .map((r) => ({ ...r }));
    expect(audit('SELECT CREATED_BY AS cb, CREATED_AT AS ca, UPDATED_BY AS ub, UPDATED_AT AS ua, UPDATE_COUNT AS n, DELETE_FLAG AS d FROM PLAYER_REPORT')).toEqual([
      { cb: 1, ca: T - 5000, ub: 1, ua: T - 5000, n: 0, d: 0 },
      { cb: 2, ca: T - 4000, ub: 2, ua: T - 4000, n: 0, d: 0 },
    ]);
    // admin.jsonl.1 first; the line cut short is left out
    expect(audit('SELECT ACTION_NAME AS a, ACTED_AT AS at, CREATED_BY AS cb, CREATED_AT AS ca, UPDATED_AT AS ua FROM ADMIN_ACTION ORDER BY ACTION_ID')).toEqual([
      { a: 'kick', at: T - 9000, cb: OPERATOR, ca: T - 9000, ua: T - 9000 },
      { a: 'ban', at: T - 3000, cb: OPERATOR, ca: T - 3000, ua: T - 3000 },
      { a: 'unban', at: T - 2000, cb: OPERATOR, ca: T - 2000, ua: T - 2000 },
    ]);
    const u = new Usage(db);
    expect(u.daily()[0]).toMatchObject({ date: '2026-12-19', visits: 4, signups: 1, sources: { x: 2 } });
    expect(u.daily()[0].hourVisits.slice(0, 3)).toEqual([1, 2, 0]);
    expect(u.player(1, T)).toMatchObject({ lastAt: T - 1000, playSec: 60 });
    expect(u.hasFirstStop(1)).toBe(true);
    u.close();
    expect(audit('SELECT CREATED_BY AS cb, CREATED_AT AS ca, UPDATED_BY AS ub, UPDATED_AT AS ua FROM ACCOUNT_USAGE')).toEqual([{ cb: 1, ca: T - 86_400_000, ub: 1, ua: T - 1000 }]);
    expect(audit('SELECT CREATED_BY AS cb FROM USAGE_DAY')).toEqual([{ cb: SYSTEM }]);
    // PT-A-23: the one for the next version's world is not moved
    expect(new Announcements(db).list()).toEqual([{ id: 1, at: T - 200, title: 'メンテナンス', body: '本文', titleEn: 'Maintenance', force: true }]);
    expect(getMeta(db, SENT_DAY)).toBe('2026-12-19');
    expect(JSON.parse(getMeta(db, MOVED_FILES_V3)!).files).toEqual({
      'reports.json': 2,
      'admin.jsonl.1': 1,
      'admin.jsonl': 2,
      'usage.json': 2,
      'announcements.json': 1,
      'usage-report-sent': 1,
    });
    for (const f of ['reports.json', 'admin.jsonl', 'admin.jsonl.1', 'usage.json', 'announcements.json', 'usage-report-sent']) {
      expect(existsSync(join(dir, f))).toBe(false);
      expect(existsSync(join(dir, `${f}.moved`))).toBe(true);
    }
    db.close();
    // A second start moves nothing again; a file left under its name (the last start stopped before renaming) is only renamed
    put('reports.json', '[]');
    const again = openDataDb(dir, () => {}, T + 1);
    expect(new Reports(again).all()).toHaveLength(2);
    expect(existsSync(join(dir, 'reports.json'))).toBe(false);
    again.close();
  });

  it('読めないファイルは .broken にして写さず、運営に知らせ、ほかは写す', () => {
    put('usage.json', '壊れたデータ');
    put('reports.json', JSON.stringify([{ id: 1, from: 1, fromName: 'a', target: 2, targetName: 'b', reason: 'x', at: T }]));
    const notes: string[] = [];
    const db = openDataDb(dir, (m) => notes.push(m), T);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('usage.json');
    expect(existsSync(join(dir, 'usage.json.broken'))).toBe(true);
    expect(new Reports(db).all()).toHaveLength(1);
    expect(db.prepare('SELECT count(*) AS n FROM USAGE_DAY').get()).toEqual({ n: 0 });
    db.close();
  });

  it('.moved は14日で消える', () => {
    v2Files();
    openDataDb(dir, () => {}, T).close();
    openDataDb(dir, () => {}, T + 15 * 86_400_000).close();
    expect(existsSync(join(dir, 'reports.json.moved'))).toBe(false);
  });
});
