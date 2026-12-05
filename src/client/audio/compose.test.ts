import { describe, expect, it } from 'vitest';
import { compose, parseChord } from './compose';
import { SONGS } from './songs';

describe('音楽', () => {
  it('曲は10曲で、曲名が重ならない', () => {
    expect(SONGS.length).toBe(10);
    expect(new Set(SONGS.map((s) => s.title)).size).toBe(10);
  });

  it.each(SONGS)('$title: 1分から4分の長さで、音の高さと時刻がまともで、何度作っても同じ', (song) => {
    const t = compose(song);
    expect(t.seconds).toBeGreaterThan(60);
    expect(t.seconds).toBeLessThan(240);
    for (const part of ['lead', 'piano', 'bass', 'hat'] as const) expect(t.notes.some((n) => n.part === part)).toBe(true);
    for (const n of t.notes) {
      expect(n.at).toBeGreaterThanOrEqual(0);
      expect(n.at + n.len).toBeLessThan(t.seconds);
      expect(n.len).toBeGreaterThan(0);
      if (n.part === 'lead') expect(n.pitch >= 55 && n.pitch <= 92).toBe(true);
      if (n.part === 'bass') expect(n.pitch >= 28 && n.pitch <= 62).toBe(true);
    }
    expect(compose(song)).toEqual(t);
  });

  it('知らないコードは、黙って鳴らさず失敗する', () => {
    expect(() => parseChord('H7')).toThrow();
    expect(parseChord('C7', 5).root).toBe(5);
  });
});
