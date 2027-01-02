import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { generateTerrain } from '../../world/terrain';
import { bigHeight, makeWorldMap } from '../../world/bigTerrain';
import { Transit } from '../network/transit';
import { Simulation } from '../simulation';
import { FIRST_SLOT, IND_SIZE, IND_SPACING, type IndustryKind, PER_REGION, PORT_SEA_REACH } from './config';
import { Industries } from './industries';
import { newIndustry, placeNewIndustriesRegion, portHasSea, seaTest } from './placement';
import type { Industry, IndustrySave } from './types';

const IRON: IndustryKind[] = ['mine', 'mill', 'factory'];
const isNew = (i: Industry) => !IRON.includes(i.kind);
const world = (seed: number, save?: unknown) => new Simulation(new GameMap(512, seed, generateTerrain({ size: 512, seed })), save as never, { multi: true, industry: true });

/** A small map: flat land, with sea on the west (x < 40) and, if asked, a small lake */
function coastMap(opts: { sea?: boolean; lake?: boolean } = {}) {
  const size = 256;
  const h = new Uint8Array(size * size).fill(SEA_LEVEL + 10);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (opts.sea !== false && x < 40) h[y * size + x] = SEA_LEVEL - 10;
      if (opts.lake && x >= 150 && x < 156 && y >= 150 && y < 156) h[y * size + x] = SEA_LEVEL - 10;
    }
  const map = new GameMap(size, 3, h);
  const transit = new Transit(map);
  return { map, transit, ind: new Industries(map, transit) };
}

describe('食品と木材の産業の置き場所', () => {
  it('新しい世界の鉄の流れは v3 の前と同じ場所(種 5)', () => {
    const iron = world(5)
      .industry!.list.filter((i) => !isNew(i))
      .map((i) => [i.id, i.kind, i.x, i.y]);
    // Recorded with the placement before v3 (develop-v3 before G-2)
    expect(iron).toEqual([
      [1, 'mine', 126, 393],
      [2, 'mine', 498, 141],
      [3, 'mill', 56, 396],
      [4, 'factory', 396, 254],
    ]);
  });

  it('新しい種類は決まった番号を使い、番号は重ならない', () => {
    const list = world(5).industry!.list;
    const ids = list.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const i of list.filter(isNew)) {
      const slot = i.id % 16;
      const first = FIRST_SLOT[i.kind]!;
      expect(slot).toBeGreaterThanOrEqual(first);
      expect(slot).toBeLessThan(first + PER_REGION[i.kind]);
    }
    for (const i of list.filter((x) => !isNew(x))) expect(i.id % 16).toBeLessThanOrEqual(4);
  });

  it('同じ種なら、区画を見つけた順番に関係なく同じ場所・同じ番号になる', () => {
    const run = (order: [number, number][]) => {
      const map = makeWorldMap(2048, 41);
      const ind = new Industries(map, new Transit(map));
      for (const [rx, ry] of order) ind.ensureRegion(rx, ry);
      return ind.save().list.sort((a, b) => a.id - b.id);
    };
    const a = run([
      [0, 0],
      [1, 0],
    ]);
    const b = run([
      [1, 0],
      [0, 0],
    ]);
    expect(a.some(isNew)).toBe(true);
    expect(b).toEqual(a);
  }, 120_000);

  it('漁港は海から3マス以内だけにでき、湖のそばにはできない', () => {
    const { map, ind } = coastMap({ lake: true });
    ind.ensureRegion(0, 0);
    const ports = ind.list.filter((i) => i.kind === 'port');
    expect(ports.length).toBe(1);
    for (const p of ports) {
      expect(p.x).toBeGreaterThanOrEqual(40);
      expect(p.x).toBeLessThanOrEqual(39 + PORT_SEA_REACH);
      for (let y = p.y; y < p.y + IND_SIZE.port; y++) for (let x = p.x; x < p.x + IND_SIZE.port; x++) expect(map.heightAt(x, y)).toBeGreaterThan(SEA_LEVEL + 1);
    }
    const water = seaTest(map);
    expect(water.sea(20, 100)).toBe(true);
    expect(water.low(152, 152)).toBe(true);
    expect(water.sea(152, 152)).toBe(false);
    // Right next to the lake: no sea
    expect(portHasSea(water.sea, 157, 152)).toBe(false);
  });

  it('海のない区画には漁港を置かず、食品工場は農場のそばに置く', () => {
    const { ind } = coastMap({ sea: false, lake: true });
    ind.ensureRegion(0, 0);
    const kinds = ind.list.map((i) => i.kind);
    expect(kinds).not.toContain('port');
    const farm = ind.list.find((i) => i.kind === 'farm')!;
    const plant = ind.list.find((i) => i.kind === 'foodplant')!;
    expect(farm).toBeDefined();
    expect(Math.hypot(plant.x - farm.x, plant.y - farm.y)).toBeLessThanOrEqual(160);
  });

  it('大きい地図の川は、漁港の海にならない', () => {
    const map = makeWorldMap(8192, 7);
    const water = seaTest(map);
    // Find a river tile: water on the map, but land before the rivers are dug
    let found: [number, number] | null = null;
    for (let y = 64; y < 8192 && !found; y += 37)
      for (let x = 64; x < 8192 && !found; x += 5) if (bigHeight(x, y, 7) <= SEA_LEVEL && bigHeight(x, y, 7, undefined, true) > SEA_LEVEL + 2) found = [x, y];
    expect(found).not.toBeNull();
    const [rx, ry] = found!;
    expect(map.heightAt(rx, ry)).toBeLessThanOrEqual(SEA_LEVEL);
    expect(water.low(rx, ry)).toBe(false);
    expect(water.sea(rx, ry)).toBe(false);
  }, 120_000);

  it('何度呼んでも同じで、まわりの産業から離れる', () => {
    const { map } = coastMap();
    const existing = [newIndustry(1, 'mine', 100, 100)];
    const a = placeNewIndustriesRegion(map, 0, 0, [], existing);
    expect(placeNewIndustriesRegion(map, 0, 0, [], existing)).toEqual(a);
    for (const i of a) expect(Math.hypot(i.x - 100, i.y - 100)).toBeGreaterThanOrEqual(IND_SPACING);
  });
});

describe('少しずつ置く(サーバーの1回の処理を短くする)', () => {
  it('少しずつ置いても、一度に置いたときと同じ場所・同じ番号になり、途中で何度も止まる', () => {
    const at = (steps: boolean) => {
      const map = makeWorldMap(2048, 41);
      const ind = new Industries(map, new Transit(map));
      let n = 0;
      let worst = 0;
      if (steps) {
        const g = ind.ensureRegionSteps(1, 0);
        for (;;) {
          const t0 = performance.now();
          const r = g.next();
          worst = Math.max(worst, performance.now() - t0);
          if (r.done) break;
          n++;
        }
      } else ind.ensureRegion(1, 0);
      return { list: ind.save().list, n, worst };
    };
    const a = at(true);
    expect(a.list).toEqual(at(false).list);
    expect(a.n).toBeGreaterThan(500);
    console.log(`steps ${a.n}, longest step ${a.worst.toFixed(1)} ms`);
  }, 120_000);
});

describe('今のワールドに新しい産業を置く', () => {
  it('産業のあるセーブでは、道路・建物・線路の上と、鉄の流れの実際の位置の近くに置かない', () => {
    const { map, transit, ind } = coastMap();
    // Roads every 12 rows, rails every 12 columns, houses in between: few free spots remain
    for (let y = 0; y < map.size; y++)
      for (let x = 40; x < map.size; x++) {
        const i = map.idx(x, y);
        if (y % 12 === 0) map.road.set(i, 1);
        else if (x % 12 === 0) map.rail.set(i, 1);
        else if ((x + y) % 7 === 0) map.building.set(i, 1);
      }
    // The mill sat on a road (v2.x): it is moved on loading
    const mill = newIndustry(3, 'mill', 100, 96);
    const mine = newIndustry(1, 'mine', 180, 181);
    ind.restore({ v: 1, list: [mine, mill], towns: [], regions: [0], month: 0 });
    const moved = ind.get(3)!;
    const placedNew = ind.list.filter(isNew);
    expect(ind.regions3.has(0)).toBe(true);
    for (const n of placedNew) {
      for (let y = n.y; y < n.y + IND_SIZE[n.kind]; y++)
        for (let x = n.x; x < n.x + IND_SIZE[n.kind]; x++) {
          const i = map.idx(x, y);
          expect([map.road.get(i), map.rail.get(i), map.building.get(i)]).toEqual([0, 0, 0]);
        }
      for (const iron of [ind.get(1)!, moved]) expect(Math.hypot(n.x - iron.x, n.y - iron.y)).toBeGreaterThanOrEqual(IND_SPACING);
    }
    void transit;
  });

  it('産業のないセーブ(公開サーバーの形)を読むと、鉄の流れと新しい種類が一度に置かれ、番号が重ならない', () => {
    const old = new Simulation(new GameMap(512, 5, generateTerrain({ size: 512, seed: 5 })), undefined, { multi: true });
    const json = JSON.parse(JSON.stringify(old.state()));
    expect(json.industry).toBeUndefined();
    const sim = world(5, json);
    const list = sim.industry!.list;
    expect(list.some((i) => i.kind === 'mine')).toBe(true);
    expect(list.some(isNew)).toBe(true);
    const ids = list.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(sim.industry!.save().regions3).toEqual(sim.industry!.save().regions);
  });

  it('古いセーブ(新しい産業がない)を読むと新しい産業が置かれ、読み直しても移らない', () => {
    const sim = world(5);
    const full = sim.industry!.save();
    const json = JSON.parse(JSON.stringify(sim.state()));
    // The v2.x form: only the iron chain, no regions3
    json.industry = { v: 1, list: full.list.filter((i) => !isNew(i)), towns: [], regions: full.regions, month: full.month };
    const once = world(5, json);
    const first: IndustrySave = once.industry!.save();
    expect(first.list.filter(isNew).length).toBeGreaterThan(0);
    const again = world(5, JSON.parse(JSON.stringify(once.state())));
    expect(again.industry!.save()).toEqual(first);
  });
});
