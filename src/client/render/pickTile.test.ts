import { describe, expect, it } from 'vitest';
import { GameMap } from '../../shared/world/gameMap';
import { LEVEL_PX, SEA_LEVEL } from '../../shared/world/constants';
import { buildViaduct } from '../../shared/world/spans';
import { Camera } from './camera';
import { pickTile } from './pickTile';

/** The world position where the middle of a tile is drawn at a level */
const drawn = (x: number, y: number, lvl: number): [number, number] => [(x - y) * 32, (x + y + 1) * 16 - lvl * LEVEL_PX];

describe('クリックした場所のタイル', () => {
  const m = new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 1));

  it('高架は、見えている床の位置で選べる。ほかの場所は地面のタイルになる', () => {
    expect(Camera.worldToTile(...drawn(5, 5, 0))).toEqual({ x: 5.5, y: 5.5 });
    expect(buildViaduct(m, 20, 10, 20, 30).ok).toBe(true);
    for (const y of [10, 15, 30]) expect(pickTile(m, ...drawn(20, y, m.surfaceLevel(20, y)))).toEqual({ x: 20, y });
    expect(pickTile(m, ...drawn(40, 20, m.levelAt(40, 20)))).toEqual({ x: 40, y: 20 });
    expect(pickTile(m, ...drawn(20, 40, m.levelAt(20, 40)))).toEqual({ x: 20, y: 40 });
    expect(pickTile(m, -99999, 0)).toBeNull();
  });
});
