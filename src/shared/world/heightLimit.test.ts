import { describe, expect, it } from 'vitest';
import { makeWorldMap } from './bigTerrain';

describe('高さデータの上限', () => {
  it('上限を超えると古いものから捨て、戻ってきたときは盛り土・切り土も含めて同じ高さになる', () => {
    const map = makeWorldMap(65535, 7);
    map.maxHeightChunks = 8;
    const kept = () => (map as unknown as { hchunks: Map<number, unknown> }).hchunks.size;
    const natural = map.heightAt(1000, 1000);
    map.setHeight(1001, 1000, 200);
    for (let i = 0; i < 40; i++) {
      map.heightAt(5000 + i * 64, 5000);
      expect(kept()).toBeLessThanOrEqual(8);
    }
    expect(map.heightAt(1000, 1000)).toBe(natural);
    expect(map.heightAt(1001, 1000)).toBe(200);
  });
});
