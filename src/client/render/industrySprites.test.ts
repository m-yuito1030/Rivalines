import { afterEach, describe, expect, it, vi } from 'vitest';
import table from '../../shared/data/industryDesigns.json';
import { IND_SIZE, type IndustryKind } from '../../shared/sim/industry/config';
import { GameMap } from '../../shared/world/gameMap';
import { type IndustryFrame, IndustrySites, drawIndustry, industryDesign, industryDesignCount, industryFrames, industryParts, loadIndustrySprites } from './industrySprites';

const T = table as unknown as { sc: number; w: number; h: number; work: Record<string, IndustryFrame> } & Record<IndustryKind, (IndustryFrame | null)[][]>;
const COUNTS: Record<IndustryKind, number> = { mine: 20, mill: 20, factory: 10, farm: 10, port: 10, foodplant: 10, forest: 10, sawmill: 10 };
const inside = (f: IndustryFrame) => {
  expect(f[0]).toBeGreaterThanOrEqual(0);
  expect(f[1]).toBeGreaterThanOrEqual(0);
  expect(f[2]).toBeGreaterThan(0);
  expect(f[3]).toBeGreaterThan(0);
  expect(f[0] + f[2]).toBeLessThanOrEqual(T.w);
  expect(f[1] + f[3]).toBeLessThanOrEqual(T.h);
};

describe('industryDesigns.json: 産業の絵の表', () => {
  it('鉄鉱山20・製鋼所20・工場10・ほかの5種10ずつの100デザインに、元の絵と段階1〜3の設備の枠があり、どれもアトラスの中', () => {
    let total = 0;
    for (const kind of Object.keys(COUNTS) as IndustryKind[]) {
      expect(industryDesignCount(kind)).toBe(COUNTS[kind]);
      total += COUNTS[kind];
      for (const frames of T[kind]) {
        expect(frames).toHaveLength(4);
        for (const f of frames) inside(f!);
      }
    }
    expect(total).toBe(100);
  });

  it('出資の工事中の部品が、敷地の大きさ(2・3・4)ごとにある', () => {
    for (const n of new Set(Object.values(IND_SIZE))) inside(T.work[String(n)]);
  });
});

describe('industryDesign: どの絵を使うか', () => {
  it('産業の番号と世界の種だけで決まり、何度呼んでも同じ。範囲の中に収まり、いろいろな絵が出る', () => {
    const seen = new Set<number>();
    for (let id = 0; id < 400; id++) {
      const d = industryDesign('mine', id, 12345);
      expect(d).toBe(industryDesign('mine', id, 12345));
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThan(20);
      seen.add(d);
    }
    expect(seen.size).toBe(20);
    const differs = [...Array(50).keys()].some((id) => industryDesign('mill', id, 1) !== industryDesign('mill', id, 2));
    expect(differs).toBe(true);
  });
});

describe('industryFrames: 段階と工事中で重ねる絵', () => {
  const site = { id: 7, kind: 'farm' as const, x: 0, y: 0 };
  const own = T.farm[industryDesign('farm', 7, 9)];
  it('段階0は元の絵だけ。段階が上がるごとに、その段階までの設備を順に重ねる(段階はないとき0、3より上は3)', () => {
    expect(industryFrames(site, 9)).toEqual([own[0]]);
    expect(industryFrames({ ...site, tier: 2 }, 9)).toEqual([own[0], own[1], own[2]]);
    expect(industryFrames({ ...site, tier: 5 }, 9)).toEqual(own);
  });
  it('出資の工事中は、敷地の大きさの囲いと資材を最後に重ねる', () => {
    expect(industryFrames({ ...site, tier: 1, buildLeft: 12 }, 9)).toEqual([own[0], own[1], T.work['3']]);
    expect(industryFrames({ ...site, kind: 'mill', buildLeft: 1 }, 9).at(-1)).toEqual(T.work['4']);
  });
});

describe('読み込みと描き方', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('アトラスが読めていないときは描かない(ラベルの枠が代わりに出る)。読めたら、敷地の中心を手前のマスの頂点から (2 − n) × 16 下に合わせて描く', async () => {
    const ctx = { drawImage: vi.fn() };
    const site = { id: 3, kind: 'factory' as const, x: 10, y: 10, tier: 1 };
    expect(industryParts(site, 1)).toEqual([]);
    expect(drawIndustry(ctx as unknown as CanvasRenderingContext2D, 100, 200, site, 1)).toBe(false);
    expect(ctx.drawImage).not.toHaveBeenCalled();

    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      decode = () => Promise.resolve();
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    expect(await loadIndustrySprites()).toBeInstanceOf(FakeImage);
    expect(drawIndustry(ctx as unknown as CanvasRenderingContext2D, 100, 200, site, 1)).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledTimes(2);
    const [, sx, sy, w, h, dx, dy] = ctx.drawImage.mock.calls[0];
    const f = T.factory[industryDesign('factory', 3, 1)][0]!;
    expect([sx, sy, w, h]).toEqual(f.slice(0, 4));
    expect(dx).toBe(Math.round(100 - f[4] * T.sc));
    expect(dy).toBe(Math.round(200 - 16 - f[5] * T.sc));
  });
});

describe('IndustrySites: 画面が知っている産業の敷地', () => {
  const map = new GameMap(64, 1, new Uint8Array(64 * 64).fill(120));
  const make = () => {
    const dirty: string[] = [];
    const load = vi.fn(async () => ({}));
    const sites = new IndustrySites(map, (x, y) => dirty.push(`${x},${y}`), load);
    return { sites, dirty, load };
  };

  it('新しい敷地は、敷地のマスだけ描き直す。同じ中身の一覧がまた来ても描き直さない', () => {
    const { sites, dirty } = make();
    sites.sync([{ id: 1, kind: 'mine', x: 4, y: 5 }]);
    expect(dirty.sort()).toEqual(['4,5', '4,6', '5,5', '5,6']);
    dirty.length = 0;
    sites.sync([{ id: 1, kind: 'mine', x: 4, y: 5 }]);
    expect(dirty).toEqual([]);
    expect(sites.at(map.idx(5, 6))?.id).toBe(1);
    expect(sites.byFront.get(map.idx(5, 6))?.id).toBe(1);
    expect(sites.at(map.idx(6, 6))).toBeUndefined();
  });

  it('段階が上がったときと工事が始まったときだけ描き直す。一覧から外れた敷地は覚えたまま', () => {
    const { sites, dirty } = make();
    sites.sync([{ id: 1, kind: 'mine', x: 4, y: 5 }]);
    dirty.length = 0;
    sites.sync([{ id: 1, kind: 'mine', x: 4, y: 5, buildLeft: 30 }]);
    expect(dirty).toHaveLength(4);
    dirty.length = 0;
    sites.sync([{ id: 1, kind: 'mine', x: 4, y: 5, buildLeft: 29 }]);
    expect(dirty).toEqual([]);
    sites.sync([{ id: 1, kind: 'mine', x: 4, y: 5, tier: 1 }]);
    expect(dirty).toHaveLength(4);
    sites.sync([]);
    expect(sites.at(map.idx(4, 5))?.tier).toBe(1);
  });

  it('場所のない古い敷地(unreserved)は描かない。アトラスは最初の敷地が来たときに1回だけ読み、読めたら全部の敷地を描き直す', async () => {
    const { sites, dirty, load } = make();
    sites.sync([]);
    sites.sync([{ id: 2, kind: 'port', x: 20, y: 20, unreserved: true }]);
    expect(load).not.toHaveBeenCalled();
    expect(sites.at(map.idx(20, 20))).toBeUndefined();
    sites.sync([{ id: 1, kind: 'mine', x: 4, y: 5 }]);
    sites.sync([{ id: 1, kind: 'mine', x: 4, y: 5, tier: 2 }]);
    expect(load).toHaveBeenCalledTimes(1);
    dirty.length = 0;
    await Promise.resolve();
    await Promise.resolve();
    expect(dirty).toHaveLength(4);
  });
});
