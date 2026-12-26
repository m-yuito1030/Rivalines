import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Chat, CHAT_DAYS, CHAT_KEEP } from './chat';
import { Announcements, shownIn } from './announcements';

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
    let c = new Chat(f, start);
    let ok = 0;
    for (let i = 0; i < 300; i++) if (c.post(a, `m${i}`, start + i * 3000).ok) ok++;
    c.close();
    c = new Chat(f, start + 900_000);
    for (let i = 300; i < 600; i++) if (c.post(a, `m${i}`, start + i * 3000).ok) ok++;
    expect(ok).toBe(500);
    expect(c.post(b, 'ほかの人', start + 1_800_000).ok).toBe(true);
    expect(c.post(a, '次の日', start + 900_000 + 86_400_000 + 1).ok).toBe(true);
    c.close();
    c = new Chat(f, start + 1_800_000, 100);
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
    const c = new Chat(f, T);
    for (let i = 0; i < CHAT_KEEP + 5; i++) c.post({ id: i % 2 ? 1 : 2 + i, name: 'n' }, `m${i}`, T + i * 60_000);
    c.close();
    const d = new Chat(f, T + DAY);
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
    const c = new Chat(f, T);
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
    const d = new Chat(f, T + (CHAT_DAYS + 2) * DAY);
    expect(d.recentLog()).toEqual([]);
    d.close();
  });

  it('退会・BANした人の発言は、画面には出ないが、期限までは運営が読める', () => {
    const f = file();
    const c = new Chat(f, T);
    c.post(b, 'two', T);
    c.post(a, 'one', T);
    c.hide(1);
    expect(c.authors()).toEqual([2]);
    c.close();
    const d = new Chat(f, T);
    expect(d.recentLog().map((m) => m.text)).toEqual(['two']);
    expect(d.search(1, 120, T).map((m) => m.text)).toEqual(['one']);
    d.purge(T + CHAT_DAYS * DAY + 1);
    expect(d.search(1, 120, T)).toEqual([]);
    // The number of a deleted message is not used again
    const r = d.post(b, 'three', T + 60_000);
    expect(r.ok && r.msg.id).toBe(3);
    d.close();
  });

  it('ファイルが壊れていても、チャットは使える(メモリの中だけ)', () => {
    const f = file();
    writeFileSync(f, 'broken '.repeat(200));
    const c = new Chat(f, T);
    expect(c.post(a, 'hello', T)).toMatchObject({ ok: true });
    expect(c.recentLog()).toHaveLength(1);
    expect(c.search(null, 1, T)).toHaveLength(1);
  });
});

describe('お知らせ', () => {
  const file = () => join(mkdtempSync(join(tmpdir(), 'news-')), 'announcements.json');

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
  });

  it('読み取り専用(次期バージョン)は、本稼働のファイルを読むだけで、書けない。ファイルの更新に追随する', () => {
    const f = file();
    const live = new Announcements(f);
    const follow = new Announcements(f, true);
    expect(follow.list()).toEqual([]);
    expect(follow.add('x', 'y')).toMatchObject({ ok: false });
    live.add('お知らせ', '本文', 5);
    expect(follow.list().map((x) => x.title)).toEqual(['お知らせ']);
    writeFileSync(f, '壊れたデータ');
    expect(follow.list()).toEqual([]); // 壊れていても落ちない
  });

  it('出す先・強制表示・英語の本文を持てる。昔の形式は「両方・通常」。どのワールドに出すかで絞れる', () => {
    const n = new Announcements(file());
    expect(n.add('題', '本文', 1, { target: 'zzz' as never })).toMatchObject({ ok: false });
    expect(n.add('題', '本文', 1, { titleEn: 'x'.repeat(81) })).toMatchObject({ ok: false });
    const r = n.add('緊急メンテナンス', '本文', 2, { target: 'live', force: true, titleEn: 'Emergency maintenance', bodyEn: 'Body' });
    expect(r).toMatchObject({ ok: true, item: { target: 'live', force: true, titleEn: 'Emergency maintenance' } });
    const plain = n.add('通常', '本文', 3);
    expect(plain).toMatchObject({ ok: true, item: { target: 'both' } });
    if (r.ok) {
      expect(shownIn(r.item, 'live')).toBe(true);
      expect(shownIn(r.item, 'next')).toBe(false);
    }
    expect(shownIn({ id: 1, at: 0, title: 'a', body: 'b' }, 'next')).toBe(true);
    expect(shownIn({ id: 1, at: 0, title: 'a', body: 'b', target: 'next' }, 'live')).toBe(false);
  });

  it('30件までしか残さない(古いものから消える)', () => {
    const n = new Announcements(file());
    for (let i = 1; i <= 35; i++) n.add(`t${i}`, 'b', i);
    expect(n.list()).toHaveLength(30);
    expect(n.list()[0].title).toBe('t35');
  });
});
