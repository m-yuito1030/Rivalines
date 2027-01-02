import { beforeAll, describe, expect, it } from 'vitest';
import { makeWorldMap } from '../src/shared/world/bigTerrain';
import { Simulation } from '../src/shared/sim/simulation';
import { AI_ID_BASE, aiProfile, isAiId, AI_PROFILES, AI_MAX } from '../src/shared/sim/economy/aiCompanies';
import { facilityValue } from '../src/shared/sim/economy/economy';
import { GameMap } from '../src/shared/world/gameMap';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { placeFacility, planFacility } from '../src/shared/world/facilities';
import { TICKS_PER_DAY } from '../src/shared/sim/simulation';
import { planRoad, planRoadSteps } from '../src/shared/sim/ai/roadPlanner';
import { autoRailPath, autoRailPathSteps } from '../src/shared/world/rails';
import { CONN } from '../src/shared/world/directions';
import { AiPlanner, NEAR_START } from './ai';
import { modelOf } from '../src/shared/data/models';
import { Accounts } from './accounts';
import { Replicator } from './replicate';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const newWorld = () => new Simulation(makeWorldMap(2048, 20260401), undefined, { multi: true });

describe('AI 会社の登録', () => {
  it('番号は、アカウントより上の専用の帯。名前と色が決まっている', () => {
    expect(AI_ID_BASE).toBeGreaterThan(50000);
    expect(AI_ID_BASE + AI_MAX).toBeLessThanOrEqual(65535); // the owner layers are 16-bit
    expect(isAiId(AI_ID_BASE)).toBe(true);
    expect(isAiId(AI_ID_BASE - 1)).toBe(false);
    expect(isAiId(AI_ID_BASE + AI_MAX)).toBe(false);
    expect(AI_PROFILES).toHaveLength(AI_MAX);
    expect(new Set(AI_PROFILES.map((p) => p.name)).size).toBe(AI_MAX);
    expect(aiProfile(AI_ID_BASE)?.name).toBeTruthy();
    // Each company has a specialty and a style; the first four cover every specialty (so a small number of AI companies still has variety)
    expect(new Set(AI_PROFILES.slice(0, 4).map((p) => p.kind))).toEqual(new Set(['bus', 'rail', 'estate', 'general']));
    expect(new Set(AI_PROFILES.map((p) => p.style))).toEqual(new Set(['aggressive', 'cautious']));
    expect(aiProfile(5)).toBeUndefined();
  });
});

describe('道の探索', () => {
  it('2つの街の道路を、地形を避けて、一続きの道でつなぐ(となりあうタイルだけ・始点と終点を含む)', () => {
    const sim = newWorld();
    const [a, b] = sim.map.towns;
    const near = (t: { roads: number[] }) => {
      const i = t.roads[0];
      return { x: i % sim.map.size, y: Math.floor(i / sim.map.size) };
    };
    const from = near(a);
    const to = near(b);
    const path = planRoad(sim.map, from, to);
    if (!path) return; // these two towns may be cut off by water; the next test covers a real project
    expect(path[0]).toEqual(from);
    expect(path.at(-1)).toEqual(to);
    for (let i = 1; i < path.length; i++) expect(Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y)).toBe(1);
  });

  it('the step-by-step searches pause often (so the server is not stalled) and give the same path as the one-shot ones', () => {
    const sim = newWorld();
    const [a, b] = sim.map.towns;
    const near = (t: { roads: number[] }) => ({ x: t.roads[0] % sim.map.size, y: Math.floor(t.roads[0] / sim.map.size) });
    const from = near(a);
    const to = near(b);
    const run = <T>(it: Generator<void, T>) => {
      let pauses = 0;
      for (;;) {
        const r = it.next();
        if (r.done) return { value: r.value, pauses };
        pauses++;
      }
    };
    const road = run(planRoadSteps(sim.map, from, to));
    expect(road.value).toEqual(planRoad(sim.map, from, to));
    const rail = run(autoRailPathSteps(sim.map, from, to));
    expect(rail.value).toEqual(autoRailPath(sim.map, from, to));
    if (road.value) expect(road.pauses).toBeGreaterThan(0);
    if (rail.value) expect(rail.pauses).toBeGreaterThan(0);
  });
});

describe('AI 会社の経営', () => {
  it('少しずつ道を引き、停留所・基地・路線を作り、バスを買って走らせる。お金は自分の資金から出る', () => {
    const sim = newWorld();
    const ai = new AiPlanner(sim, 2);
    expect(ai.ids).toEqual([AI_ID_BASE, AI_ID_BASE + 1]);
    ai.init();
    sim.setOnline(ai.ids);
    const co = sim.playerCompany(AI_ID_BASE);
    const cash0 = co.cash;
    let firstRoadAt = -1;
    let done = -1;
    const owned = () => [...sim.transit.routes.values()].filter((r) => r.owner === AI_ID_BASE).length;
    for (let i = 0; i < 40_000 && done < 0; i++) {
      sim.step();
      ai.step();
      if (firstRoadAt < 0 && [...sim.transit.stops.values()].some((s) => s.owner === AI_ID_BASE)) firstRoadAt = sim.tick;
      if (owned() > 0 && sim.transit.vehicles.some((v) => sim.transit.routes.get(v.routeId)?.owner === AI_ID_BASE)) done = sim.tick;
    }
    expect(owned()).toBeGreaterThan(0);
    expect(done).toBeGreaterThan(0);
    // The road, the stops, the depot, and the buses are the AI company's own
    expect([...sim.transit.stops.values()].filter((s) => s.owner === AI_ID_BASE).length).toBeGreaterThanOrEqual(2);
    expect([...sim.transit.depots.values()].some((d) => d.owner === AI_ID_BASE)).toBe(true);
    let infra = 0;
    sim.map.infraOwner.forEachNonZero((i, v) => v === AI_ID_BASE && sim.map.road.get(i) & (CONN(0) | CONN(1) | CONN(2) | CONN(3)) && infra++);
    expect(infra).toBeGreaterThan(5);
    expect(co.cash).toBeLessThan(cash0); // it paid for all this
    expect(co.cash).toBeGreaterThan(-1); // and never ran into debt by buying
  }, 120_000);

  it('2社目も別の街から始め、同じ道を取り合って壊さない。AI は誰もいなくても(オンラインの合図で)動く', () => {
    const sim = newWorld();
    const ai = new AiPlanner(sim, 3);
    ai.init();
    sim.setOnline(ai.ids);
    for (let i = 0; i < 25_000; i++) {
      sim.step();
      ai.step();
    }
    const routes = [...sim.transit.routes.values()];
    expect(routes.every((r) => !r.owner || ai.ids.includes(r.owner))).toBe(true);
    expect(new Set(routes.map((r) => r.owner)).size).toBeGreaterThanOrEqual(2);
    for (const id of ai.ids) expect(sim.playerCompany(id).cash).toBeGreaterThanOrEqual(-1);
  }, 120_000);

  it('AI を 0 社にすると、何もしない', () => {
    const sim = newWorld();
    const ai = new AiPlanner(sim, 0);
    ai.init();
    expect(ai.ids).toEqual([]);
    for (let i = 0; i < 2000; i++) ai.step();
    expect(sim.players.size).toBe(0);
  });
});

describe('AI 会社の配信と、アカウントの番号', () => {
  it('会社の一覧に、AI 会社が「ai」の印つきで出る(アカウントがなくても)。いつもオンライン', () => {
    const sim = newWorld();
    const ai = new AiPlanner(sim, 2);
    ai.init();
    sim.setOnline([...ai.ids, 1]);
    const dir = mkdtempSync(join(tmpdir(), 'ai-'));
    const file = join(dir, 'a.json');
    writeFileSync(file, JSON.stringify([{ id: 1, name: 'taro', salt: '00', hash: '00', createdAt: 0, color: 1 }]));
    sim.playerCompany(1);
    const repl = new Replicator(sim, new Accounts(file));
    const sent: { type: string; players?: { id: number; name: string; ai?: boolean; online: boolean }[] }[] = [];
    const c = repl.newClient({ readyState: 1, send: (s: string) => sent.push(JSON.parse(s)) } as never, 1, 'taro');
    repl.misc([c]);
    const players = sent.find((m) => m.type === 'misc')!.players!;
    const bots = players.filter((p) => p.ai);
    expect(bots.map((p) => p.id).sort()).toEqual(ai.ids);
    expect(bots.every((p) => p.online && p.name.length > 0)).toBe(true);
    expect(players.find((p) => p.id === 1)?.ai).toBeUndefined();
  });

  it('アカウントの番号が、AI の番号の帯に届く前で、登録を止める', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-'));
    const file = join(dir, 'a.json');
    writeFileSync(file, JSON.stringify([{ id: AI_ID_BASE - 1, name: 'last', salt: '00', hash: '00', createdAt: 0, color: 1 }]));
    const acc = new Accounts(file);
    expect(await acc.register('another', 'secret12')).toMatchObject({ ok: false });
  });

  it('政府の規模の分類には、AI 会社を数えない(プレイヤーだけ)', () => {
    const sim = newWorld();
    const ai = new AiPlanner(sim, 4);
    ai.init();
    sim.setOnline([...ai.ids, 1]);
    sim.playerCompany(1);
    expect(sim.govInfoFor(1).size).toBe('none'); // only one player: the AI companies do not make "three companies"
  });
});

describe('AI 会社の地下鉄', () => {
  it('鉄道会社が、2つの街を地下鉄でつなぎ、地下に駅・基地・列車を作る', () => {
    const sim = newWorld();
    const ai = new AiPlanner(sim, 2);
    ai.init();
    sim.setOnline(ai.ids);
    const id = AI_ID_BASE + 1; // the railway company
    sim.playerCompany(id).earn('toll-in', 200_000_000);
    const states = (ai as unknown as { states: { id: number; project?: unknown; routes: number; connected: Set<number> }[] }).states;
    const st = states.find((x) => x.id === id)!;
    const towns = sim.map.towns.filter((t) => t.roads.length > 3);
    const pairs: [(typeof towns)[number], (typeof towns)[number]][] = [];
    for (const a of towns) for (const b of towns) if (a.id < b.id && Math.hypot(a.x - b.x, a.y - b.y) >= 20 && Math.hypot(a.x - b.x, a.y - b.y) <= 80) pairs.push([a, b]);
    pairs.sort((u, v) => Math.hypot(u[0].x - u[1].x, u[0].y - u[1].y) - Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y));
    let done = false;
    for (const [a, b] of pairs.slice(0, 6)) {
      st.project = { type: 'rail', a, b, stage: 'stations', stations: [], ends: [], edges: [], line: [], cursor: 0, sub: [] };
      for (let i = 0; i < 6000 && st.project; i++) {
        sim.step();
        ai.step();
      }
      if (st.routes > 0) {
        done = true;
        break;
      }
    }
    expect(done).toBe(true);
    const stops = [...sim.transit.stops.values()].filter((x) => x.owner === id);
    expect(stops.length).toBe(2);
    expect(stops.every((x) => x.kind === 'rail' && sim.map.rail.get(x.idx) === 0 && sim.map.subway.get(x.idx) !== 0)).toBe(true);
    expect(sim.transit.vehicles.some((v) => sim.transit.routes.get(v.routeId)?.owner === id)).toBe(true);
    expect(sim.transit.route(sim.transit.nodeOf(stops[0]), sim.transit.nodeOf(stops[1]), true)).not.toBeNull(); // no right angle on the way
  }, 150_000);
});

describe('AI 会社の専門と性格', () => {
  // One shared run (6 companies: bus/aggressive, rail/cautious, estate/aggressive, general/cautious, rail/aggressive, bus/cautious), so the tests stay quick
  let sim: Simulation;
  beforeAll(() => {
    sim = newWorld();
    const ai = new AiPlanner(sim, 6);
    ai.init();
    sim.setOnline(ai.ids);
    for (let i = 0; i < 30_000; i++) {
      sim.step();
      ai.step();
    }
  }, 150_000);
  const routesOf = (id: number) => [...sim.transit.routes.values()].filter((r) => r.owner === id);
  const facilitiesOf = (id: number) => sim.map.facilities.filter((f) => f.playerId === id && (f.owner ?? 'player') === 'player');

  it('鉄道会社は、駅・線路・車両基地・路線・列車を作り、バスは使わない', () => {
    const rail = AI_ID_BASE + 1; // 北星鉄道(鉄道専門・慎重)
    expect(routesOf(rail).length).toBeGreaterThan(0);
    const stops = [...sim.transit.stops.values()].filter((s) => s.owner === rail);
    expect(stops.length).toBeGreaterThanOrEqual(2);
    expect(stops.every((s) => s.kind === 'rail' && s.station)).toBe(true);
    expect([...sim.transit.depots.values()].some((d) => d.owner === rail && d.kind === 'rail')).toBe(true);
    const trains = sim.transit.vehicles.filter((v) => sim.transit.routes.get(v.routeId)?.owner === rail);
    expect(trains.length).toBeGreaterThan(0);
    expect(trains.every((v) => v.mode === 'rail')).toBe(true);
  });

  it('不動産会社は、施設を建てたり買ったりして持つ。路線は作らない', () => {
    const estate = AI_ID_BASE + 2; // 千歳不動産(不動産・施設・積極的)
    const own = facilitiesOf(estate);
    expect(own.length).toBeGreaterThan(3);
    expect(own.every((f) => facilityValue(f) > 0)).toBe(true);
    expect(routesOf(estate)).toHaveLength(0);
  });

  it('積極的な会社は、慎重な会社より多く・早く広げる(バスの路線の数・施設の数)', () => {
    expect(routesOf(AI_ID_BASE).length).toBeGreaterThan(routesOf(AI_ID_BASE + 5).length); // みなと交通(積極的) と あかつきバス(慎重)
    expect(facilitiesOf(AI_ID_BASE + 2).length).toBeGreaterThan(facilitiesOf(AI_ID_BASE + 3).length); // 千歳不動産(積極的) と 白鷺(総合・慎重)
  });

  it('慎重な会社は、手元の資金を残す。どの会社も、資金がマイナスにならない', () => {
    expect(sim.playerCompany(AI_ID_BASE + 5).cash).toBeGreaterThan(9_000_000); // the reserve is 12M
    for (let i = 0; i < 6; i++) expect(sim.playerCompany(AI_ID_BASE + i).cash).toBeGreaterThanOrEqual(0);
  });

  it('総合会社は、バス・不動産・鉄道を順にやる(路線と施設の両方を持つ)', () => {
    const general = AI_ID_BASE + 3; // 白鷺ホールディングス
    expect(facilitiesOf(general).length).toBeGreaterThan(0);
    expect(routesOf(general).length).toBeGreaterThan(0);
  });
});

describe('AI companies on the huge map', () => {
  it('work around the town where newcomers start, and leave that town itself free of their bus stops', () => {
    const sim = new Simulation(makeWorldMap(65535, 20260401), undefined, { multi: true });
    const ai = new AiPlanner(sim, 4);
    ai.init();
    sim.setOnline(ai.ids);
    for (let i = 0; i < 18_000; i++) {
      sim.step();
      ai.step();
    }
    const start = sim.map.towns[0];
    const stops = [...sim.transit.stops.values()].filter((s) => isAiId(s.owner ?? 0));
    expect(stops.length).toBeGreaterThan(0);
    for (const s of stops) {
      expect(Math.hypot(s.x - start.x, s.y - start.y)).toBeLessThan(NEAR_START + 200);
      expect(s.townId).not.toBe(start.id);
    }
    expect(sim.transit.vehicles.length).toBeGreaterThan(0);
  }, 120_000);
});

describe('AI 会社の貨物の路線', () => {
  // One shared run with industry (4 companies: bus/aggressive, rail/cautious, estate/aggressive, general/cautious)
  let sim: Simulation;
  let ai: AiPlanner;
  beforeAll(() => {
    sim = new Simulation(makeWorldMap(2048, 20260401), undefined, { multi: true, industry: true });
    ai = new AiPlanner(sim, 4);
    ai.init();
    sim.setOnline(ai.ids);
    for (let i = 0; i < 45_000; i++) {
      sim.step();
      ai.step();
    }
  }, 240_000);
  const freightOf = (id: number) => [...sim.transit.routes.values()].filter((r) => r.owner === id && r.freight);

  it('バス専門と総合の会社が、上限の本数まで貨物バスの路線を作り、貨物を運ぶ', () => {
    const bus = AI_ID_BASE; // aggressive: up to 2
    const general = AI_ID_BASE + 3; // cautious: up to 1
    expect(freightOf(bus)).toHaveLength(2);
    expect(freightOf(general)).toHaveLength(1);
    for (const id of [bus, general]) {
      expect(ai.freightRoutes(id)).toBe(freightOf(id).length);
      for (const r of freightOf(id)) {
        const vs = sim.transit.vehicles.filter((v) => v.routeId === r.id);
        expect(vs.length).toBeGreaterThan(0);
        expect(vs.every((v) => modelOf(v.modelId).freight)).toBe(true);
        // Each route stops at an industry (the cargo is picked up there)
        expect(r.orders.some((o) => sim.transit.stops.get(o.stopId)?.inds?.length)).toBe(true);
      }
    }
    // Cargo has been carried: the industries these routes stop at sent some of their output to the stops
    const served = new Set([bus, general].flatMap((id) => freightOf(id).flatMap((r) => r.orders.flatMap((o) => sim.transit.stops.get(o.stopId)?.inds ?? []))));
    expect(sim.industry!.list.some((i) => served.has(i.id) && i.mShip + i.lastShare > 0)).toBe(true);
  });

  it('鉄道と不動産の会社は貨物を運ばない。慎重な会社は手元の資金を残す', () => {
    expect(freightOf(AI_ID_BASE + 1)).toHaveLength(0);
    expect(freightOf(AI_ID_BASE + 2)).toHaveLength(0);
    expect(sim.playerCompany(AI_ID_BASE + 3).cash).toBeGreaterThan(9_000_000); // the reserve is 12M
    for (const id of ai.ids) expect(sim.playerCompany(id).cash).toBeGreaterThanOrEqual(0);
  });

  it('起動し直したあと(何も保存しない)、今ある貨物の路線の数から続ける', () => {
    const again = new AiPlanner(sim, 4);
    again.init();
    for (const id of ai.ids) expect(again.freightRoutes(id)).toBe(freightOf(id).length);
  });

  it('貨物の計画をあきらめても、街の組の失敗には入れない', () => {
    const fresh = new AiPlanner(sim, 1);
    const s = (fresh as unknown as { states: { failed: Set<string>; failedFreight: Set<string> }[] }).states[0];
    const leg = { from: 17, cargo: 'ore' as const, to: { kind: 'industry' as const, id: 18 }, dist: 40, score: 1 };
    (fresh as unknown as { giveUp(s: unknown, p: unknown): number }).giveUp(s, { type: 'freight', leg });
    expect(s.failed.size).toBe(0);
    expect([...s.failedFreight]).toEqual(['17>industry18']);
  });
});

describe('AI 会社の従業員(E1)', () => {
  it('早送りしても人を減らし続けず、熟練度は研修で釣り合う(古いセーブで自動の採用が切でも入に戻す)', () => {
    const size = 128;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 20));
    const sim = new Simulation(map, undefined, { multi: true });
    map.towns.length = 0;
    map.facilities.length = 0;
    const ai = new AiPlanner(sim, 1);
    ai.init();
    const id = AI_ID_BASE;
    sim.setOnline([id]);
    for (const [x, y] of [
      [20, 20],
      [60, 20],
      [20, 60],
      [60, 60],
    ]) {
      const f = placeFacility(
        map,
        planFacility(map, x, y, 'stadium', () => false),
        'stadium',
        'player',
      );
      f.playerId = id;
    }
    const co = sim.playerCompany(id);
    co.autoHire = false; // an old save whose hiring budget was 0
    co.cash = 1e10;
    const inner = ai as unknown as { states: unknown[]; staffStep(s: unknown): void };
    const staff: number[] = [];
    const skill: number[] = [];
    for (let d = 0; d < 150; d++) {
      inner.staffStep(inner.states[0]);
      for (let i = 0; i < TICKS_PER_DAY; i++) sim.step();
      staff.push(co.staff);
      skill.push(co.skill);
    }
    expect(co.autoHire).toBe(true);
    expect(co.staffReq).toBeGreaterThan(0);
    // The staff stays at or above what is needed over the last 100 days (it does not keep shrinking)
    for (const n of staff.slice(50)) expect(n).toBeGreaterThanOrEqual(co.staffReq);
    expect(Math.min(...staff.slice(100))).toBeGreaterThanOrEqual(Math.min(...staff.slice(50, 100)) * 0.98);
    // The skill settles around the training line (50): trained back up, never run down
    for (const s of skill.slice(50)) expect(s).toBeGreaterThan(40);
    expect(Math.max(...skill.slice(50))).toBeLessThan(70);
  }, 120_000);
});
