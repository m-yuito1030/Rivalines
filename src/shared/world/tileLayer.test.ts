import { describe, expect, it } from 'vitest';
import { DENSE_MAX, TileLayer } from './tileLayer';

describe('TileLayer.forEachNonZero', () => {
  for (const [name, make] of [
    ['Uint8Array', (n: number) => new Uint8Array(n)],
    ['Uint16Array', (n: number) => new Uint16Array(n)],
  ] as const) {
    it(`${name}: 大きな世界で、0でない所だけを、チャンクごとに小さい順に返す`, () => {
      const size = DENSE_MAX * 4;
      const layer = new TileLayer<Uint8Array | Uint16Array>(size, make as (n: number) => Uint8Array);
      const want = new Map<number, number>();
      let seed = 12345;
      const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
      for (let k = 0; k < 3000; k++) {
        const x = rnd(size);
        const y = rnd(size);
        const v = 1 + rnd(name === 'Uint8Array' ? 255 : 65535);
        layer.set(y * size + x, v);
        want.set(y * size + x, v);
      }
      // Edge cells of a chunk and the last cell of the map
      layer.set(size * size - 1, 7);
      want.set(size * size - 1, 7);
      layer.set(63, 9);
      want.set(63, 9);
      const got = new Map<number, number>();
      layer.forEachNonZero((i, v) => {
        expect(got.has(i)).toBe(false);
        got.set(i, v);
      });
      expect(got).toEqual(want);
    });
  }
});
