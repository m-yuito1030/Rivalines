import { Container, Sprite, Texture, TextureSource } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Transit } from '../../shared/sim/network/transit';
import type { Stop } from '../../shared/sim/network/types';
import { SEA_LEVEL } from '../../shared/world/constants';
import { GameMap } from '../../shared/world/gameMap';
import { tintOf } from './dayTint';
import { TransitLayer } from './transitLayer';
import { mulColor, setTransitAtlasForTest, shedFrameName, transitFrame, transitTable } from './transitSprites';

const T = transitTable();
const NIGHT = tintOf(0);
const VIEW = { left: -1e5, right: 1e5, top: -1e5, bottom: 1e5, zoom: 1 };

function loaded(): void {
  setTransitAtlasForTest(new Texture({ source: new TextureSource({ width: T.w, height: T.h }) }));
}

function setup() {
  const m = new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 1));
  const t = new Transit(m);
  const layer = new TransitLayer(m, t);
  return { m, t, layer, L: layer as unknown as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** The frame names of the visible sprites of a container (by their texture) */
function names(c: Container): string[] {
  const byTex = new Map(Object.keys(T.f).map((n) => [transitFrame(n)?.tex, n]));
  return c.children.filter((s) => s.visible).map((s) => byTex.get((s as Sprite).texture) ?? '?');
}

afterEach(() => setTransitAtlasForTest(null));

describe('交通の小物の絵(transit.webp)', () => {
  it('表には、描き分けるすべての形の枠があり、どの枠もアトラスの中にある', () => {
    const want = [
      ...['left', 'right', 'through'].flatMap((f) => ['x', 'y'].map((a) => `stop.${f}.${a}`)),
      ...[0, 1, 2, 3].map((d) => `stop.end.${d}`),
      'stop.small.x',
      'stop.small.y',
      'stop.sign',
      ...[0, 1, 2, 3].map((d) => `ent.${d}`),
      ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((f) => [`sig.${f}`, `sig.${f}.r`, `sig.${f}.g`]),
      ...[0, 1].flatMap((o) => [0, 1].flatMap((s) => [0, 1, 2, 3, 4, 'lit'].map((a) => `xing.${o}.${s}.${a}`))),
      ...Array.from({ length: 12 }, (_, k) => [`ppl.${k}.0`, `ppl.${k}.1`]).flat(),
      ...['r', 'b', 'a'].flatMap((k) => ['x', 'y'].map((a) => `dep.${k}.${a}`)),
      'ctr.office',
      'ctr.stop.x',
      'ctr.stop.y',
    ];
    for (const n of want) expect(T.f[n], n).toBeDefined();
    // the parts the game tints
    for (const n of want.filter((n) => /^(stop|ent|dep|ctr\.office)/.test(n))) expect(T.f[`${n}.roof`], `${n}.roof`).toBeDefined();
    for (const [n, [x, y, w, h]] of Object.entries(T.f)) {
      expect(x >= 0 && y >= 0 && w > 0 && h > 0, n).toBe(true);
      expect(x + w <= T.w && y + h <= T.h, n).toBe(true);
    }
  });

  it('車庫の小屋は、置き場所(shedPlace)の大きさと向きごとに、壁・屋根と、中に入る小屋は中の絵がある', () => {
    const S = Math.SQRT1_2;
    const dirs: [number, number][] = [
      [1, 0],
      [S, S],
      [0, 1],
      [-S, S],
      [-1, 0],
      [-S, -S],
      [0, -1],
      [S, -S],
    ];
    const places = [
      ...dirs.map(([dx, dy]) => ({ p: { dx, dy, len: 0.8, wid: 0.5, over: true }, rail: true })),
      ...dirs
        .filter((_, i) => i % 2 === 0)
        .flatMap(([dx, dy]) => [0.8, 0.6, 0.22].map((len) => ({ p: { dx, dy, len, wid: len === 0.8 ? 0.76 : 0.46, over: len === 0.8 }, rail: false }))),
    ];
    for (const { p, rail } of places) {
      const n = shedFrameName(p, rail);
      expect(T.f[n], n).toBeDefined();
      expect(T.f[`${n}.roof`], n).toBeDefined();
      if (p.over) expect(T.f[`${n}.in`], n).toBeDefined();
    }
    expect(new Set(places.map(({ p, rail }) => shedFrameName(p, rail))).size).toBe(places.length);
  });

  it('アトラスが読めていないときは絵を出さず、今までの箱で描く', () => {
    const { t, L } = setup();
    t.stops.set(1, { id: 1, kind: 'road', idx: 10 * 64 + 10, x: 10, y: 10, waiting: 0, wait: new Map() } as unknown as Stop);
    L.stopSpr.begin();
    L.drawInfraStops(VIEW, new Set(), true);
    L.stopSpr.end();
    expect(names(L.stopSpr.c)).toEqual([]);
    expect(transitFrame('stop.sign')).toBeNull();
  });

  it('バス停の屋根と看板の帯は会社の色、選んだときはオレンジ、会社のないバス停は今までの青', () => {
    loaded();
    const { t, layer, L } = setup();
    layer.setCompanyColors((id) => (id === 7 ? 0x167348 : undefined));
    t.stops.set(1, { id: 1, kind: 'road', idx: 10 * 64 + 10, x: 10, y: 10, waiting: 0, wait: new Map(), owner: 7 } as unknown as Stop);
    t.stops.set(2, { id: 2, kind: 'road', idx: 20 * 64 + 20, x: 20, y: 20, waiting: 0, wait: new Map() } as unknown as Stop);
    const tints = (sel: Set<number>) => {
      L.stopSpr.begin();
      L.drawInfraStops(VIEW, sel, true);
      L.stopSpr.end();
      const c = L.stopSpr.c as Container;
      expect(names(c)).toEqual(['stop.sign', 'stop.sign.roof', 'stop.sign', 'stop.sign.roof']);
      return c.children.filter((s) => s.visible).map((s) => (s as Sprite).tint);
    };
    expect(tints(new Set())).toEqual([0xffffff, 0x167348, 0xffffff, 0x2f7dd1]);
    expect(tints(new Set([1]))).toEqual([0xffffff, 0xff9a2f, 0xffffff, 0x2f7dd1]);
  });

  it('待っている人は毎コマの層に出て夜は暗くなり、信号と警報灯の灯りは夜も暗くならない', () => {
    loaded();
    const { t, layer, L } = setup();
    layer.setDaylight(NIGHT);
    t.stops.set(1, { id: 1, kind: 'road', idx: 10 * 64 + 10, x: 10, y: 10, waiting: 8, wait: new Map() } as unknown as Stop);
    L.crowdRoad.length = 0;
    L.crowdOut = L.crowdRoad;
    L.stopSpr.begin();
    L.drawInfraStops(VIEW, new Set(), true);
    expect(L.crowdRoad.length).toBeGreaterThan(0);
    L.sigHeads = [{ node: 5, u: 3, v: 3, lvl: 0, f: 2 }];
    vi.spyOn(t, 'signalIsRed').mockReturnValue(true);
    L.spritesUsed = 0;
    L.drawCrowd();
    L.drawSignalLamps();
    const veh = L.veh as Container;
    const shown = veh.children.slice(0, L.spritesUsed) as Sprite[];
    const n = names(veh).slice(0, L.spritesUsed);
    expect(n.at(-1)).toBe('sig.2.r');
    expect(shown.at(-1)!.tint).toBe(0xffffff);
    for (const [i, s] of shown.slice(0, -1).entries()) {
      expect(n[i]).toMatch(/^ppl\.\d+\.[01]$/);
      expect(s.tint).toBe(NIGHT);
    }
  });

  it('踏切の遮断機は、閉じているあいだに上がった形から下りた形まで下り、開くと上がる', () => {
    loaded();
    const { t, m, L } = setup();
    const i = m.idx(12, 12);
    m.road.set(i, 5); // the road runs north-south
    t.crossings.tiles.add(i);
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const bars = () => {
      L.spritesUsed = 0;
      L.drawGates3d(m, () => true);
      return names(L.veh as Container)
        .slice(0, L.spritesUsed)
        .filter((n) => !n.endsWith('.lit'));
    };
    expect(bars()).toEqual(['xing.0.0.0', 'xing.0.1.0']);
    t.crossings.shown.add(i);
    const seen: string[] = [];
    for (let k = 0; k < 8; k++) {
      now += 200;
      seen.push(bars()[0]);
    }
    expect(seen.at(-1)).toBe('xing.0.0.4');
    expect(new Set(seen).size).toBeGreaterThanOrEqual(4); // the angles between are shown on the way
    t.crossings.shown.delete(i);
    for (let k = 0; k < 8; k++) {
      now += 200;
      seen.push(bars()[0]);
    }
    expect(seen.at(-1)).toBe('xing.0.0.0');
  });

  it('色の掛け算', () => {
    expect(mulColor(0xffffff, 0x167348)).toBe(0x167348);
    expect(mulColor(0x808080, 0xff0000)).toBe(0x800000);
  });
});
