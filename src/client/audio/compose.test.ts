import { describe, expect, it } from 'vitest';
import { compose, parseChord, RANGES } from './compose';
import { SONGS } from './songs';

const recorded: Record<string, number[]> = {};
for (const path of Object.keys(import.meta.glob('./samples/*/*.mp3', { query: '?url' }))) {
  const [, inst, pitch] = /\/(\w+)\/(\d+)\.mp3$/.exec(path)!;
  (recorded[inst] ??= []).push(Number(pitch));
}

describe('音楽', () => {
  it('曲は45曲(うちビッグバンドが20曲)で、曲名と元の数が重ならず、12のキーがそろう', () => {
    expect(SONGS.length).toBe(45);
    expect(SONGS.filter((s) => s.band).length).toBe(20);
    expect(new Set(SONGS.map((s) => s.title)).size).toBe(45);
    expect(new Set(SONGS.map((s) => s.seed)).size).toBe(45);
    expect(new Set(SONGS.map((s) => s.key)).size).toBe(12);
  });

  it('どの楽器にも、使う音域を3半音以内でまかなう録音がある', () => {
    for (const [inst, [low, high]] of Object.entries(RANGES))
      for (let p = low; p <= high; p++) expect(Math.min(...recorded[inst].map((r) => Math.abs(r - p))), `${inst} ${p}`).toBeLessThanOrEqual(3);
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
      expect(Number.isFinite(n.vel) && n.vel > 0 && n.vel <= 1.5).toBe(true);
      if (['lead', 'section', 'piano', 'bass', 'tom'].includes(n.part)) {
        const [low, high] = RANGES[n.inst!];
        expect(n.pitch >= low && n.pitch <= high, `${n.inst} ${n.pitch}`).toBe(true);
      }
    }
    expect(compose(song)).toEqual(t);
  });

  it('知らないコードは、黙って鳴らさず失敗する', () => {
    expect(() => parseChord('H7')).toThrow();
    expect(parseChord('C7', 5).root).toBe(5);
  });
});
