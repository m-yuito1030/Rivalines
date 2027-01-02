import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GROUND_KIT,
  TRACK_KIT,
  drawGroundTexture3d,
  drawRail3d,
  drawRamp3d,
  drawRoad3d,
  drawWall3d,
  ground3dMode,
  groundTexture,
  lampPart,
  railParts,
  roadParts,
  setGroundAtlases,
  wallParts,
  type Kit,
} from './groundSprites';

const layer = (p: string) => (p.startsWith('road.base') ? 0 : p.startsWith('road.pave') ? 1 : 2);
const armsOf = (road: number) => [0, 1, 2, 3].filter((d) => road & (1 << d));

describe('groundKit.json・trackKit.json: 部品の表', () => {
  const expected: [Kit, string[]][] = [
    [
      GROUND_KIT,
      [
        'road.base.c',
        'road.pave.c',
        ...[0, 1, 2, 3].flatMap((d) => ['base', 'pave', 'line', 'arrow', 'cross'].map((p) => `road.${p}.${d}`)),
        'road.lamp.0',
        'road.lamp.1',
        ...[0, 1, 2, 3].map((d) => `ramp.road.${d}`),
        ...['grass', 'soil', 'rock', 'sand', 'snow'].flatMap((k) => [0, 1, 2, 3].map((v) => `tex.${k}.${v}`)),
        ...['E', 'S'].flatMap((s) => ['soil', 'rock'].flatMap((k) => [1, 2, 3, 4].map((n) => `wall.${s}.${k}.${n}`))),
      ],
    ],
    [TRACK_KIT, ['rail.bed.c', ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((d) => [`rail.bed.${d}`, `rail.track.${d}`]), ...[0, 1, 2, 3].map((d) => `ramp.rail.${d}`)]],
  ];
  it.each(expected)('すべての部品に枠があり、アトラスの外に出ない', (kit, names) => {
    expect(Object.keys(kit.frames).sort()).toEqual([...names].sort());
    for (const [x, y, w, h] of Object.values(kit.frames)) {
      expect(w).toBeGreaterThan(0);
      expect(h).toBeGreaterThan(0);
      expect(x + w).toBeLessThanOrEqual(kit.w);
      expect(y + h).toBeLessThanOrEqual(kit.h);
    }
  });
});

describe('道路と線路の部品の選び方', () => {
  it('道路の全256通りで、下地 → 舗装 → 印の順。各層は中心のあとに腕', () => {
    for (let road = 1; road < 256; road++) {
      const parts = roadParts(road);
      const layers = parts.map(layer);
      expect(layers).toEqual([...layers].sort((a, b) => a - b));
      const arms = armsOf(road);
      expect(parts.filter((p) => layer(p) === 0)).toEqual(['road.base.c', ...arms.map((d) => `road.base.${d}`)]);
      expect(parts.filter((p) => layer(p) === 1)).toEqual(['road.pave.c', ...arms.map((d) => `road.pave.${d}`)]);
    }
  });

  it('中央線・一方通行の矢印・横断歩道の条件は、今の drawRoad と同じ', () => {
    for (let road = 1; road < 256; road++) {
      const arms = armsOf(road);
      const parts = roadParts(road);
      for (const d of arms) {
        const twoWay = (road & (16 << d)) !== 0;
        expect(parts.includes(`road.line.${d}`)).toBe(twoWay && arms.length <= 2);
        expect(parts.includes(`road.arrow.${d}`)).toBe(!twoWay);
        expect(parts.includes(`road.cross.${d}`)).toBe(arms.length >= 3);
      }
    }
  });

  it('街灯は、まっすぐな道のときだけ、今の roadLamp と同じマスに立つ', () => {
    expect(lampPart(0b0101, 0.1)).toBe('road.lamp.0');
    expect(lampPart(0b1010, 0.1)).toBe('road.lamp.1');
    expect(lampPart(0b0101, 0.5)).toBeNull();
    expect(lampPart(0b0011, 0.1)).toBeNull();
    expect(lampPart(0b0111, 0.1)).toBeNull();
  });

  it('線路の全256通りで、バラスト → 枕木とレールの順。斜めだけのときは中心の四角を描かない', () => {
    for (let conn = 0; conn < 256; conn++) {
      const parts = railParts(conn);
      const arms = [0, 1, 2, 3, 4, 5, 6, 7].filter((d) => conn & (1 << d));
      const square = arms.length === 0 || arms.some((d) => d < 4);
      expect(parts).toEqual([...(square ? ['rail.bed.c'] : []), ...arms.map((d) => `rail.bed.${d}`), ...arms.map((d) => `rail.track.${d}`)]);
    }
  });

  it('地面の質感は高さで種類が決まり、2×2マスで1周する', () => {
    expect(groundTexture(1, true, 0, 0)).toBe('tex.sand.0');
    expect(groundTexture(3, false, 1, 0)).toBe('tex.grass.1');
    expect(groundTexture(6, false, 0, 1)).toBe('tex.soil.2');
    expect(groundTexture(8, false, 3, 5)).toBe('tex.rock.3');
    expect(groundTexture(10, false, 2, 2)).toBe('tex.snow.0');
  });

  it('崖は4段までは1枚、それより高いと4段の絵を繰り返す', () => {
    expect(wallParts('E', 2, 3)).toEqual([{ part: 'wall.E.soil.2', drop: 0 }]);
    expect(wallParts('S', 6, 8)).toEqual([
      { part: 'wall.S.rock.4', drop: 0 },
      { part: 'wall.S.rock.2', drop: 4 },
    ]);
  });

  it('?ground3d=1 と 2 だけが有効。ほかは今の描き方', () => {
    expect(ground3dMode('')).toBe(0);
    expect(ground3dMode('?ground3d=1')).toBe(1);
    expect(ground3dMode('?ground3d=2')).toBe(2);
    expect(ground3dMode('?ground3d=3')).toBe(0);
  });
});

describe('読み込みに失敗したときと、読めたとき', () => {
  afterEach(() => {
    setGroundAtlases(null, null, 0);
    vi.unstubAllGlobals();
  });
  const ctx = () => ({ drawImage: vi.fn(), globalCompositeOperation: 'source-over' }) as unknown as CanvasRenderingContext2D & { drawImage: ReturnType<typeof vi.fn> };

  it('アトラスが null なら、どれも false を返して何も描かない(呼ぶ側が今の描き方にする)', () => {
    setGroundAtlases(null, null, 1);
    const c = ctx();
    expect(drawRoad3d(c, 0, 0, 0b0101, 0, 0, 0)).toBe(false);
    expect(drawRail3d(c, 0, 0, 0b0101)).toBe(false);
    expect(drawRamp3d(c, 0, 0, 1, 'road')).toBe(false);
    expect(drawGroundTexture3d(c, 0, 0, 3, false, 0, 0)).toBe(false);
    expect(drawWall3d(c, 0, 0, 'E', 2, 3)).toBe(false);
    expect(c.drawImage).not.toHaveBeenCalled();
  });

  it('読めたときは部品で描く。道路は部品を1枚に合成して使い回し、地面と崖は乗算で重ねる', () => {
    const g = { drawImage: vi.fn() };
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => g }) });
    setGroundAtlases({} as HTMLCanvasElement, {} as HTMLCanvasElement, 1);
    const c = ctx();
    expect(drawRoad3d(c, 0, 0, 0b0101 | (0b0101 << 4), 0.5, 0, 0)).toBe(true);
    const composedCalls = g.drawImage.mock.calls.length;
    expect(composedCalls).toBe(roadParts(0b0101 | (0b0101 << 4)).length);
    expect(drawRoad3d(c, 10, 0, 0b0101 | (0b0101 << 4), 0.5, 1, 0)).toBe(true);
    expect(g.drawImage.mock.calls.length).toBe(composedCalls); // the second tile reuses the picture
    expect(c.drawImage).toHaveBeenCalledTimes(2);
    expect(drawRail3d(c, 0, 0, 0b0101)).toBe(true);
    const ops: string[] = [];
    c.drawImage.mockImplementation(() => void ops.push(c.globalCompositeOperation));
    expect(drawGroundTexture3d(c, 0, 0, 3, false, 0, 0)).toBe(true);
    expect(drawWall3d(c, 0, 0, 'S', 5, 7)).toBe(true);
    expect(ops).toEqual(['multiply', 'multiply', 'multiply']);
    expect(c.globalCompositeOperation).toBe('source-over');
  });
});
