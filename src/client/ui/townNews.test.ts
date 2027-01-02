import { describe, expect, it, vi } from 'vitest';

// The panel's DOM helpers touch window at import; only the sentences are tested here
vi.mock('../app/dom', () => ({ $: () => null, esc: (s: string) => s }));
import { newsText } from './townNews';
import type { TownNews } from '../../shared/world/districts';

const n = (over: Partial<TownNews>): TownNews => ({ id: 1, tick: 0, kind: 'pop', town: '青葉', ...over });

describe('街のニュースの文(R-12)', () => {
  it('段階と減り始めの記事に文がある', () => {
    expect(newsText(n({ kind: 'tier', n: 2 }))).toBe('青葉が都市に発展しました');
    expect(newsText(n({ kind: 'decline' }))).toContain('青葉の人口が減り始めました');
  });

  it('場所の無い古い記事も読める。知らない種類の記事は「人口」の文で出さない', () => {
    expect(newsText(n({ kind: 'pop', n: 1000 }))).toBe('青葉の人口が1,000人を超えました');
    expect(newsText(n({ kind: 'future' as TownNews['kind'] }))).toBe('');
    expect(newsText(n({ kind: 'redevDone' }))).toBe('');
  });
});
