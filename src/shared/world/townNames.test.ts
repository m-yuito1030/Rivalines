import { describe, expect, it } from 'vitest';
import { TOWN_NAME_BASE, isNumberedTownName, pickTownName } from './townNames';
import { makeRng, renameNumberedTowns } from './towns';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import type { Town } from './town';

describe('街の名前', () => {
  it('基本の名前が1万個以上あり、重複しない', () => {
    expect(TOWN_NAME_BASE.length).toBeGreaterThanOrEqual(10000);
    expect(new Set(TOWN_NAME_BASE).size).toBe(TOWN_NAME_BASE.length);
    for (const n of TOWN_NAME_BASE) expect(n).toMatch(/^[㐀-鿿]{2}$/); // 漢字2文字
  });

  it('使い切るまで重複せず、同じ種なら同じ名前になる', () => {
    const used = new Set<string>();
    const rng = makeRng(7);
    const names = Array.from({ length: 15000 }, () => pickTownName(rng, used));
    expect(new Set(names).size).toBe(15000); // 基本の名前(約1.1万)を超えても重複しない
    expect(names.some((n) => isNumberedTownName(n))).toBe(false);
    const again = new Set<string>();
    const rng2 = makeRng(7);
    expect(Array.from({ length: 50 }, () => pickTownName(rng2, again))).toEqual(names.slice(0, 50));
  });

  it('番号の名前(街621)だけを付け直し、すでに名前のある街は変えない', () => {
    const map = new GameMap(64, 5, new Uint8Array(64 * 64).fill(SEA_LEVEL + 20));
    const mk = (id: number, name: string): Town => ({ id, name, x: id, y: id, pop: 0, houses: 0, roads: [], nextGrowth: 1e12, pax: 0 }) as Town;
    map.towns.push(mk(1, '青原'), mk(2, '街621'), mk(3, '白川'), mk(4, '街7'));
    expect(renameNumberedTowns(map)).toBe(2);
    expect(map.towns.map((t) => t.name).slice(0, 1)).toEqual(['青原']);
    expect(map.towns[2].name).toBe('白川');
    expect(map.towns.every((t) => !isNumberedTownName(t.name))).toBe(true);
    expect(new Set(map.towns.map((t) => t.name)).size).toBe(4);
    // 何度やっても、2回目以降は変わらない
    const before = map.towns.map((t) => t.name);
    expect(renameNumberedTowns(map)).toBe(0);
    expect(map.towns.map((t) => t.name)).toEqual(before);
  });
});
