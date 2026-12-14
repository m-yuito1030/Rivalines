import { describe, expect, it } from 'vitest';
import { compose, parseChord, parseTheme, RANGES } from './compose';
import { SONGS } from './songs';

const recorded: Record<string, number[]> = {};
for (const path of Object.keys(import.meta.glob('./samples/*/*.mp3', { query: '?url' }))) {
  const [, inst, pitch] = /\/(\w+)\/(\d+)\.mp3$/.exec(path)!;
  (recorded[inst] ??= []).push(Number(pitch));
}

describe('音楽', () => {
  it('ジャズは45曲(うちビッグバンドが20曲)で、12のキーがそろう。クラシックは決まった旋律のビッグバンド', () => {
    const jazz = SONGS.filter((s) => !s.theme);
    const classical = SONGS.filter((s) => s.theme);
    expect(jazz.length).toBe(45);
    expect(jazz.filter((s) => s.band).length).toBe(20);
    expect(new Set(jazz.map((s) => s.key)).size).toBe(12);
    expect(classical.length).toBeGreaterThan(0);
    expect(classical.every((s) => s.band)).toBe(true);
  });

  it('曲名と元の数は、すべての曲で重ならない', () => {
    expect(new Set(SONGS.map((s) => s.title)).size).toBe(SONGS.length);
    expect(new Set(SONGS.map((s) => s.seed)).size).toBe(SONGS.length);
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

  it('決まった旋律は、読めて、小節の拍が合い、和音の小節数と同じ。合わなければ失敗する', () => {
    expect(parseTheme('c4 d4 e4:2 | f4:.5 g4:.5 a4:3', 4).map((n) => n.pitch)).toEqual([60, 62, 64, 65, 67, 69]);
    expect(parseTheme('bb3:4 | f#5 r c5:2 | eb4:4', 4)[0].pitch).toBe(58);
    expect(() => parseTheme('c4 d4 e4', 4)).toThrow(/bar 1/);
    expect(() => parseTheme('c4 d4 e4 h4', 4)).toThrow(/unreadable/);
    for (const song of SONGS.filter((s) => s.theme))
      for (const [name, text] of Object.entries(song.theme!)) {
        expect(text.split('|').length, `${song.title} ${name}`).toBe(song.sections[name].split('|').length);
        expect(() => parseTheme(text, song.feel === 'waltz' ? 3 : 4), song.title).not.toThrow();
      }
  });

  it('知らないコードは、黙って鳴らさず失敗する', () => {
    expect(() => parseChord('H7')).toThrow();
    expect(parseChord('C7', 5).root).toBe(5);
  });
});
