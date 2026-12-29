import { describe, expect, it } from 'vitest';
import { GameMap } from '../../shared/world/gameMap';
import { buildViaduct } from '../../shared/world/spans';
import { viaductsInFront } from './viaductFront';

describe('駅の手前の高架', () => {
  const flat = () => new GameMap(64, 1, new Uint8Array(64 * 64).fill(128));
  const station: [number, number][] = [
    [20, 20],
    [21, 20],
  ];
  it('手前の高架だけを選び、奥の高架は選ばない', () => {
    const m = flat();
    buildViaduct(m, 10, 19, 40, 19);
    expect(viaductsInFront(m, station)).toEqual([]);
    buildViaduct(m, 10, 21, 40, 21);
    expect(viaductsInFront(m, station).sort()).toEqual([20, 21, 22, 23].map((x) => m.idx(x, 21)));
  });
  it('高架の上の駅は、隣の高架に隠れない', () => {
    const m = flat();
    for (const y of [20, 21]) buildViaduct(m, 10, y, 40, y);
    expect(viaductsInFront(m, station)).toEqual([]);
  });
});
