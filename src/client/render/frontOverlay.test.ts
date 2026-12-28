import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Transit } from '../../shared/sim/network/transit';
import { CONN } from '../../shared/world/directions';
import type { Facility } from '../../shared/world/facilities';
import { GameMap } from '../../shared/world/gameMap';
import { cropSprite, FrontOverlay } from './frontOverlay';

// Every building is a 64 x 100 px picture standing on its tile (the picture files are not loaded in tests)
const pic = { img: { src: 'a.png' }, sx: 0, sy: 0, w: 64, h: 100, sc: 1 };
vi.mock('./buildingSprites', () => ({
  buildingSpriteRect: () => ({ ...pic, cx: 32, cy: 84, foot: 16, level: 1 }),
  facilitySpriteFrame: () => ({ ...pic, dx: -32, dy: -68 }),
}));

const view = { left: -2000, right: 2000, top: -2000, bottom: 2000, zoom: 1 };
let map: GameMap;
let transit: Transit;
let overlay: FrontOverlay;

function crops(v = view) {
  for (const _ of overlay.computeStaticSteps(v)) void _;
  return overlay['stopCrops'];
}

describe('バス停と手前の建物の重なり', () => {
  beforeEach(() => {
    map = new GameMap(32, 1, new Uint8Array(32 * 32).fill(128));
    transit = new Transit(map);
    overlay = new FrontOverlay(map, transit);
  });
  const stop = (x: number, y: number) => {
    map.road.set(map.idx(x, y), CONN(1) | CONN(3));
    return transit.addStop(x, y)!;
  };

  it('手前の建物だけを、バス停に重なる部分だけ描き直す', () => {
    stop(8, 8);
    const front = [map.idx(9, 8), map.idx(8, 9), map.idx(9, 9)];
    for (const k of [...front, map.idx(7, 8), map.idx(8, 7), map.idx(7, 9), map.idx(9, 7)]) map.building.set(k, 1);
    const got = crops();
    expect(got.map((c) => c.tile).sort()).toEqual([...front].sort());
    for (const c of got) {
      expect(c.x).toBeGreaterThanOrEqual(-32);
      expect(c.x + c.w).toBeLessThanOrEqual(32);
      expect(c.h).toBeLessThan(100);
    }
    expect(overlay['staticFront']).toEqual([]); // no whole building goes on the upper layer
  });

  it('遠くて届かない建物と、建設中の建物は描き直さない', () => {
    stop(8, 8);
    map.building.set(map.idx(14, 14), 1);
    map.building.set(map.idx(9, 9), 1);
    map.construction.set(map.idx(9, 9), 1);
    expect(crops()).toEqual([]);
  });

  it('手前の施設も描き直し、バス停を撤去すると消える', () => {
    const s = stop(8, 8);
    const f: Facility = { id: 1, name: 'School', type: 'school', x0: 9, y0: 8, w: 1, h: 1, size: 'S', design: 0 };
    map.facilities.push(f, { ...f, id: 2, x0: 7 });
    expect(crops()).toHaveLength(1);
    transit.removeStop(s.id);
    expect(crops()).toEqual([]);
  });

  it('マップの端でも動き、画面の外のバス停は調べない', () => {
    stop(31, 0);
    map.building.set(map.idx(31, 1), 1);
    expect(crops()).toHaveLength(1);
    expect(crops({ left: 5000, right: 6000, top: 5000, bottom: 6000, zoom: 1 })).toEqual([]);
  });
});

describe('cropSprite', () => {
  const sp = { sx: 100, sy: 200, w: 40, h: 40, sc: 0.5, x: 10, y: 10 };
  it('縮小した絵でも、元の絵の位置と画面の位置が合う', () => {
    expect(cropSprite(sp, { x0: 15, y0: 0, x1: 100, y1: 20 })).toEqual({ sx: 110, sy: 200, w: 30, h: 20, x: 15, y: 10 });
  });
  it('重ならなければ null', () => {
    expect(cropSprite(sp, { x0: 30, y0: 10, x1: 50, y1: 30 })).toBeNull();
  });
});
