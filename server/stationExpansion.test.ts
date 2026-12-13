import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { stationParts, stationTrackCount } from '../src/shared/world/stations';
import { PRICES } from './economyApi';
import { execute } from './commands/index';

function world() {
  const map = new GameMap(128, 1, new Uint8Array(128 * 128).fill(SEA_LEVEL + 20));
  const sim = new Simulation(map, undefined, { multi: true });
  for (let i = 0; i < map.size * map.size; i++) {
    map.building.set(i, 0);
    map.road.set(i, 0);
    map.owner.set(i, 0);
  }
  map.towns.length = 0;
  map.facilities.length = 0;
  sim.setOnline([1, 2]);
  sim.playerCompany(1).cash = 100_000_000;
  sim.playerCompany(2).cash = 100_000_000;
  return sim;
}
const opts = (tracks: number, len = 4) => ({ axis: 1 as const, len, tracks, design: 100 });
const place = (sim: Simulation, who: number, x: number, y: number, tracks: number, extra: { join?: number; z?: number } = {}, under = false) =>
  execute(sim, who, { t: 'place', tool: under ? 'substation' : 'station', x, y, opts: opts(tracks), ...extra, ...(under ? { z: extra.z ?? 1 } : {}) });

describe('station platforms and extensions', () => {
  it('a station can have up to 20 platform tracks', () => {
    const sim = world();
    expect(place(sim, 1, 40, 40, 20).ok).toBe(true);
    expect(place(sim, 1, 60, 80, 21).ok).toBe(false);
  });

  it('platforms placed touching a station become part of it (even when offset), at no base fee', () => {
    const sim = world();
    const a = place(sim, 1, 60, 60, 3);
    const cash = sim.playerCompany(1).cash;
    const b = place(sim, 1, 62, 63, 2); // touches the bottom edge, shifted to the right
    expect(b.ok).toBe(true);
    expect(b.id).toBe(a.id);
    expect(sim.transit.stops.size).toBe(1);
    const s = sim.transit.stops.get(a.id!)!;
    expect(stationParts(s)).toHaveLength(2);
    expect(stationTrackCount(s)).toBe(5);
    expect(cash - sim.playerCompany(1).cash).toBe(PRICES.stationTile * 4 * 2);
    expect(sim.transit.stopAtTile(63, 64, 'rail')?.id).toBe(a.id);
    // one dock per track, in both groups
    expect(sim.transit.docks(s)).toHaveLength(5);
  });

  it('a station that touches is joined even if the player chose a new station', () => {
    const sim = world();
    const a = place(sim, 1, 60, 60, 1);
    expect(place(sim, 1, 60, 61, 1, { join: 999 }).id).toBe(a.id);
    expect(sim.transit.stops.size).toBe(1);
  });

  it('within 4 tiles the player chooses: a new station, or part of the near one', () => {
    const sim = world();
    const a = place(sim, 1, 60, 60, 1); // y 60
    const fresh = place(sim, 1, 60, 65, 1); // 4 empty tiles between (61..64)
    expect(fresh.ok).toBe(true);
    expect(fresh.id).not.toBe(a.id);
    expect(sim.transit.stops.size).toBe(2);
    const near = place(sim, 1, 68, 60, 1, { join: a.id }); // 4 empty tiles east of the end of A (x 60..63)
    expect(near.id).toBe(a.id);
    expect(stationParts(sim.transit.stops.get(a.id!)!)).toHaveLength(2);
  });

  it('farther than 4 tiles, or a choice that is not a near station, makes a new station', () => {
    const sim = world();
    const a = place(sim, 1, 60, 60, 1);
    const far = place(sim, 1, 60, 66, 1, { join: a.id }); // 5 empty tiles
    expect(far.id).not.toBe(a.id);
    expect(stationParts(sim.transit.stops.get(a.id!)!)).toHaveLength(1);
  });

  it("another company's station is never joined", () => {
    const sim = world();
    const a = place(sim, 1, 60, 60, 1);
    const b = place(sim, 2, 60, 61, 1, { join: a.id });
    expect(b.id).not.toBe(a.id);
    expect(sim.transit.stops.size).toBe(2);
  });

  it('the catchment is counted again when a station grows', () => {
    const sim = world();
    const a = place(sim, 1, 60, 60, 3);
    sim.map.building.set(sim.map.idx(62, 69), 1);
    const s = sim.transit.stops.get(a.id!)!;
    sim.transit.flow.refreshCatchment(s);
    expect(s.pop).toBe(0);
    place(sim, 1, 60, 63, 2); // its middle is 3 tiles further south, so (62,69) is now inside
    expect(s.pop).toBeGreaterThan(0);
  });

  it('works underground too', () => {
    const sim = world();
    const a = place(sim, 1, 60, 60, 2, {}, true);
    const b = place(sim, 1, 62, 62, 2, {}, true);
    expect(b.id).toBe(a.id);
    expect(sim.transit.stopAtTile(63, 63, 'rail', true)?.id).toBe(a.id);
    expect(stationTrackCount(sim.transit.stops.get(a.id!)!)).toBe(4);
  });

  it('demolishing one tile takes away only the platforms on it', () => {
    const sim = world();
    const a = place(sim, 1, 60, 60, 2);
    place(sim, 1, 60, 62, 1);
    const kinds = { road: false, rail: false, signal: false, stop: true, depot: false, waypoint: false, span: false, building: false, airport: false, subway: false };
    expect(execute(sim, 1, { t: 'bulldoze', a: { x: 60, y: 62 }, b: { x: 60, y: 62 }, kinds }).ok).toBe(true);
    const s = sim.transit.stops.get(a.id!)!;
    expect(stationParts(s)).toHaveLength(1);
    expect(sim.map.rail.get(sim.map.idx(61, 62))).toBe(0);
    expect(sim.map.rail.get(sim.map.idx(61, 61))).not.toBe(0);
    execute(sim, 1, { t: 'bulldoze', a: { x: 60, y: 60 }, b: { x: 60, y: 60 }, kinds });
    expect(sim.transit.stops.size).toBe(0);
  });

  it('is kept in the save', () => {
    const sim = world();
    const a = place(sim, 1, 60, 60, 2);
    place(sim, 1, 62, 62, 1);
    sim.transit.restore(JSON.parse(JSON.stringify(sim.transit.save())));
    const s = sim.transit.stops.get(a.id!)!;
    expect(stationTrackCount(s)).toBe(3);
    expect(sim.transit.stopAtTile(63, 62, 'rail')?.id).toBe(a.id);
  });
});
