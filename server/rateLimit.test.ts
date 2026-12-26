import { describe, expect, it } from 'vitest';
import { KeyedWindow, PasswordGuard, rateKey } from './limits';
import { Accounts } from './accounts';

describe('rateKey', () => {
  it('leaves IPv4 alone and unwraps IPv4-mapped IPv6', () => {
    expect(rateKey('203.0.113.7')).toBe('203.0.113.7');
    expect(rateKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
  });

  it('counts every address in one IPv6 /64 as the same source', () => {
    const a = rateKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    expect(a).toBe('2001:db8:1:2::/64');
    expect(rateKey('2001:db8:1:2:1:2:3:4')).toBe(a);
    expect(rateKey('2001:0db8:0001:0002::1')).toBe(a);
    expect(rateKey('2001:db8:1:3::1')).not.toBe(a);
  });

  it('handles compressed forms', () => {
    expect(rateKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(rateKey('::1')).toBe('0:0:0:0::/64');
  });
});

describe('KeyedWindow', () => {
  it('allows max events per key within the window, then again after it', () => {
    let now = 0;
    const w = new KeyedWindow(3, 1000, () => now);
    expect([1, 2, 3, 4].map(() => w.take('a'))).toEqual([true, true, true, false]);
    expect(w.take('b')).toBe(true);
    now = 1001;
    expect(w.take('a')).toBe(true);
  });

  it('does not grow without limit when keys are made up', () => {
    let now = 0;
    const w = new KeyedWindow(1, 1000, () => now, 100);
    for (let i = 0; i < 1000; i++) {
      now += 10;
      w.add(`k${i}`);
    }
    expect(w.size).toBeLessThanOrEqual(200);
  });

  it('forgets a key on clear', () => {
    const w = new KeyedWindow(1);
    w.add('x');
    expect(w.count('x')).toBe(1);
    w.clear('x');
    expect(w.count('x')).toBe(0);
  });
});

describe('Accounts.registerProblem', () => {
  it('reports why a registration would fail without changing anything', async () => {
    const dir = `/tmp/rl-test-${process.pid}-${Date.now()}`;
    const acc = new Accounts(`${dir}/accounts.json`);
    expect(acc.registerProblem('a', 'secret1')).not.toBeNull();
    expect(acc.registerProblem('okname', 'x')).not.toBeNull();
    expect(acc.registerProblem('okname', 'secret1')).toBeNull();
    expect(acc.count).toBe(0);
    await acc.register('okname', 'secret1');
    expect(acc.registerProblem('OkName', 'secret1')).not.toBeNull();
  });
});

describe('PasswordGuard', () => {
  it('1つの接続元からは1分に3回まで。その接続元だけでは、ほかの人のログインを止められない', () => {
    let now = 0;
    const g = new PasswordGuard(3, 50, () => now);
    for (let min = 0; min < 15; min++) {
      now = min * 60_000;
      while (!g.locked('bad', 'taro')) g.wrong('bad', 'taro');
      expect(g.locked('home', 'Taro ')).toBe(false);
    }
  });
  it('たくさんの接続元から試しても、1つの名前には15分に50回まで。正しく入れたら数え直す', () => {
    const g = new PasswordGuard(3, 50, () => 0);
    let tries = 0;
    for (let i = 0; i < 100; i++) if (!g.locked(`s${i}`, 'taro')) (tries++, g.wrong(`s${i}`, 'taro'));
    expect(tries).toBe(50);
    expect(g.locked('home', 'jiro')).toBe(false);
    g.right('home', 'taro');
    expect(g.locked('home', 'taro')).toBe(false);
  });
});
