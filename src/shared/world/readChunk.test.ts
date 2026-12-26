import { describe, expect, it } from 'vitest';
import { makeWorldMap } from './bigTerrain';
import { u16Layer } from './tileLayer';

describe('reading a chunk at once', () => {
  it('gives the same values as reading tile by tile, on small and big layers, at the edge too', () => {
    for (const size of [150, 4000]) {
      const l = u16Layer(size);
      for (let k = 0; k < 4000; k++) l.set(((k * 7919) % 150) * size + ((k * 104729) % 150), (k % 900) + 1);
      for (const [cx, cy] of [
        [0, 0],
        [1, 1],
        [2, 0],
        [0, 2],
        [2, 2],
      ]) {
        const c = l.readChunk(cx, cy)!;
        for (let i = 0; i < 4096; i++) {
          const x = cx * 64 + (i % 64);
          const y = cy * 64 + (i >> 6);
          expect(c[i]).toBe(x < size && y < size ? l.get(y * size + x) : 0);
        }
      }
    }
    expect(u16Layer(4000).readChunk(5, 5)).toBeNull();
  });

  it('knows the terraformed tiles of each chunk, and a chunk generated later has them', () => {
    const map = makeWorldMap(65535, 7);
    map.restoreEdit(map.idx(64000, 64000), 90);
    map.setHeight(64001, 64000, 91);
    map.setHeight(64001, 64000, 92);
    expect(map.editsIn(1000, 1000)).toEqual([
      [map.idx(64000, 64000), 90],
      [map.idx(64001, 64000), 92],
    ]);
    expect(map.editsIn(1001, 1000)).toEqual([]);
    expect(map.heightAt(64001, 64000)).toBe(92);
  });
});
