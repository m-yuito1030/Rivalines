import { describe, expect, it } from 'vitest';
import { gainFor, round } from './streamMusic';

describe('music of the stream', () => {
  it('plays every tune once a round, and never the same one twice in a row', () => {
    for (let last = 0; last < 5; last++) {
      const order = round(5, last);
      expect([...order].sort()).toEqual([0, 1, 2, 3, 4]);
      expect(order[0]).not.toBe(last);
    }
  });

  it('raises quiet tunes, but not over the peak', () => {
    expect(gainFor([new Float32Array(100).fill(0.013)])).toBeCloseTo(10);
    const spiky = new Float32Array(10000);
    spiky[0] = 0.5;
    expect(gainFor([spiky])).toBeCloseTo(1.7);
    expect(gainFor([new Float32Array(10)])).toBe(1);
  });
});
