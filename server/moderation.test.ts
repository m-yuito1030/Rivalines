import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { isForSale } from '../src/shared/sim/facility/listings';
import { execute } from './commands/index';
import { Accounts } from './accounts';
import { Reports } from './reports';
import { recordAdmin } from './auditLog';
import { startCleanup } from './db/open';
import { SCHEMA } from './db/schema';
import { OPERATOR, openDatabase } from './sqlite';

const tmp = () => mkdtempSync(join(tmpdir(), 'mod-'));

describe('アカウントの管理', () => {
  it('BAN するとトークンが使えず、解除すれば戻る。理由は保存される', async () => {
    const acc = new Accounts(join(tmp(), 'a.json'));
    const r = await acc.register('taro', 'secret12');
    if (!r.ok) throw new Error('register');
    const t = acc.issueToken(r.account.id);
    expect(acc.fromToken(t)?.id).toBe(r.account.id);
    acc.setBan(r.account.id, '迷惑行為');
    expect(acc.fromToken(t)).toBeNull();
    expect(acc.byId(r.account.id)!.banned?.reason).toBe('迷惑行為');
    acc.setBan(r.account.id, null);
    expect(acc.fromToken(t)?.id).toBe(r.account.id);
  });

  it('パスワードを変えると、それまでのトークンは無効になり、新しいパスワードで入れる', async () => {
    const acc = new Accounts(join(tmp(), 'a.json'));
    const r = await acc.register('taro', 'secret12');
    if (!r.ok) throw new Error('register');
    const old = acc.issueToken(r.account.id);
    expect(await acc.setPassword(r.account.id, 'short')).toMatch(/6文字/);
    expect(await acc.setPassword(r.account.id, 'newsecret1')).toBeNull();
    expect(acc.fromToken(old)).toBeNull();
    expect(await acc.verify('taro', 'secret12')).toBeNull();
    expect((await acc.verify('taro', 'newsecret1'))?.id).toBe(r.account.id);
  });

  it('会社名・プロフィールを消せる。名前または #ID で探せる', async () => {
    const acc = new Accounts(join(tmp(), 'a.json'));
    const r = await acc.register('Taro', 'secret12');
    if (!r.ok) throw new Error('register');
    acc.setProfile(r.account.id, { company: 'ひどい名前', bio: 'ひどい文', color: 1 });
    acc.clearText(r.account.id);
    expect(acc.byId(r.account.id)).toMatchObject({ company: undefined, bio: undefined });
    expect(acc.find('taro')?.id).toBe(r.account.id);
    expect(acc.find(`#${r.account.id}`)?.name).toBe('Taro');
    expect(acc.find('#999')).toBeUndefined();
  });

  it('削除したアカウントのIDは、再起動しても、あとから登録した人に使い回されない', async () => {
    const file = join(tmp(), 'a.json');
    const acc = new Accounts(file);
    const a = await acc.register('aaa', 'secret12');
    const b = await acc.register('bbb', 'secret12');
    if (!a.ok || !b.ok) throw new Error('register');
    expect(acc.remove(b.account.id)).toBe(true);
    expect(acc.find('bbb')).toBeUndefined();
    const again = new Accounts(file); // 再起動
    const c = await again.register('ccc', 'secret12');
    if (!c.ok) throw new Error('register');
    expect(c.account.id).toBeGreaterThan(b.account.id);
    expect(again.count).toBe(2);
    expect(await again.register('bbb', 'secret12')).toMatchObject({ ok: true }); // 名前は空く
  });
});

describe('通報', () => {
  const me = { id: 1, name: 'a' };
  const you = { id: 2, name: 'b' };
  it('理由が必要・自分は不可・同じ相手は1日1回・1日5件まで。保存され、対応済みにすると消える', () => {
    const file = openDatabase(':memory:', SCHEMA);
    const r = new Reports(file);
    expect(r.add(me, me, 'x')).toMatch(/自分/);
    expect(r.add(me, you, '  ')).toMatch(/理由/);
    expect(r.add(me, you, 'あ'.repeat(201))).toMatch(/200/);
    expect(r.add(me, you, '暴言')).toBeNull();
    expect(r.add(me, you, '暴言')).toMatch(/すでに/);
    for (let i = 3; i <= 6; i++) expect(r.add(me, { id: i, name: `n${i}` }, '迷惑')).toBeNull();
    expect(r.add(me, { id: 7, name: 'n7' }, '迷惑')).toMatch(/1日5件/);
    expect(r.add(me, { id: 8, name: 'n8' }, '迷惑', Date.now() + 25 * 3600 * 1000)).toBeNull(); // 翌日は、また出せる
    expect(new Reports(file).all()).toHaveLength(6);
    expect(r.handle({ target: 2 })).toBe(1);
    expect(new Reports(file).all().some((x) => x.target === 2)).toBe(false);
  });

  it('PT-A-21: 対応済み・利用停止で HANDLED_* が入り、一覧から消え、行は残る。1年で消える。退会した人の名前は消える', () => {
    const db = openDatabase(':memory:', SCHEMA);
    const r = new Reports(db);
    const T = Date.UTC(2027, 0, 1);
    expect(r.add(me, you, '暴言', T)).toBeNull();
    expect(r.add(me, { id: 3, name: 'c' }, '迷惑', T)).toBeNull();
    expect(r.add(you, { id: 3, name: 'c' }, '迷惑', T + 1)).toBeNull();
    const id = r.all()[0].id;
    expect(r.handle({ id }, 'dismiss', T + 5)).toBe(1);
    expect(r.handle({ target: 3 }, 'ban', T + 6)).toBe(2);
    expect(r.all()).toEqual([]);
    const rows = () =>
      db.prepare('SELECT REPORTER_ID AS f, REPORTER_NAME AS n, HANDLED_AT AS at, HANDLED_BY AS by, HANDLED_HOW AS how FROM PLAYER_REPORT ORDER BY REPORT_ID').all();
    expect(rows()).toEqual([
      { f: 1, n: 'a', at: T + 5, by: OPERATOR, how: 'dismiss' },
      { f: 1, n: 'a', at: T + 6, by: OPERATOR, how: 'ban' },
      { f: 2, n: 'b', at: T + 6, by: OPERATOR, how: 'ban' },
    ]);
    // a deleted account: reports about it go, its name leaves its own
    r.forget(2, T + 7);
    expect(rows()).toEqual([
      { f: 1, n: 'a', at: T + 6, by: OPERATOR, how: 'ban' },
      { f: 2, n: '', at: T + 6, by: OPERATOR, how: 'ban' },
    ]);
    expect(r.add(me, { id: 9, name: 'z' }, '迷惑', T + 366 * 86_400_000)).toBeNull();
    const c = startCleanup(db, {});
    c.run(T + 366 * 86_400_000);
    c.stop();
    expect(rows()).toHaveLength(1);
  });

  it('PT-A-22: 運営の操作の記録は DB に入り、1年より古いものから消える。パスワード・鍵は書かない', () => {
    const db = openDatabase(':memory:', SCHEMA);
    const T = Date.UTC(2027, 0, 1);
    const from = { via: 'ui' as const, ip: '100.64.0.1' };
    recordAdmin(db, from, 'resetpw', 'alice', 'secret-password', 'ok', T);
    recordAdmin(db, from, 'ban', 'bob', '暴言', 'ok', T + 86_400_000);
    recordAdmin(db, from, 'overview', '', '', 'ok', T);
    const all = () => db.prepare('SELECT ACTION_NAME AS a, TARGET_TEXT AS t, NOTE_TEXT AS n, CREATED_BY AS by FROM ADMIN_ACTION ORDER BY ACTION_ID').all();
    expect(all()).toEqual([
      { a: 'resetpw', t: 'alice', n: null, by: OPERATOR },
      { a: 'ban', t: 'bob', n: '暴言', by: OPERATOR },
    ]);
    expect(JSON.stringify(all())).not.toContain('secret');
    const c = startCleanup(db, {});
    c.run(T + 365.5 * 86_400_000);
    c.stop();
    expect(all()).toEqual([{ a: 'ban', t: 'bob', n: '暴言', by: OPERATOR }]);
  });
});

describe('会社の削除(sim.removePlayer)', () => {
  it('施設は売り出し物件になり、停留所・提携・競りの入札・許可が片付く。他社のものは残る', () => {
    const size = 128;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 20));
    const sim = new Simulation(map, undefined, { multi: true });
    for (let i = 0; i < size * size; i++) {
      map.building.set(i, 0);
      map.road.set(i, 0);
      map.owner.set(i, 0);
    }
    map.towns.length = 0;
    map.facilities.length = 0;
    sim.setOnline([1, 2]);
    execute(sim, 1, { t: 'place', tool: 'hotel', x: 40, y: 40, fac: { design: 3, size: 'M' } });
    execute(sim, 2, { t: 'place', tool: 'hotel', x: 60, y: 60, fac: { design: 3, size: 'M' } });
    execute(sim, 1, { t: 'build', tool: 'road', a: { x: 90, y: 100 }, b: { x: 110, y: 100 } });
    const s1 = sim.transit.addStop(95, 100)!;
    s1.owner = 1;
    const s2 = sim.transit.addStop(105, 100)!;
    s2.owner = 2;
    s2.allow = [1];
    sim.transit.grants.set(2, new Set([1]));
    sim.pacts.pacts.push({ id: 1, a: 1, b: 2, discount: 0.5 });
    sim.removePlayer(1);
    const [h1, h2] = sim.map.facilities;
    expect(isForSale(h1!)).toBe(true);
    expect(h1!.playerId).toBeUndefined();
    expect(h2!.playerId).toBe(2);
    expect(sim.transit.stops.has(s1.id)).toBe(false);
    expect(sim.transit.stops.has(s2.id)).toBe(true);
    expect(s2.allow).toEqual([]);
    expect(sim.transit.grants.get(2)?.has(1)).toBe(false);
    expect(sim.pacts.pacts).toHaveLength(0);
    expect(sim.players.has(1)).toBe(false);
    expect(sim.players.has(2)).toBe(true);
  });

  it('削除した会社は、先週の結果と自社のニュースから消える', () => {
    const size = 128;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 20));
    const sim = new Simulation(map, undefined, { multi: true });
    sim.setOnline([1, 2]);
    sim.pushCompanyNews(1, { kind: 'v3-refund', amount: 100 });
    sim.pushCompanyNews(2, { kind: 'v3-refund', amount: 200 });
    sim.weekly.last = {
      week: 1,
      rows: [
        { id: 1, nw: 5, pax: 5, profit: 5 },
        { id: 2, nw: 1, pax: 1, profit: 1 },
      ],
    };
    sim.removePlayer(1);
    expect(sim.companyNews.map((n) => n.companyId)).toEqual([2]);
    expect(sim.weekly.last?.rows.map((r) => r.id)).toEqual([2]);
  });
});
