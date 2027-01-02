import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameMap } from '../../shared/world/gameMap';
import { CELLS, ChunkRenderer, type View } from './chunkRenderer';
import { chunkBudget, FRAME_BUDGET } from './frameBudget';
import { drawTerrainTile } from './terrainDraw';
import { buildViaduct } from '../../shared/world/spans';
import { drawIndustry, IndustrySites } from './industrySprites';

const clock = vi.hoisted(() => ({ now: 1000, cellMs: 1 }));
vi.mock('./terrainDraw', async (original) => ({
  ...(await original<typeof import('./terrainDraw')>()),
  drawTerrainTile: vi.fn(() => void (clock.now += clock.cellMs)),
}));
vi.mock('./industrySprites', async (original) => ({ ...(await original<typeof import('./industrySprites')>()), drawIndustry: vi.fn(() => true) }));
vi.mock('./drawTile', async (original) => ({ ...(await original<typeof import('./drawTile')>()), drawBridgeTile: vi.fn(), drawRail: vi.fn(), drawAirTile: vi.fn() }));

const drawn = vi.mocked(drawTerrainTile);
const cells = CELLS * CELLS;
const canvases: { width: number; height: number }[] = [];

beforeEach(() => {
  clock.now = 1000;
  canvases.length = 0;
  drawn.mockClear();
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
  const ctx = { scale: () => {} };
  vi.stubGlobal('document', {
    createElement: () => {
      const c = { width: 0, height: 0, getContext: () => ctx, addEventListener: () => {} };
      canvases.push(c);
      return c;
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const map = new GameMap(256, 1, new Uint8Array(256 * 256).fill(120));
/** A small view around a tile, so only a few chunks are in it */
const viewAt = (tx: number, ty: number): View => {
  const x = (tx - ty) * 32;
  const y = (tx + ty) * 16;
  return { zoom: 1, left: x - 50, right: x + 50, top: y - 50, bottom: y + 50 };
};
const settle = (r: ChunkRenderer, v: View): number => {
  for (let n = 1; n < 5000; n++) {
    r.update(v);
    clock.now += 8;
    if (r.pendingCount === 0) return n;
  }
  throw new Error('never finished');
};

describe('chunkBudget: 1コマで地面を描いてよい時間', () => {
  it('ふつうは 8ms、空白が半分を超えると 24ms', () => {
    expect(chunkBudget(16, 0.1)).toBe(8);
    expect(chunkBudget(16, 0.6)).toBe(24);
  });
  it('コマが遅い端末では間隔の半分、空白が多いときは6割。どちらも上限がある', () => {
    expect(chunkBudget(60, 0.1)).toBe(30);
    expect(chunkBudget(60, 0.3)).toBe(36);
    expect(chunkBudget(1000, 0.1)).toBe(50);
    expect(chunkBudget(1000, 1)).toBe(80);
  });
});

describe('ChunkRenderer: 地面を何コマかに分けて描く', () => {
  it('1枚が予算より重くても、1コマの時間は上限で止まり、続きから描いて全部のマスを1回ずつ描く', () => {
    const r = new ChunkRenderer(map);
    const v = viewAt(128, 128);
    let worst = 0;
    for (let n = 0; n === 0 || r.pendingCount > 0; n++) {
      const t = clock.now;
      r.update(v);
      worst = Math.max(worst, clock.now - t);
      expect(n).toBeLessThan(5000);
    }
    expect(worst).toBeLessThanOrEqual(FRAME_BUDGET.chunkBuildBlankMs);
    expect(r.container.children.length).toBe(r.chunksVisible);
    expect(drawn).toHaveBeenCalledTimes(r.chunksVisible * cells);
    const seen = new Set(drawn.mock.calls.map((c) => `${c[2]},${c[3]}`));
    expect(seen.size).toBe(r.chunksVisible * cells);
  });

  it('高架の下と、線路のマスは、草の模様を描いて木は描かない。建物のマスは模様も描かない', () => {
    const m = new GameMap(256, 1, new Uint8Array(256 * 256).fill(120));
    expect(buildViaduct(m, 124, 128, 132, 128).ok).toBe(true);
    m.rail.set(m.idx(128, 131), 10);
    m.air.set(m.idx(126, 126), 1);
    settle(new ChunkRenderer(m), viewAt(128, 128));
    const cover = (x: number, y: number) => drawn.mock.calls.find((c) => c[2] === x && c[3] === y)?.[10];
    expect([cover(128, 128), cover(128, 131), cover(126, 126), cover(128, 130)]).toEqual(['partly', 'partly', 'full', 'none']);
  });

  it('次に映す場所を先に描いておくと、そこへ移ったときに空白がない。今の場所を描くほうが先', () => {
    const r = new ChunkRenderer(map);
    const here = viewAt(64, 64);
    const there = viewAt(200, 200);
    r.update(here, there);
    for (let n = 0; r.pendingCount > 0 || r.aheadCount > 0; n++) {
      if (r.pendingCount > 0) expect(r.aheadCount).toBeGreaterThan(0);
      r.update(here, there);
      expect(n).toBeLessThan(5000);
    }
    drawn.mockClear();
    r.update(there);
    expect(r.pendingCount).toBe(0);
    expect(drawn).not.toHaveBeenCalled();
  });

  it('建物の透過を切り替えると、近くの絵だけを描き直す。元に戻すと、前の絵をそのまま使う。遠くの表示は描き直さない', () => {
    const r = new ChunkRenderer(map);
    const v = viewAt(128, 128);
    settle(r, v);
    const n = r.chunksVisible;
    drawn.mockClear();
    r.seeThrough = true;
    settle(r, v);
    expect(drawn).toHaveBeenCalledTimes(n * cells);
    expect(r.container.children.length).toBe(n); // the solid pictures are taken away once the faded ones are ready
    drawn.mockClear();
    r.seeThrough = false;
    settle(r, v);
    expect(drawn).not.toHaveBeenCalled();
    const far = { ...v, zoom: 0.1 };
    settle(r, far);
    drawn.mockClear();
    r.seeThrough = true;
    settle(r, far);
    expect(drawn).not.toHaveBeenCalled();
    // A change marks both looks, also the one that is not shown now
    r.markDirty(128, 128);
    clock.now += 1000;
    settle(r, v);
    for (let k = 0; k < 400; k++) {
      r.update(v);
      clock.now += 8;
    }
    expect(drawn).toHaveBeenCalledTimes(cells);
  });

  it('変わった区画は、描き終わるまで古い絵のまま。途中でまた変わったら、もう一度描く', () => {
    const r = new ChunkRenderer(map);
    const v = viewAt(128, 128);
    settle(r, v);
    clock.now += 1000;
    const pictures = () => r.container.children.map((s) => (s as unknown as { texture: unknown }).texture);
    const before = pictures();
    drawn.mockClear();
    r.markDirty(128, 128);
    r.update(v);
    expect(drawn.mock.calls.length).toBeGreaterThan(0);
    expect(drawn.mock.calls.length).toBeLessThanOrEqual(FRAME_BUDGET.chunkBuildMs);
    expect(pictures()).toEqual(before);
    r.markDirty(129, 128); // the same chunk, while it is being drawn
    for (let n = 0; n < 400; n++) {
      r.update(v);
      clock.now += 8;
    }
    expect(drawn).toHaveBeenCalledTimes(2 * cells);
    expect(pictures().filter((p, i) => p !== before[i]).length).toBe(1);
  });

  it('描きかけの区画が画面から外れたら、canvas をすぐ空にして捨てる', () => {
    const r = new ChunkRenderer(map);
    r.update(viewAt(40, 40));
    expect(canvases.length).toBe(1);
    expect(canvases[0].width).toBeGreaterThan(0);
    r.update(viewAt(200, 200));
    expect(canvases[0]).toMatchObject({ width: 0, height: 0 });
    settle(r, viewAt(200, 200));
    expect(r.container.children.length).toBe(r.chunksVisible);
  });
});

describe('ChunkRenderer の引数 maxCacheMB・resolution(束 M との約束)と測定', () => {
  it('resolution を渡すと、寄っても引いても、その倍率で描く。渡さなければ今と同じく寄ると 2 倍', () => {
    const v = { ...viewAt(128, 128), zoom: 2 };
    new ChunkRenderer(map).update(v);
    const auto = canvases[0].width;
    canvases.length = 0;
    new ChunkRenderer(map, { resolution: 1 }).update(v);
    const one = canvases[0].width;
    canvases.length = 0;
    new ChunkRenderer(map, { resolution: 0.75 }).update({ ...v, zoom: 0.3 });
    expect(Math.abs(auto - one * 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(canvases[0].width - one * 0.75)).toBeLessThanOrEqual(1);
  });

  it('resolution を固定しても、変わったマスの区画は描き直す', () => {
    const r = new ChunkRenderer(map, { resolution: 0.75 });
    const v = viewAt(128, 128);
    settle(r, v);
    clock.now += 1000;
    drawn.mockClear();
    r.markDirty(128, 128);
    for (let n = 0; n < 400; n++) {
      r.update(v);
      clock.now += 8;
    }
    expect(drawn).toHaveBeenCalledTimes(cells);
  });

  it('maxCacheMB を渡すと、その上限で古い区画を捨てる。渡さなければ今の上限(320MB)のまま残す', () => {
    const keep = new ChunkRenderer(map);
    const tight = new ChunkRenderer(map, { maxCacheMB: 1 });
    for (const r of [keep, tight]) {
      settle(r, viewAt(40, 40));
      settle(r, viewAt(200, 200));
    }
    // Only the chunks of the present view are left with the tight cap: the same as a renderer that has only ever seen this view
    const fresh = new ChunkRenderer(map);
    settle(fresh, viewAt(200, 200));
    expect(tight.cacheMB).toBeCloseTo(fresh.cacheMB, 6);
    expect(keep.cacheMB).toBeGreaterThan(fresh.cacheMB);
  });

  it('区画1枚を描いた合計の時間と、空白の画面が埋まるまでの時間を数える', () => {
    const r = new ChunkRenderer(map);
    clock.cellMs = 0.01;
    settle(r, viewAt(128, 128));
    clock.cellMs = 1;
    expect(r.drawStat.count).toBe(r.chunksVisible);
    expect(r.drawStat.mean).toBeCloseTo(cells * 0.01, 5);
    expect(r.fillStat.count).toBe(1);
    expect(r.fillStat.last).toBeGreaterThan(0);
    settle(r, viewAt(200, 200)); // a jump to a far place: blank again
    expect(r.fillStat.count).toBe(2);
  });
});

describe('3D の地面の試作(?ground3d)が読めていないとき', () => {
  it('線路は今の drawRail で描く', async () => {
    const { drawRail } = await import('./drawTile');
    vi.mocked(drawRail).mockClear();
    const m = new GameMap(256, 1, new Uint8Array(256 * 256).fill(120));
    m.rail.set(m.idx(128, 128), 10);
    settle(new ChunkRenderer(m), viewAt(128, 128));
    expect(drawRail).toHaveBeenCalledTimes(1);
  });
});

describe('ChunkRenderer: 産業の敷地', () => {
  it('敷地がかかるチャンクごとに1回だけ描く(チャンクの境をまたぐ敷地も欠けない)', () => {
    const m = new GameMap(256, 1, new Uint8Array(256 * 256).fill(120));
    const sites = new IndustrySites(
      m,
      () => {},
      async () => null,
    );
    const mill = { id: 1, kind: 'mill' as const, x: 30, y: 14 }; // tiles 30..33 x 14..17: four chunks
    sites.sync([mill]);
    const r = new ChunkRenderer(m);
    r.industries = sites;
    const draw = vi.mocked(drawIndustry);
    draw.mockClear();
    const v = viewAt(31, 16);
    settle(r, { ...v, left: v.left - 600, right: v.right + 600, top: v.top - 400, bottom: v.bottom + 400 });
    expect(draw).toHaveBeenCalledTimes(4);
    for (const c of draw.mock.calls) expect(c[3]).toMatchObject({ id: 1, kind: 'mill' });
  });
});
