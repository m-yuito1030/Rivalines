import { describe, expect, it } from 'vitest';
import { fleetOf } from './fleet';
import type { Route, Transit } from '../../shared/sim/network/transit';

describe('fleetOf', () => {
  const t = { vehicles: [{ routeId: 1 }, { routeId: 2 }] } as unknown as Transit;
  const route = (o: object) => ({ id: 1, ...o }) as Route;

  it('counts vehicles out of view and in the depot', () => {
    expect(fleetOf(t, route({ outN: 3, restN: 2 }))).toBe(5);
    expect(fleetOf(t, route({ outN: 0, restN: 3 }))).toBe(3);
  });

  it('counts the ones in view until the server has sent its count', () => {
    expect(fleetOf(t, route({}))).toBe(1);
  });
});
