import { describe, expect, it } from 'vitest';
import type { Stop, Transit } from '../../shared/sim/network/transit';
import { airportChoices } from './airportChoices';

const stop = (id: number, name: string, x: number, y: number, more: Partial<Stop> = {}) => ({ id, name, x, y, kind: 'air', owner: 1, ...more }) as Stop;
const world = (...stops: Stop[]) =>
  ({ stops: new Map(stops.map((s) => [s.id, s])), mayUse: (s: Stop, who: number) => !s.owner || s.owner === who || !!s.allow?.includes(who) }) as unknown as Transit;

describe('airportChoices', () => {
  const t = world(
    stop(1, '空港10', 0, 0),
    stop(2, '空港2', 300, 400),
    stop(3, '空港3', 30, 40),
    stop(4, '他社', 5, 5, { owner: 2 }),
    stop(5, '他社(許可あり)', 60, 80, { owner: 2, allow: [1] }),
    stop(6, '駅', 1, 1, { kind: 'rail' }),
  );
  const towns = [
    { name: '北町', x: 0, y: 10 },
    { name: '南町', x: 310, y: 400 },
  ];
  it('lists the airports the company may use, in order of name', () => {
    const ids = airportChoices(t, towns, 1).map((c) => c.stop.id);
    expect(ids).toHaveLength(4);
    expect(ids).not.toContain(4);
    expect(ids.indexOf(2)).toBeLessThan(ids.indexOf(1)); // 2 before 10
  });
  it('puts the nearest first once an airport has been chosen', () => {
    expect(airportChoices(t, towns, 1, 1).map((c) => [c.stop.id, c.dist])).toEqual([
      [1, 0],
      [3, 50],
      [5, 100],
      [2, 500],
    ]);
  });
  it('says which town is near, unless the name already does', () => {
    const u = world(stop(1, '郊外空港1', 300, 380), stop(2, '北町空港2', 0, 0));
    expect(airportChoices(u, towns, 1).map((c) => [c.stop.id, c.near])).toEqual(
      expect.arrayContaining([
        [1, '南町'],
        [2, ''],
      ]),
    );
    expect(airportChoices(u, [], 1).every((c) => c.near === '')).toBe(true);
  });
});
