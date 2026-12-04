import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../shared/world/constants';
import { GameMap } from '../../shared/world/gameMap';
import { connect } from '../../shared/world/roads';
import { Transit } from '../../shared/sim/network/transit';
import { nearStop } from './nearStop';

describe('nearStop', () => {
  const size = 64;
  const m = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
  for (let x = 5; x < 40; x++) connect(m, x, 20, 1, false);
  const t = new Transit(m);
  t.actor = 7;
  const stop = t.addStop(10, 20, 'road')!;

  it('picks the own stop next to the clicked tile', () => {
    expect(nearStop(t, 11, 20, 7)?.id).toBe(stop.id);
    expect(nearStop(t, 9, 19, 7)?.id).toBe(stop.id);
  });
  it('leaves the stop tile itself, far tiles and other companies alone', () => {
    expect(nearStop(t, 10, 20, 7)).toBeUndefined();
    expect(nearStop(t, 12, 20, 7)).toBeUndefined();
    expect(nearStop(t, 11, 20, 8)).toBeUndefined();
  });
});
