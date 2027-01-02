import { describe, expect, it, vi } from 'vitest';
import { HIDDEN_MS, LIMIT_KEY, MAX_RELOADS, compare, createGuard, fetchBuild, longAway, reloadToward, reloadUrl, type GuardEnv } from './versionGuard';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

function setup(current: string, served: string | null, href = 'https://example.test/live/?src=x') {
  const storage = memory();
  const replaced: string[] = [];
  const env: GuardEnv = {
    current,
    served: async () => (served === null ? null : { build: served, version: served.split('+')[0] }),
    storage,
    href: () => href,
    replace: (url) => void replaced.push(url),
  };
  const ui = { loading: vi.fn(), countdown: vi.fn((done: () => void) => done()), stuck: vi.fn() };
  return { env, ui, storage, replaced, guard: createGuard(env, ui) };
}

describe('版の確かめ(R-53)', () => {
  it('署名が同じなら読み込み直さず、上限の記録を消す', async () => {
    const s = setup('3.0.0+aaaaaaa', '3.0.0+aaaaaaa');
    s.storage.setItem(LIMIT_KEY, JSON.stringify({ target: '3.0.0+aaaaaaa', count: 1 }));
    expect(await s.guard.check('open')).toBe(false);
    expect(s.replaced).toEqual([]);
    expect(s.storage.getItem(LIMIT_KEY)).toBeNull();
  });
  it('違えば、開いたときはすぐ、署名付きのアドレスで読み込み直す', async () => {
    const s = setup('3.0.0+aaaaaaa', '3.0.0+bbbbbbb');
    expect(await s.guard.check('open')).toBe(true);
    expect(s.ui.loading).toHaveBeenCalled();
    expect(s.replaced).toEqual(['https://example.test/live/?src=x&v=3.0.0%2Bbbbbbbb']);
  });
  it('遊んでいる途中は、数えてから読み込み直す', async () => {
    const s = setup('3.0.0+aaaaaaa', '3.0.0+bbbbbbb');
    await s.guard.check('playing');
    expect(s.ui.countdown).toHaveBeenCalledTimes(1);
    expect(s.replaced).toHaveLength(1);
  });
  it('同じ署名へ2回読み込み直しても合わなければ止まり、帯を出す', async () => {
    const s = setup('3.0.0+aaaaaaa', '3.0.1+bbbbbbb');
    s.storage.setItem(LIMIT_KEY, JSON.stringify({ target: '3.0.1+bbbbbbb', count: MAX_RELOADS }));
    expect(await s.guard.check('open')).toBe(false);
    expect(s.replaced).toEqual([]);
    expect(s.ui.stuck).toHaveBeenCalledWith('3.0.1');
    // Once stopped, it does not try again in this page
    expect(await s.guard.check('resume')).toBe(false);
    expect(s.ui.stuck).toHaveBeenCalledTimes(1);
  });
  it('上限は目標の署名ごとに数える', () => {
    const s = setup('3.0.0+aaaaaaa', null);
    expect(reloadToward(s.env, '3.0.1+b')).toBe(true);
    expect(reloadToward(s.env, '3.0.1+b')).toBe(true);
    expect(reloadToward(s.env, '3.0.1+b')).toBe(false);
    expect(reloadToward(s.env, '3.0.2+c')).toBe(true);
    expect(s.replaced).toHaveLength(3);
  });
  it('build.json が読めないときと、署名が dev のときは何もしない', async () => {
    expect((await compare(setup('3.0.0+a', null).env)).kind).toBe('unknown');
    expect((await compare(setup('dev', '3.0.0+b').env)).kind).toBe('unknown');
    const fail = async (res: () => Promise<Response>) => {
      vi.stubGlobal('fetch', vi.fn(res));
      const r = await fetchBuild('/build.json');
      vi.unstubAllGlobals();
      return r;
    };
    expect(await fail(() => Promise.reject(new Error('offline')))).toBeNull();
    expect(await fail(async () => new Response('nope', { status: 404 }))).toBeNull();
    expect(await fail(async () => new Response('maintenance', { status: 503 }))).toBeNull();
    expect(await fail(async () => new Response('<html>', { status: 200 }))).toBeNull();
    expect(await fail(async () => new Response('{"version":"3.0.0"}', { status: 200 }))).toBeNull();
    expect(await fail(async () => new Response('{"build":"3.0.0+abc","version":"3.0.0"}', { status: 200 }))).toEqual({ build: '3.0.0+abc', version: '3.0.0' });
  });
  it('アドレス: v を付け、+ は %2B になり、ほかの値は残り、前の v だけ置き換わる', () => {
    expect(reloadUrl('https://e.test/?src=x&v=2.0.0%2Bold&a=1', '3.0.0+new')).toBe('https://e.test/?src=x&v=3.0.0%2Bnew&a=1');
    expect(reloadUrl('https://e.test/live/', '3.0.0+n')).toBe('https://e.test/live/?v=3.0.0%2Bn');
  });
  it('ワールドにつないだとき: サーバーの版が違っても、build.json が画面と同じなら読み込み直さない', async () => {
    const same = setup('3.0.0+aaaaaaa', '3.0.0+aaaaaaa');
    expect(await same.guard.onServerVersion('3.0.1', '3.0.0')).toBe(false);
    expect(same.replaced).toEqual([]);
    const differs = setup('3.0.0+aaaaaaa', '3.0.1+bbbbbbb');
    expect(await differs.guard.onServerVersion('3.0.0', '3.0.0')).toBe(false); // same version: build.json is not even read
    expect(await differs.guard.onServerVersion('3.0.1', '3.0.0')).toBe(true);
    expect(differs.replaced).toHaveLength(1);
  });
  it('つなぎ直し: 違えば署名付きのアドレスへ、同じなら今までどおり読み込み直す', async () => {
    const plain = vi.fn();
    const differs = setup('3.0.0+a', '3.0.0+b');
    await differs.guard.beforeReconnectReload(plain);
    expect(differs.replaced).toHaveLength(1);
    expect(plain).not.toHaveBeenCalled();
    const same = setup('3.0.0+a', '3.0.0+a');
    await same.guard.beforeReconnectReload(plain);
    expect(plain).toHaveBeenCalledTimes(1);
  });
  it('配布ファイルが読めないときも、同じ上限の記録で読み込み直す', async () => {
    const s = setup('3.0.0+a', '3.0.0+a');
    await s.guard.onStaleFiles();
    await s.guard.onStaleFiles();
    await s.guard.onStaleFiles();
    expect(s.replaced).toHaveLength(MAX_RELOADS);
    expect(s.ui.stuck).toHaveBeenCalledWith('3.0.0');
    // Opening again with the same signature does not reset that limit (it would reload forever)
    expect(await s.guard.check('open')).toBe(false);
    expect(s.storage.getItem(LIMIT_KEY)).not.toBeNull();
  });
  it('裏にいた時間: 5分未満では確かめず、5分以上で確かめる', () => {
    expect(longAway(null, 10 * HIDDEN_MS)).toBe(false);
    expect(longAway(1000, 1000 + HIDDEN_MS - 1)).toBe(false);
    expect(longAway(1000, 1000 + HIDDEN_MS)).toBe(true);
  });
});
