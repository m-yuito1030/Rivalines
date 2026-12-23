import { describe, expect, it } from 'vitest';
import { GameMap } from '../../world/gameMap';
import { SEA_LEVEL } from '../../world/constants';
import { DX8, DY8 } from '../../world/directions';
import { connectRail } from '../../world/rails';
import { findPath } from './pathfinding';
import { squareTurn } from '../../world/directions';

const flat = () => new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 10));
const dirOf = (dx: number, dy: number): number => [...Array(8).keys()].find((d) => DX8[d] === dx && DY8[d] === dy)!;
/** Lay track tile by tile along a list of points (each step is one tile in some direction) */
function lay(m: GameMap, pts: [number, number][]): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x, y] = pts[i];
    const [nx, ny] = pts[i + 1];
    if (nx === x && ny === y) continue; // a repeated point where two lines meet
    expect(connectRail(m, x, y, dirOf(nx - x, ny - y))).toBe(true);
  }
}
const line = (x0: number, y0: number, x1: number, y1: number): [number, number][] => {
  const out: [number, number][] = [];
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) out.push([x0 + Math.sign(x1 - x0) * i, y0 + Math.sign(y1 - y0) * i]);
  return out;
};

describe('線路の直角の曲がり', () => {
  it('縦と横の直角は線路を置けるが、経路には使えない', () => {
    const m = flat();
    lay(m, [...line(10, 20, 20, 20), ...line(20, 21, 20, 30)]);
    expect(findPath(m, m.idx(10, 20), m.idx(20, 20), true)).not.toBeNull(); // straight is fine
    expect(findPath(m, m.idx(10, 20), m.idx(20, 30), true)).toBeNull(); // the square corner is not
  });
  it('縦や横と斜めの曲がりは使える', () => {
    const m = flat();
    lay(m, [...line(10, 20, 18, 20), ...line(18, 20, 19, 21), ...line(19, 21, 19, 30)]);
    const p = findPath(m, m.idx(10, 20), m.idx(19, 30), true);
    expect(p).not.toBeNull();
  });
  it('squareTurn: 縦横どうしだけ true', () => {
    expect(squareTurn(1, 2)).toBe(true);
    expect(squareTurn(0, 0)).toBe(false);
    expect(squareTurn(0, 2)).toBe(false);
    expect(squareTurn(1, 4)).toBe(false);
    expect(squareTurn(5, 2)).toBe(false);
    expect(squareTurn(-1, 3)).toBe(false);
  });
});
