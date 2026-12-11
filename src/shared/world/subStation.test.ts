import { describe, expect, it } from 'vitest';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import { hasSub, subDepth } from './subway';
import { layUnderStationTracks, planSubStation, subStationDigCost } from './stations';

const land = (size = 32): GameMap => new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
const opts = { axis: 1 as const, len: 5, tracks: 2, design: 0 };
const free = () => false;

describe('underground station', () => {
  it('plans a multi-track platform on bare ground, charging for every dug tile', () => {
    const m = land();
    const p = planSubStation(m, 4, 4, opts, 2, free);
    expect(p.ok).toBe(true);
    expect(p.tiles.length).toBe(10);
    expect(p.fresh).toBe(10);
    expect(p.depth).toBe(2);
    expect(subStationDigCost(p)).toBe(10 * (12000 + 4000 * 2));
  });

  it('lays subway tracks (not surface rail) at the chosen depth', () => {
    const m = land();
    const p = planSubStation(m, 4, 4, opts, 3, free);
    layUnderStationTracks(m, { ...p.info, under: p.depth });
    for (const [x, y] of p.tiles) {
      expect(hasSub(m.subway.get(m.idx(x, y)))).toBe(true);
      expect(subDepth(m.subway.get(m.idx(x, y)))).toBe(3);
      expect(m.rail.get(m.idx(x, y))).toBe(0);
    }
  });

  it('fits under surface rail, and is refused on overlapping stops and mixed depths', () => {
    const m = land();
    m.rail.set(m.idx(5, 4), 0b1010);
    expect(planSubStation(m, 4, 4, opts, 1, free).ok).toBe(true);
    expect(planSubStation(land(), 4, 4, opts, 1, () => true).ok).toBe(false);
    const n = land();
    const a = planSubStation(n, 4, 4, { ...opts, tracks: 1 }, 1, free);
    layUnderStationTracks(n, { ...a.info, under: 1 });
    const b = planSubStation(n, 4, 4, { ...opts, tracks: 1, len: 3 }, 2, free);
    expect(b.ok).toBe(true);
    expect(b.depth).toBe(1); // existing track decides the depth
    expect(b.fresh).toBe(0);
  });
});
