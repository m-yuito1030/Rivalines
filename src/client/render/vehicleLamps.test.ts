import { describe, expect, it } from 'vitest';
import { lampLevel, type LampShape, lampSpots } from './vehicleLamps';

const shape: LampShape = { nose: 0.3, tail: 0.2, side: 0.05, z: 3 };

describe('車両のランプ', () => {
  it('夜は点き、昼は消えている。夕方と明け方は、だんだん変わる', () => {
    for (const h of [0, 3, 5, 19, 23.9]) expect(lampLevel(h)).toBe(1);
    for (const h of [7, 9, 12, 17]) expect(lampLevel(h)).toBe(0);
    expect(lampLevel(18)).toBeGreaterThan(0);
    expect(lampLevel(18)).toBeLessThan(1);
    expect(lampLevel(6)).toBeGreaterThan(0);
    expect(lampLevel(6)).toBeLessThan(1);
  });

  it('こちらを向いている側のランプだけが見える(手前へ走るときは前、奥へ走るときは後ろ)', () => {
    for (const dir of [0, 1, 2]) {
      expect(lampSpots(shape, dir, 1)).toHaveLength(2);
      expect(lampSpots(shape, dir, -1)).toHaveLength(0);
    }
    for (const dir of [4, 5, 6]) {
      expect(lampSpots(shape, dir, 1)).toHaveLength(0);
      expect(lampSpots(shape, dir, -1)).toHaveLength(2);
    }
  });

  it('真横を向いているときは、前と後ろの手前側が1つずつ見え、前は進む向きの端にある', () => {
    for (const dir of [3, 7]) {
      const [front] = lampSpots(shape, dir, 1);
      const [back] = lampSpots(shape, dir, -1);
      expect(lampSpots(shape, dir, 1)).toHaveLength(1);
      expect(lampSpots(shape, dir, -1)).toHaveLength(1);
      const right = dir === 7 ? 1 : -1; // on screen, x = u - v
      expect((front[0] - front[1]) * right).toBeGreaterThan(0);
      expect((back[0] - back[1]) * right).toBeLessThan(0);
      expect(front[0] + front[1]).toBeGreaterThan(0); // nearer to the camera than the centre line
      expect(back[0] + back[1]).toBeGreaterThan(0);
    }
  });
});
