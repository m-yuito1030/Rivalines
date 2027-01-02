import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { Chat, CHAT_DAYS, CHAT_KEEP } from './chat';
import { Announcements } from './announcements';
import { startCleanup } from './db/open';
import { SCHEMA } from './db/schema';
import { openDatabase } from './sqlite';

/** The server's database in this file: one connection per file, shared like the server shares it */
const opened = new Map<string, DatabaseSync>();
const dbOf = (f: string): DatabaseSync => {
  if (!opened.has(f)) {
    const db = openDatabase(f, SCHEMA);
    db.exec('PRAGMA synchronous = OFF'); // many messages in a row: the test does not wait for the disk at each one
    opened.set(f, db);
  }
  return opened.get(f)!;
};

const a = { id: 1, name: '白見急行' };
const b = { id: 2, name: 'taro' };

describe('全体チャット', () => {
  it('発言できる。空・長すぎる・タグや制御文字は、除くか断る', () => {
    const c = new Chat();
    expect(c.post(a, '   ')).toMatchObject({ ok: false });
    expect(c.post(a, 'あ'.repeat(101))).toMatchObject({ ok: false });
    const r = c.post(a, 'こんにちは\n<b>世界</b>', 1000);
    expect(r.ok && r.msg.text).toBe('こんにちは b 世界 /b');
    expect(r.ok && r.msg).toMatchObject({ from: 1, name: '白見急行', at: 1000 });
  });

  it('連投は10秒に5件まで。同じ発言を30秒以内に続けて送れない。別の人には影響しない', () => {
    const c = new Chat();
    for (let i = 0; i < 5; i++) expect(c.post(a, `発言${i}`, 1000 + i)).toMatchObject({ ok: true });
    expect(c.post(a, '6つ目', 1100)).toMatchObject({ ok: false });
    expect(c.post(b, '別の人', 1100)).toMatchObject({ ok: true });
    expect(c.post(a, '発言0', 20_000)).toMatchObject({ ok: false }); // 同じ文
    expect(c.post(a, '新しい文', 20_000)).toMatchObject({ ok: true });
    expect(c.post(a, '発言0', 40_000)).toMatchObject({ ok: true }); // 30秒たてばよい
  });

  it('1人が24時間に送れるのは500件まで(再起動しても数え直さない)。DBに残す件数にも上限がある', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'chat-')), 'chat.db');
    const start = Date.now();
    let c = new Chat(dbOf(f), start);
    let ok = 0;
    for (let i = 0; i < 300; i++) if (c.post(a, `m${i}`, start + i * 3000).ok) ok++;
    c.close();
    c = new Chat(dbOf(f), start + 900_000);
    for (let i = 300; i < 600; i++) if (c.post(a, `m${i}`, start + i * 3000).ok) ok++;
    expect(ok).toBe(500);
    expect(c.post(b, 'ほかの人', start + 1_800_000).ok).toBe(true);
    expect(c.post(a, '次の日', start + 900_000 + 86_400_000 + 1).ok).toBe(true);
    c.close();
    c = new Chat(dbOf(f), start + 1_800_000, 100);
    expect(c.search(null, 2, start + 1_800_000)).toHaveLength(100);
    expect(c.search(null, 2, start + 1_800_000).at(-1)?.text).toBe('次の日');
    c.close();
  });

  it('画面に出す履歴は直近100件だけ。止められた人は発言できず、解除できる', () => {
    const c = new Chat();
    for (let i = 0; i < CHAT_KEEP + 20; i++) c.post({ id: 100 + i, name: 'n' }, `m${i}`, 1000 + i);
    const log = c.recentLog();
    expect(log).toHaveLength(CHAT_KEEP);
    expect(log.at(-1)!.text).toBe(`m${CHAT_KEEP + 19}`);
    c.mute(1, 10, 5000);
    expect(c.post(a, 'こんにちは', 6000)).toMatchObject({ ok: false });
    expect(c.post(a, 'こんにちは', 5000 + 11 * 60000)).toMatchObject({ ok: true });
    c.mute(1, 10, 5000);
    c.mute(1, 0);
    expect(c.post(a, 'また', 7000)).toMatchObject({ ok: true });
  });

  it('退会・BANした人の発言は、画面の履歴から消える', () => {
    const c = new Chat();
    c.post(a, 'one', 1);
    c.post(b, 'two', 2);
    c.hide(1);
    expect(c.recentLog().map((m) => m.text)).toEqual(['two']);
  });
});

describe('チャットの保存', () => {
  const file = () => join(mkdtempSync(join(tmpdir(), 'chat-')), 'chat.db');
  const DAY = 86_400_000;
  const T = 1_800_000_000_000;

  it('再起動しても残る。番号は続きから付く。画面に出すのは直近100件だけで、運営は古いものも読める', () => {
    const f = file();
    const c = new Chat(dbOf(f), T);
    for (let i = 0; i < CHAT_KEEP + 5; i++) c.post({ id: i % 2 ? 1 : 2 + i, name: 'n' }, `m${i}`, T + i * 60_000);
    c.close();
    const d = new Chat(dbOf(f), T + DAY);
    expect(d.recentLog()).toHaveLength(CHAT_KEEP);
    expect(d.recentLog().at(-1)).toEqual({ id: CHAT_KEEP + 5, from: 2 + CHAT_KEEP + 4, name: 'n', text: `m${CHAT_KEEP + 4}`, at: T + (CHAT_KEEP + 4) * 60_000 });
    expect(d.search(null, 120, T + DAY)).toHaveLength(CHAT_KEEP + 5);
    expect(d.search(1, 120, T + DAY).every((m) => m.from === 1)).toBe(true);
    expect(d.search(1, 120, T + DAY)[0].text).toBe('m1');
    const r = d.post(b, 'next', T + DAY);
    expect(r.ok && r.msg.id).toBe(CHAT_KEEP + 6);
    expect(d.search(null, 1, T + 2 * DAY - 1).map((m) => m.text)).toEqual(['next']);
    d.close();
  });

  it(`${CHAT_DAYS}日を過ぎた発言は、画面とファイルの両方から消える`, () => {
    const f = file();
    const c = new Chat(dbOf(f), T);
    c.post(a, 'too-old-message', T);
    c.post(b, 'still-here', T + DAY);
    c.purge(T + CHAT_DAYS * DAY);
    expect(c.recentLog()).toHaveLength(2);
    c.purge(T + CHAT_DAYS * DAY + 1);
    expect(c.recentLog().map((m) => m.text)).toEqual(['still-here']);
    c.close();
    expect(readFileSync(f).includes('too-old-message')).toBe(false);
    expect(readFileSync(f).includes('still-here')).toBe(true);
    // Also when the server was off when the time came
    const d = new Chat(dbOf(f), T + (CHAT_DAYS + 2) * DAY);
    expect(d.recentLog()).toEqual([]);
    d.close();
  });

  it('退会・BANした人の発言は、画面には出ないが、期限までは運営が読める', () => {
    const f = file();
    const c = new Chat(dbOf(f), T);
    c.post(b, 'two', T);
    c.post(a, 'one', T);
    c.hide(1);
    expect(c.authors()).toEqual([2]);
    c.close();
    const d = new Chat(dbOf(f), T);
    expect(d.recentLog().map((m) => m.text)).toEqual(['two']);
    expect(d.search(1, 120, T).map((m) => m.text)).toEqual(['one']);
    d.purge(T + CHAT_DAYS * DAY + 1);
    expect(d.search(1, 120, T)).toEqual([]);
    // The number of a deleted message is not used again
    const r = d.post(b, 'three', T + 60_000);
    expect(r.ok && r.msg.id).toBe(3);
    d.close();
  });

  it('発言は1件ずつではなく、まとめて1回のトランザクションで書く。閉じる前に残りを書き切る', () => {
    const f = file();
    const db = dbOf(f);
    const exec = vi.spyOn(db, 'exec');
    const c = new Chat(db, T);
    const begins = () => exec.mock.calls.filter(([sql]) => String(sql).startsWith('BEGIN')).length;
    for (let i = 0; i < 5; i++) c.post({ id: i + 1, name: 'n' }, `m${i}`, T + i);
    expect(begins()).toBe(0);
    c.flush();
    expect(begins()).toBe(1);
    expect(db.prepare('SELECT count(*) AS n FROM CHAT_MESSAGE').get()).toEqual({ n: 5 });
    c.post(a, 'last', T + 10);
    c.close();
    expect(begins()).toBe(2);
    expect(db.prepare('SELECT count(*) AS n FROM CHAT_MESSAGE').get()).toEqual({ n: 6 });
    exec.mockRestore();
  });

  it('DBから読めなくても、チャットは使える(メモリの中だけ)', () => {
    const c = new Chat(new DatabaseSync(':memory:'), T);
    expect(c.post(a, 'hello', T)).toMatchObject({ ok: true });
    expect(c.recentLog()).toHaveLength(1);
    expect(c.search(null, 1, T)).toHaveLength(1);
  });
});

describe('お知らせ', () => {
  const file = () => openDatabase(':memory:', SCHEMA);

  it('足す・新しい順に読む・消せる。再読み込みしても残る。長すぎるものは断る', () => {
    const f = file();
    const n = new Announcements(f);
    expect(n.list()).toEqual([]);
    expect(n.add('', '本文')).toMatchObject({ ok: false });
    expect(n.add('あ'.repeat(41), '本文')).toMatchObject({ ok: false });
    expect(n.add('題', 'x'.repeat(501))).toMatchObject({ ok: false });
    n.add('一つ目', '本文1', 1);
    n.add('二つ目', '行1\n行2<b>', 2);
    expect(n.list().map((x) => x.title)).toEqual(['二つ目', '一つ目']);
    expect(n.list()[0].body).toBe('行1\n行2b');
    expect(new Announcements(f).list()).toHaveLength(2);
    expect(n.remove(1)).toBe(true);
    expect(n.remove(99)).toBe(false);
    expect(new Announcements(f).list().map((x) => x.id)).toEqual([2]);
    // the removed one keeps its row, marked as deleted
    expect(f.prepare('SELECT DELETE_FLAG AS d FROM ANNOUNCEMENT WHERE ANNOUNCEMENT_ID = 1').get()).toEqual({ d: 1 });
    // a new one never takes the number of a removed one
    n.remove(2);
    expect(n.add('三つ目', '本文', 3)).toMatchObject({ ok: true, item: { id: 3 } });
  });

  it('DB がなくても落ちない', () => {
    const n = new Announcements(null);
    expect(n.add('題', '本文', 1)).toMatchObject({ ok: true });
    expect(n.list()).toHaveLength(1);
  });

  it('強制表示・英語の本文を持てる', () => {
    const f = file();
    const n = new Announcements(f);
    expect(n.add('題', '本文', 1, { titleEn: 'x'.repeat(81) })).toMatchObject({ ok: false });
    const r = n.add('緊急メンテナンス', '本文', 2, { force: true, titleEn: 'Emergency maintenance', bodyEn: 'Body' });
    expect(r).toMatchObject({ ok: true, item: { force: true, titleEn: 'Emergency maintenance' } });
    expect(new Announcements(f).list()).toEqual([{ id: 1, at: 2, title: '緊急メンテナンス', body: '本文', force: true, titleEn: 'Emergency maintenance', bodyEn: 'Body' }]);
  });

  it('見せるのは30件まで。DB からは消さず、180日で消える', () => {
    const f = file();
    const n = new Announcements(f);
    for (let i = 1; i <= 35; i++) n.add(`t${i}`, 'b', i);
    expect(n.list()).toHaveLength(30);
    expect(n.list()[0].title).toBe('t35');
    expect(new Announcements(f).list()).toHaveLength(30);
    expect(f.prepare('SELECT count(*) AS n FROM ANNOUNCEMENT').get()).toEqual({ n: 35 });
    const c = startCleanup(f, { news: n }, undefined, 0);
    c.run(180 * 86_400_000 + 10.5);
    c.stop();
    expect(f.prepare('SELECT count(*) AS n FROM ANNOUNCEMENT').get()).toEqual({ n: 25 });
    // the list shown leaves them at once too (not only at the next restart)
    expect(n.list().map((x) => x.title)).toEqual(Array.from({ length: 25 }, (_, i) => `t${35 - i}`));
  });
});
