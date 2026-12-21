import { describe, expect, it } from 'vitest';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import { connectRail } from './rails';

const H = SEA_LEVEL + 10;
const flat = () => new GameMap(64, 1, new Uint8Array(64 * 64).fill(H));

describe('節点の3層(地上・地下・高架)', () => {
  it('層の判定と、タイル番号への戻しが、3つの層で正しい', () => {
    const m = flat();
    const i = m.idx(10, 12);
    const base = 64 * 64;
    expect([m.layerOf(i), m.layerOf(i + base), m.layerOf(i + 2 * base)]).toEqual([0, 1, 2]);
    expect(m.isUnderNode(i + base)).toBe(true);
    expect(m.isUnderNode(i + 2 * base)).toBe(false);
    expect(m.isMonoNode(i + 2 * base)).toBe(true);
    expect(m.monoNode(i)).toBe(i + 2 * base);
    for (const n of [i, i + base, i + 2 * base]) {
      expect(m.tileOf(n)).toBe(i);
      expect(m.xOf(n)).toBe(10);
      expect(m.yOf(n)).toBe(12);
    }
  });
  it('高架の層は、自分の層の中だけでつながり、地上の線路とは混ざらない', () => {
    const m = flat();
    connectRail(m, 10, 10, 1, true); // surface rail (10,10)-(11,10)
    // monorail tiles (10,10) E and (11,10) W: present (bit 7) with connections
    m.mono.set(m.idx(10, 10), 0x80 | 2);
    m.mono.set(m.idx(11, 10), 0x80 | 8);
    m.mono.set(m.idx(10, 14), 0x80 | 2); // a dead end: nothing joins it
    const a = m.monoNode(m.idx(10, 10));
    expect(m.railAt(a)).toBe(2);
    expect(m.railNext(a, 1)).toBe(m.monoNode(m.idx(11, 10)));
    expect(m.railNext(m.monoNode(m.idx(10, 14)), 1)).toBe(-1); // never falls back to the surface
    expect(m.spanAt(a)).toBe(0);
    // the surface rail still works as before
    expect(m.railNext(m.idx(10, 10), 1)).toBe(m.idx(11, 10));
  });
});
