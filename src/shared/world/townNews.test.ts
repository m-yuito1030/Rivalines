import { describe, expect, it } from 'vitest';
import { generateTerrain } from './terrain';
import { GameMap } from './gameMap';
import { Simulation } from '../sim/simulation';
import { SimBus } from '../sim/events';
import { SERVED_MIN, type Town } from './town';
import { noteBuilt, type TownNews } from './districts';
import { raiseTownTier, townsDayClose, type TownsDayHost } from './towns';

type News = Omit<TownNews, 'id' | 'tick'>;
const town = (over: Partial<Town>): Town => ({ id: 1, name: 'A', x: 40, y: 50, pop: 0, houses: 0, roads: [], nextGrowth: 0, pax: 0, tier: 0, ...over });
const host = (towns: Town[]): TownsDayHost & { got: News[] } => {
  const got: News[] = [];
  return { map: { towns, seed: 1 } as unknown as GameMap, bus: new SimBus(), townsVer: 0, got, pushNews: (e) => got.push(e) };
};

describe('街のニュースの場所(R-12)', () => {
  it('段階が上がった記事は街の中心と新しい段階を持つ', () => {
    const got: News[] = [];
    const t = town({ id: 7, tier: 1, pop: 9600 });
    raiseTownTier(t, 3, new SimBus(), (e) => got.push(e));
    expect(got).toEqual([{ kind: 'tier', town: 'A', townId: 7, x: 40, y: 50, n: 2 }]);
  });

  it('地区の記事は地区の中心を持つ', () => {
    const got: News[] = [];
    const t = town({ id: 3 });
    noteBuilt(t, { id: 1, kind: 'shop', name: 'S', x0: 10, y0: 20, x1: 19, y1: 29, state: 'planned', placed: 0 }, (e) => got.push(e));
    expect(got[0]).toMatchObject({ kind: 'start', townId: 3, x: 14, y: 24 });
  });

  it('減り始めの記事は1度だけ。また運ばれてから減り始めると、もう1度出る', () => {
    const t = town({ everServed: true });
    const h = host([t]);
    const day = (d: number, pax = 0) => {
      t.dayPax = pax;
      townsDayClose(h, d);
    };
    for (let d = 0; d < 45; d++) day(d);
    expect(h.got.filter((n) => n.kind === 'decline')).toEqual([{ kind: 'decline', town: 'A', townId: 1, x: 40, y: 50 }]);
    day(45, SERVED_MIN[0]);
    for (let d = 46; d < 80; d++) day(d);
    expect(h.got.filter((n) => n.kind === 'decline').length).toBe(2);
  });

  it('倍率が上がって人口の節目を超えると、その日の締めで人口の記事が出る(1度だけ)', () => {
    // A town (mul 1) past 1,000 and 5,000 becomes a city (mul 2): 9,600 people become 19,200 over 30 days
    const t = town({ tier: 1, pop: 9600, milestone: 2, log: { pax: [], cargo: [] } });
    const h = host([t]);
    raiseTownTier(t, 0, h.bus, h.pushNews);
    for (let d = 1; d <= 31; d++) townsDayClose(h, d);
    expect(h.got.filter((n) => n.kind === 'pop')).toEqual([{ kind: 'pop', town: 'A', townId: 1, x: 40, y: 50, n: 10000 }]);
    expect(Math.round(t.pop)).toBe(19200);
  });

  it('場所のある記事は DB へ渡し、場所の無い記事は60件の中だけに残る', () => {
    const sim = new Simulation(new GameMap(64, 1, generateTerrain({ size: 64, seed: 1 })));
    sim.records.enabled = true;
    sim.pushNews({ kind: 'tier', town: 'A', townId: 2, x: 3, y: 4, n: 1 });
    sim.pushNews({ kind: 'pop', town: 'B', n: 1000 });
    const got = sim.records.drain();
    expect(got).toEqual([{ kind: 'townNews', newsId: sim.news[0].id, tick: sim.tick, townId: 2, x: 3, y: 4, newsKind: 'tier', args: { town: 'A', n: 1 } }]);
    expect(sim.news.map((n) => n.kind)).toEqual(['tier', 'pop']);
  });
});
