import { describe, expect, it } from 'vitest';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import { connect, removeBuilding } from './roads';
import { makeRng, tryPlaceHouse } from './towns';
import type { District, Town } from './town';
import { POP_PER_LEVEL, popMul } from './town';
import {
  DANCHI_L_VARIANT,
  DANCHI_S_VARIANT,
  DANCHI_VARIANT,
  danchiSize,
  fillerAnchorOffset,
  fillerOf,
  fillerOf3,
  footprintOf,
  isDanchi,
  makeBuilding,
  popFactorOf,
} from './buildings';

describe('housing-complex blocks of three sizes', () => {
  it('the size of a block is read from its anchor tile, and fillers point back at the anchor', () => {
    expect(danchiSize(makeBuilding(2, DANCHI_S_VARIANT, false))).toBe('S');
    expect(danchiSize(makeBuilding(3, DANCHI_VARIANT, false))).toBe('M');
    expect(danchiSize(makeBuilding(3, DANCHI_L_VARIANT, false))).toBe('L');
    expect(isDanchi(makeBuilding(3, 12, false))).toBe(false);
    expect(isDanchi(makeBuilding(3, DANCHI_L_VARIANT, true))).toBe(false); // an office is not housing
    expect(footprintOf(makeBuilding(3, DANCHI_L_VARIANT, false))).toBe(3);
    expect(footprintOf(makeBuilding(3, 5, false))).toBe(2);
    expect(footprintOf(makeBuilding(1, 5, false))).toBe(1);
    expect(popFactorOf(makeBuilding(3, DANCHI_L_VARIANT, false))).toBe(2);
    expect(popFactorOf(makeBuilding(3, DANCHI_VARIANT, false))).toBe(1);
    for (const [ox, oy] of [
      [1, 0],
      [0, 1],
      [1, 1],
    ])
      expect(fillerAnchorOffset(fillerOf(ox, oy))).toEqual([ox, oy]);
    for (let oy = 0; oy < 3; oy++) for (let ox = 0; ox < 3; ox++) if (ox || oy) expect(fillerAnchorOffset(fillerOf3(ox, oy))).toEqual([ox, oy]);
    // A filler is never mistaken for a building (level 0)
    expect(fillerOf3(2, 2) & 3).toBe(0);
  });

  it('a housing-complex district builds all three sizes, with the right attached tiles and population; demolishing takes the whole block', () => {
    const size = 128;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
    const d: District = { id: 1, kind: 'danchi', name: 't', x0: 20, y0: 20, x1: 60, y1: 60, state: 'building', placed: 0 };
    const town: Town = { id: 1, name: 't', x: 40, y: 40, pop: 0, houses: 0, roads: [], nextGrowth: 0, pax: 0, tier: 2, districts: [d] };
    map.towns.push(town);
    // Streets on a grid, so there is plenty of open ground beside them
    for (let y = 20; y <= 60; y += 8) for (let x = 20; x < 60; x++) connect(map, x, y, 1, false);
    for (let x = 20; x <= 60; x += 8) for (let y = 20; y < 60; y++) connect(map, x, y, 2, false);
    for (let y = 20; y <= 60; y++) for (let x = 20; x <= 60; x++) if (map.road.get(map.idx(x, y))) town.roads.push(map.idx(x, y));
    const rng = makeRng(11);
    for (let i = 0; i < 300; i++) tryPlaceHouse(map, town, rng, { district: d });
    const seen = { S: 0, M: 0, L: 0 };
    let pop = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const b = map.building.get(map.idx(x, y));
        const z = danchiSize(b);
        if (!z) continue;
        seen[z]++;
        pop += POP_PER_LEVEL[b & 3] * popFactorOf(b) * popMul(town);
        const n = footprintOf(b);
        for (let oy = 0; oy < n; oy++) {
          for (let ox = 0; ox < n; ox++) {
            if (!ox && !oy) continue;
            const f = map.building.get(map.idx(x - ox, y - oy));
            expect(f & 3, `filler of ${x},${y}`).toBe(0);
            expect(fillerAnchorOffset(f)).toEqual([ox, oy]);
          }
        }
      }
    }
    expect(seen.S).toBeGreaterThan(0);
    expect(seen.M).toBeGreaterThan(0);
    expect(seen.L).toBeGreaterThan(0);
    expect(town.pop).toBe(pop); // the town's people are exactly those of its blocks
    // Demolish a large block through one of its attached tiles: all nine tiles go, and the people with them
    let big: [number, number] | null = null;
    for (let y = 0; y < size && !big; y++) for (let x = 0; x < size && !big; x++) if (danchiSize(map.building.get(map.idx(x, y))) === 'L') big = [x, y];
    const [bx, by] = big!;
    const before = town.pop;
    expect(removeBuilding(map, bx - 2, by - 1)).not.toBeNull();
    for (let oy = 0; oy < 3; oy++) for (let ox = 0; ox < 3; ox++) expect(map.building.get(map.idx(bx - ox, by - oy))).toBe(0);
    expect(town.pop).toBe(before - POP_PER_LEVEL[3] * 2 * popMul(town));
  });
});
