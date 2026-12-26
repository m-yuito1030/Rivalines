import { describe, expect, it } from 'vitest';
import { Simulation } from '../sim/simulation';
import { bigHeight, makeWorldMap } from './bigTerrain';

const world = () => {
  const map = makeWorldMap(65535, 7);
  return { map, sim: new Simulation(map, undefined, { multi: true }) };
};
const shown = (sim: Simulation) => sim.map.towns.map((t) => [t.x, t.y, t.pop, t.houses, t.roads.length]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const AT = [40500, 30500] as const;

describe('making towns little by little', () => {
  it('gives the same towns as making them at once in the same order', () => {
    const a = world();
    const b = world();
    b.sim.discoverSoon(...AT, 1);
    // Names and growth near a border depend on which region came first, so make them at once in the same order (nearest first)
    const T = 1024;
    const order = [0, -1, 1]
      .flatMap((dy) => [0, -1, 1].map((dx) => ({ dx, dy })))
      .sort((p, q) => Math.abs(p.dx) + Math.abs(p.dy) - Math.abs(q.dx) - Math.abs(q.dy) || p.dy - q.dy || p.dx - q.dx);
    for (const { dx, dy } of order) a.sim.discoverNear(AT[0] + dx * T, AT[1] + dy * T, 0);
    let steps = 0;
    while (b.sim.discovering && steps++ < 10000) b.sim.discoverStep(0);
    expect(steps).toBeGreaterThan(9); // not all in one go
    expect(shown(b.sim)).toEqual(shown(a.sim));
    expect([...b.map.townRegions].sort()).toEqual([...a.map.townRegions].sort());
  }, 60000);

  it('never saves a half-made region, and leaves waiting ones to be asked for again', () => {
    const a = world();
    const b = world();
    const before = b.map.townRegions.size;
    b.sim.discoverSoon(...AT, 1);
    b.sim.discoverStep(0);
    expect(b.sim.state().townRegions!.length).toBe(before + 1);
    a.sim.discoverNear(...AT, 0); // the region being looked at comes first
    expect(shown(b.sim)).toEqual(shown(a.sim));
    expect(b.sim.discovering).toBe(true);
  }, 60000);

  it('looking at a height does not generate the chunk, and agrees with the generated one', () => {
    const { map } = world();
    const chunks = (map as unknown as { hchunks: Map<number, unknown> }).hchunks;
    const n = chunks.size;
    const peeked = Array.from({ length: 200 }, (_, i) => map.peekHeight(50000 + i, 50000));
    expect(chunks.size).toBe(n);
    expect(peeked).toEqual(peeked.map((_, i) => map.heightAt(50000 + i, 50000)));
    expect(map.peekHeight(50010, 50000)).toBe(bigHeight(50010, 50000, 7));
    map.restoreEdit(map.idx(60000, 60000), 99);
    expect(map.peekHeight(60000, 60000)).toBe(map.heightAt(60000, 60000));
  });
});
