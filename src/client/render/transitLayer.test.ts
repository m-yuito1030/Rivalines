import { Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { Transit } from '../../shared/sim/network/transit';
import { SEA_LEVEL } from '../../shared/world/constants';
import { GameMap } from '../../shared/world/gameMap';
import { TransitLayer } from './transitLayer';

describe('駅・車両の描画', () => {
  it('描く先の層は、すべて画面に載っている(載せ忘れると、その層の絵が何も出ない)', () => {
    const m = new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 1));
    const layer = new TransitLayer(m, new Transit(m));
    const missing = Object.entries(layer).filter(([, v]) => v instanceof Graphics && v.parent !== layer.g);
    expect(missing.map(([k]) => k)).toEqual([]);
  });
});
