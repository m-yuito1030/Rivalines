import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { CONN } from '../../world/directions';
import { GameMap } from '../../world/gameMap';
import { connect } from '../../world/roads';
import { Transit } from './transit';
import { STOP_FORMS, canPlaceForm, isStopForm, roadShape, stopLayout } from './stopForm';

const N = CONN(0);
const E = CONN(1);
const S = CONN(2);
const W = CONN(3);

describe('stopForm', () => {
  it('classifies road shapes', () => {
    expect(roadShape(E | W)).toEqual({ shape: 'straight', axis: 'x' });
    expect(roadShape(N | S)).toEqual({ shape: 'straight', axis: 'y' });
    expect(roadShape(W)).toEqual({ shape: 'end', dir: 3 });
    for (const bits of [0, N | E, E | W | N, N | E | S | W]) expect(roadShape(bits).shape).toBe('other');
  });

  it('normal and through forms need a straight road, the end form a dead end', () => {
    for (const f of ['left', 'right', 'through'] as const) {
      expect(canPlaceForm(f, E | W)).toBe(true);
      expect(canPlaceForm(f, N | S)).toBe(true);
      expect(canPlaceForm(f, W)).toBe(false);
      expect(canPlaceForm(f, N | E)).toBe(false);
      expect(canPlaceForm(f, N | E | S)).toBe(false);
      expect(canPlaceForm(f, 0)).toBe(false);
    }
    expect(canPlaceForm('end', W)).toBe(true);
    expect(canPlaceForm('end', N)).toBe(true);
    expect(canPlaceForm('end', E | W)).toBe(false);
    expect(canPlaceForm('end', 0)).toBe(false);
  });

  it('ignores flag bits above the connections', () => {
    expect(canPlaceForm('left', E | W | 0x20)).toBe(true);
  });

  it('has a layout exactly where it can be placed', () => {
    for (const f of STOP_FORMS) for (const bits of [0, N, E, N | E, E | W, N | S, E | W | N]) expect(stopLayout(f, bits) !== null).toBe(canPlaceForm(f, bits));
  });

  it('left and right put the stop on opposite sides', () => {
    const l = stopLayout('left', E | W)!;
    const r = stopLayout('right', E | W)!;
    expect(l.queue.v).toBeLessThan(0.5);
    expect(r.queue.v).toBeGreaterThan(0.5);
  });

  it('validates form names', () => {
    expect(isStopForm('end')).toBe(true);
    expect(isStopForm('bad')).toBe(false);
    expect(isStopForm(3)).toBe(false);
  });

  it('is kept by save/restore, and a stop without a form stays without one', () => {
    const size = 64;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));
    for (let x = 5; x < 20; x++) connect(map, x, 10, 1, false);
    const a = new Transit(map);
    expect(a.addStop(10, 10, 'road', undefined, 'through')?.form).toBe('through');
    expect(a.addStop(12, 10)?.form).toBeUndefined();
    expect(a.addStop(5, 10, 'road', undefined, 'left')).toBeNull();
    expect(a.addStop(5, 10, 'road', undefined, 'end')?.form).toBe('end');
    const b = new Transit(map);
    b.restore(JSON.parse(JSON.stringify(a.save())));
    expect([...b.stops.values()].map((s) => s.form)).toEqual([...a.stops.values()].map((s) => s.form));
  });
});
