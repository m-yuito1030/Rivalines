import { describe, expect, it } from 'vitest';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import { applyBuild } from './buildApply';
import { canTerraform, raise } from './terraform';
import { planSpan, removeSpansAround } from './spans';
import { connectRail, railLineTiles } from './rails';
import { connect } from './roads';
import { Simulation } from '../sim/simulation';
import { Transit } from '../sim/network/transit';
import { applyLayers, decodeSave, encodeSave } from '../save/serialize';
import { execute } from '../../../server/commands/index';

const S = 64;
const flat = () => new GameMap(S, 1, new Uint8Array(S * S).fill(SEA_LEVEL + 10));
const lay = (m: GameMap, x0: number, y0: number, x1: number, y1: number) => {
  for (const t of railLineTiles(x0, y0, x1, y1).slice(0, -1)) expect(connectRail(m, t.x, t.y, t.d, true)).toBe(true);
};
const io = (owner: number, msgs: string[] = []) => ({ afford: () => true, pay: () => true, msg: (s: string) => void msgs.push(s), owner });

/** The case players hit: company 1 has a north-south line at x=20; company 2 raises one tile on each side, leads its track up to them, and bridges the gap */
function crossing(owners: [number, number] = [1, 2]) {
  const m = flat();
  applyBuild(m, 'rail', { x: 20, y: 5 }, { x: 20, y: 40 }, io(owners[0]));
  raise(m, 18, 20);
  raise(m, 22, 20);
  applyBuild(m, 'rail', { x: 5, y: 20 }, { x: 18, y: 20 }, io(owners[1]));
  applyBuild(m, 'rail', { x: 22, y: 20 }, { x: 35, y: 20 }, io(owners[1]));
  const msgs: string[] = [];
  applyBuild(m, 'railspan', { x: 18, y: 20 }, { x: 22, y: 20 }, io(owners[1], msgs));
  return { m, msgs };
}

describe('線路をまたぐ橋', () => {
  it('他社の線路の上に架けられ、上下の線路はつながらず、持ち主も別になる', () => {
    const { m, msgs } = crossing();
    expect(msgs.join()).toContain('橋を架けました');
    const k = m.idx(20, 20);
    expect(m.rail.get(k)).toBe(5);
    expect(m.over.get(k) & 15).toBe(10);
    expect([m.infraOwner.get(k), m.overOwner.get(k)]).toEqual([1, 2]);
    const t = new Transit(m);
    const ew = t.planner.route(m.idx(6, 20), m.idx(34, 20), true)!;
    expect([...ew]).toContain(m.overNode(k));
    expect([...ew]).not.toContain(k);
    const ns = t.planner.route(m.idx(20, 6), m.idx(20, 39), true)!;
    expect([...ns]).toContain(k);
    expect(t.planner.route(m.idx(6, 20), m.idx(20, 39), true)).toBeNull();
    expect(t.planner.route(m.idx(20, 6), m.idx(34, 20), true)).toBeNull();
  });

  it('列車は、下に別の列車が止まっていても橋を渡り切る', () => {
    const { m } = crossing();
    const t = new Transit(m);
    const a = t.addStop(6, 20, 'rail')!;
    const b = t.addStop(34, 20, 'rail')!;
    const r = t.addRoute([a.id, b.id])!;
    const v = t.addVehicle(r.id, 0)!;
    expect(v).not.toBeNull();
    t.reserved.set(m.idx(20, 20), 9999); // a train standing below
    let onDeck = false;
    let arrived = false;
    for (let i = 0; i < 6000 && !arrived; i++) {
      t.step(i);
      if (v.trail.includes(m.overNode(m.idx(20, 20)))) onDeck = true;
      arrived = v.lastStop === b.id;
    }
    expect(onDeck).toBe(true);
    expect(arrived).toBe(true);
  });

  it('複線・斜めの線路・道路もまたげる', () => {
    const m = flat();
    lay(m, 20, 5, 20, 40);
    lay(m, 21, 5, 21, 40);
    for (let y = 5; y < 40; y++) connect(m, 23, y, 2, false);
    lay(m, 20, 45, 30, 55);
    for (const [x, y] of [[18, 20], [25, 20], [23, 50], [27, 50]]) raise(m, x, y); // prettier-ignore
    applyBuild(m, 'railspan', { x: 18, y: 20 }, { x: 25, y: 20 }, io(1));
    applyBuild(m, 'railspan', { x: 23, y: 50 }, { x: 27, y: 50 }, io(1));
    const t = new Transit(m);
    expect(t.planner.route(m.idx(18, 20), m.idx(25, 20), true)).toHaveLength(8);
    expect(t.planner.route(m.idx(25, 20), m.idx(18, 20), true)).toHaveLength(8);
    expect(t.planner.route(m.idx(23, 50), m.idx(27, 50), true)).toHaveLength(5);
    expect(t.planner.route(m.idx(20, 45), m.idx(30, 55), true)).toHaveLength(11);
    expect(m.road.get(m.idx(23, 20)) & 15).toBe(5);
  });

  it('高さが同じ・線路に沿う向き・駅の上は、理由を付けて断る', () => {
    const m = flat();
    lay(m, 20, 5, 20, 40);
    expect(planSpan(m, 18, 20, 22, 20, 'rail').reason).toContain('1段以上高く');
    raise(m, 18, 20);
    raise(m, 22, 20);
    expect(planSpan(m, 18, 20, 22, 20, 'rail', (i) => i === m.idx(20, 20)).reason).toContain('駅');
    expect(planSpan(m, 18, 20, 22, 20, 'road').ok).toBe(false);
    lay(m, 20, 20, 21, 20);
    expect(planSpan(m, 18, 20, 22, 20, 'rail').reason).toContain('直角');
  });

  it('橋を撤去しても下の線路は残り、下の線路を撤去しても橋は残る。橋の下は整地できない', () => {
    const { m } = crossing();
    const k = m.idx(20, 20);
    removeSpansAround(m, 19, 20);
    expect([m.over.get(k), m.overOwner.get(k), m.span.get(m.idx(19, 20)), m.span.get(m.idx(21, 20))]).toEqual([0, 0, 0, 0]);
    expect(m.rail.get(k)).toBe(5);
    expect(m.rail.get(m.idx(20, 19))).toBe(5);
    expect(m.rail.get(m.idx(18, 20)) & 2).toBe(0);

    const { m: n } = crossing();
    n.rail.set(k, 0);
    expect(canTerraform(n, 20, 20)).toBe(false);
    expect(new Transit(n).planner.route(n.idx(6, 20), n.idx(34, 20), true)).not.toBeNull();
  });

  it('撤去の操作では、自社の側だけがなくなる', () => {
    const { m } = crossing();
    const sim = new Simulation(m, undefined, { multi: true });
    sim.setOnline([1, 2]);
    const kinds = { road: true, rail: true, signal: true, stop: true, depot: true, waypoint: true, span: true, building: true, airport: true, subway: true } as never;
    const k = m.idx(20, 20);
    execute(sim, 1, { t: 'bulldoze', a: { x: 20, y: 20 }, b: { x: 20, y: 20 }, kinds });
    expect([m.rail.get(k), m.over.get(k) & 15]).toEqual([0, 10]);
    const { m: m2 } = crossing();
    const sim2 = new Simulation(m2, undefined, { multi: true });
    sim2.setOnline([1, 2]);
    execute(sim2, 2, { t: 'bulldoze', a: { x: 20, y: 20 }, b: { x: 20, y: 20 }, kinds });
    expect([m2.rail.get(k), m2.over.get(k)]).toEqual([5, 0]);
  });

  it('セーブして読み込んでも、上下の線路と持ち主が残る。またぐ橋がなければ以前の版で読める形式のまま', async () => {
    const { m } = crossing();
    const state = (map: GameMap) => new Simulation(map).state();
    const d = await decodeSave(await encodeSave(m, state(m)));
    expect(d.header.version).toBe(7);
    const back = flat();
    applyLayers(back, d);
    const k = m.idx(20, 20);
    expect([back.rail.get(k), back.over.get(k), back.overOwner.get(k)]).toEqual([5, m.over.get(k), 2]);
    const plain = flat();
    expect((await decodeSave(await encodeSave(plain, state(plain)))).header.version).toBe(6);
  });
});
