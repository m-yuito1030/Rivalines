import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { connectRail } from '../../world/rails';
import { bulldoze, connect } from '../../world/roads';
import { layCenterTrack } from '../../world/vehicleCenter';
import { Simulation } from '../simulation';
import { CROSSING_LEAD_TICKS } from './crossings';
import { Transit, type Vehicle } from './transit';

const flat = (size = 96) => new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));

/** An east-west track (y=20, x 5..60) crossed by a north-south road at x=30 (the same shape as 8.2 of the design) */
function crossingWorld() {
  const m = flat();
  for (let x = 5; x < 60; x++) connectRail(m, x, 20, 1);
  for (let y = 5; y < 40; y++) connect(m, 30, y, 2, false);
  const tr = new Transit(m);
  return { m, tr, X: m.idx(30, 20) };
}

function addTrain(tr: Transit, fromX: number, toX: number, tick = 0): Vehicle {
  const ra = tr.stopAtTile(fromX, 20, 'rail') ?? tr.addStop(fromX, 20, 'rail')!;
  const rb = tr.stopAtTile(toX, 20, 'rail') ?? tr.addStop(toX, 20, 'rail')!;
  const r = tr.addRoute([ra.id, rb.id])!;
  r.modelId = 'mirai8000';
  r.cars = 2;
  return tr.addVehicle(r.id, tick)!;
}

const headX = (m: GameMap, v: Vehicle) => m.xOf(v.path[v.pi]);

describe('踏切の一覧', () => {
  it('道路と地表の線路が交わるマスが一覧に入り(古いセーブの交差も)、撤去すると外れる', () => {
    const { m, tr, X } = crossingWorld();
    expect([...tr.crossings.tiles]).toEqual([X]);
    bulldoze(m, 30, 20);
    tr.touchNetwork(30, 20);
    expect(tr.crossings.tiles.has(X)).toBe(false);
  });

  it('一覧には地表のマスの番号だけが入る(地下と橋の上のノードは別の層)', () => {
    const { m, tr } = crossingWorld();
    for (const i of tr.crossings.tiles) expect(i).toBeLessThan(m.size * m.size);
  });
});

describe('map.onCrossing', () => {
  it('connect と connectRail で新しく交わったときだけ1回呼ばれ、もとから踏切のマスでは呼ばれない', () => {
    const m = flat();
    const calls: [number, number][] = [];
    m.onCrossing = (x, y) => calls.push([x, y]);
    for (let x = 5; x < 15; x++) connectRail(m, x, 20, 1);
    expect(calls).toEqual([]);
    connect(m, 10, 19, 2, false); // (10,19)-(10,20): the road reaches the track
    expect(calls).toEqual([[10, 20]]);
    connect(m, 10, 20, 2, false); // the road goes on: (10,20) is a crossing already
    connect(m, 10, 20, 2, true); // made one-way: still nothing new
    expect(calls).toEqual([[10, 20]]);
    // A track laid across an existing road
    for (let y = 30; y < 35; y++) connect(m, 40, y, 2, false);
    connectRail(m, 39, 32, 1);
    expect(calls).toEqual([
      [10, 20],
      [40, 32],
    ]);
  });

  it('フックが空の地図(画面・テスト)では何も起きない', () => {
    const m = flat();
    for (let x = 5; x < 15; x++) connectRail(m, x, 20, 1);
    expect(connect(m, 10, 19, 2, false)).toBe(true);
    expect(m.isLevelCrossing(m.idx(10, 20))).toBe(true);
  });

  it('Simulation の地図では crossingAdded が出て、踏切の一覧に入る', () => {
    const sim = new Simulation(flat());
    const m = sim.map;
    const got: { x: number; y: number }[] = [];
    sim.bus.on('crossingAdded', (p) => got.push(p));
    for (let x = 60; x < 70; x++) m.building.set(m.idx(x, 80), 0);
    for (let x = 60; x < 70; x++) connectRail(m, x, 80, 1);
    m.building.set(m.idx(65, 79), 0);
    m.building.set(m.idx(65, 81), 0);
    expect(connect(m, 65, 79, 2, false)).toBe(true);
    expect(got).toEqual([{ x: 65, y: 80 }]);
    expect(sim.transit.crossings.tiles.has(m.idx(65, 80))).toBe(true);
  });

  it('束 F のテスト19: 車両センターの出入口の線路が道路と交わったときに crossingAdded が出る', () => {
    const sim = new Simulation(flat());
    const m = sim.map;
    const got: { x: number; y: number }[] = [];
    sim.bus.on('crossingAdded', (p) => got.push(p));
    // A center at (60,70) facing east (rot 1): track 0 runs east along y=70. A north-south road crosses it at x=63
    const shape = { rot: 1, tracks: 1, cars: 4 };
    for (let x = 58; x < 70; x++) for (let y = 66; y < 75; y++) m.building.set(m.idx(x, y), 0);
    for (let y = 67; y < 73; y++) connect(m, 63, y, 2, false);
    expect(got).toEqual([]);
    layCenterTrack(m, 60, 70, shape, 0, undefined, 0);
    expect(got).toEqual([{ x: 63, y: 70 }]);
  });
});

describe('バス停', () => {
  it('踏切のマスには置けない。すでにあるバス停は残る', () => {
    const m = flat();
    for (let y = 5; y < 40; y++) connect(m, 30, y, 2, false);
    const tr = new Transit(m);
    const old = tr.addStop(30, 20)!; // a stop from before the track came
    for (let x = 5; x < 60; x++) connectRail(m, x, 20, 1);
    tr.crossings.add(30, 20);
    expect(tr.stopValid(old)).toBe(true);
    tr.removeStop(old.id);
    expect(tr.addStop(30, 20)).toBeNull();
    expect(tr.addStop(30, 21)).not.toBeNull();
  });
});

describe('遮断機', () => {
  it('電車が近づくと閉じ、最後尾が出ると開く', () => {
    const { m, tr, X } = crossingWorld();
    const train = addTrain(tr, 7, 58);
    const lead = Math.ceil(train.speed * CROSSING_LEAD_TICKS);
    let closedAt = -1;
    let openedAt = -1;
    for (let t = 1; t < 6000 && openedAt < 0; t++) {
      tr.step(t);
      const shut = tr.crossings.isClosed(X);
      if (shut && closedAt < 0) closedAt = headX(m, train);
      if (!shut && closedAt >= 0) openedAt = t;
    }
    expect(closedAt).toBeGreaterThanOrEqual(30 - lead);
    expect(closedAt).toBeLessThan(30);
    expect(openedAt).toBeGreaterThan(0);
    // The gates went up only once the tail was past
    expect(train.trail.includes(X)).toBe(false);
    expect(Math.min(...train.trail.map((n) => m.xOf(n)))).toBeGreaterThan(30);
  });

  it('駅のすぐ先の踏切は発車のときに閉じる', () => {
    const { m, tr, X } = crossingWorld();
    const train = addTrain(tr, 25, 58);
    expect(Math.max(...train.trail.map((n) => m.xOf(n)))).toBeLessThan(30);
    expect(tr.crossings.isClosed(X)).toBe(false);
    for (let t = 1; t < 2000 && train.state !== 'move'; t++) tr.step(t);
    expect(train.state).toBe('move');
    expect(tr.crossings.isClosed(X)).toBe(true);
  });

  it('赤信号のすぐ先の踏切は、予約を延ばしたときに閉じる', () => {
    const { m, tr, X } = crossingWorld();
    expect(tr.setSignal(29, 20, 1 << 1)).toBe(true); // a signal for eastbound trains just before the crossing
    const train = addTrain(tr, 7, 58);
    // Reserved only up to the signal: the crossing just past it is within reach but stays open
    let t = 1;
    for (; t < 3000 && !(train.state === 'move' && headX(m, train) >= 20); t++) tr.step(t);
    expect(m.xOf(train.path[train.resTo])).toBe(28);
    expect(tr.crossings.isClosed(X)).toBe(false);
    // Reserving the block past the signal closes it, before the head gets there
    for (; t < 3000 && headX(m, train) < 29; t++) tr.step(t);
    expect(headX(m, train)).toBe(29);
    expect(tr.crossings.isClosed(X)).toBe(true);
  });

  it('削除で開く', () => {
    const { tr, X } = crossingWorld();
    const train = addTrain(tr, 29, 58);
    for (let t = 1; t < 2000 && train.state !== 'move'; t++) tr.step(t);
    expect(tr.crossings.isClosed(X)).toBe(true);
    tr.removeVehicle(train.id);
    expect(tr.crossings.isClosed(X)).toBe(false);
    expect(tr.crossings.closedBy.size).toBe(0);
  });

  it('止まっている編成の下の踏切は閉じたまま。分割と併合のあとも両方の編成の下が閉じている', () => {
    const { m, tr, X } = crossingWorld();
    const ra = tr.addStop(29, 20, 'rail')!;
    const rb = tr.addStop(58, 20, 'rail')!;
    const r = tr.addRoute([ra.id, rb.id])!;
    r.modelId = 'mirai8000';
    const train = tr.addVehicle(r.id, 0, 0, { cars: 6 })!;
    // It stands at (29,20) with the rest of it over the crossing
    expect(train.trail.includes(X)).toBe(true);
    expect(tr.crossings.isClosed(X)).toBe(true);
    const b = tr.splitTrain(train.id, 3, 0)!;
    expect(b).not.toBeNull();
    const under = (v: Vehicle) => v.trail.filter((n) => tr.crossings.tiles.has(n));
    for (const v of [train, b]) for (const n of under(v)) expect(tr.crossings.byTrain.get(v.id)?.has(n)).toBe(true);
    expect(tr.crossings.isClosed(X)).toBe(true);
    expect(tr.coupleTrains(train.id, b.id)).toBe(true);
    expect(tr.crossings.byTrain.has(b.id)).toBe(false);
    expect(tr.crossings.byTrain.get(train.id)?.has(X)).toBe(true);
    expect(train.trail.includes(X)).toBe(true);
    void m;
  });

  it('ログアウトした会社の電車では閉じない', () => {
    const { tr, X } = crossingWorld();
    tr.actor = 7;
    const train = addTrain(tr, 29, 58);
    for (let t = 1; t < 2000 && train.state !== 'move'; t++) tr.step(t);
    expect(tr.crossings.isClosed(X)).toBe(true);
    tr.frozen.add(7);
    expect(tr.crossings.isClosed(X)).toBe(false);
    expect(tr.crossings.closedTiles()).toEqual([]);
  });

  it('走っている電車の経路に踏切ができると、その踏切も閉じる(crossingAdded)', () => {
    const m = flat();
    for (let x = 5; x < 60; x++) connectRail(m, x, 20, 1);
    const tr = new Transit(m);
    m.onCrossing = (x, y) => tr.crossings.add(x, y);
    const train = addTrain(tr, 7, 58);
    for (let t = 1; t < 2000 && !(train.state === 'move' && headX(m, train) >= 12); t++) tr.step(t);
    for (let y = 15; y < 25; y++) connect(m, 45, y, 2, false);
    const X = m.idx(45, 20);
    expect(tr.crossings.tiles.has(X)).toBe(true);
    let closed = false;
    for (let t = 2000; t < 6000 && !closed; t++) {
      tr.step(t);
      closed = tr.crossings.isClosed(X);
    }
    expect(closed).toBe(true);
  });
});

describe('バスの待ち', () => {
  it('閉じているとバスは手前で待ち、v.stuck が増える。開くと渡る', () => {
    const { m, tr, X } = crossingWorld();
    const a = tr.addStop(30, 8)!;
    const b = tr.addStop(30, 35)!;
    const bus = tr.addVehicle(tr.addRoute([a.id, b.id])!.id, 0)!;
    const train = addTrain(tr, 29, 58);
    let waitedAt = -1;
    let crossed = false;
    for (let t = 1; t < 6000 && !crossed; t++) {
      tr.step(t);
      const here = bus.path[bus.pi];
      if (bus.state === 'move' && here === m.idx(30, 19) && tr.crossings.isClosed(X) && bus.stuck > 0) waitedAt = t;
      if (here === X) {
        crossed = true;
        // It crossed only after the gates went up
        expect(tr.crossings.isClosed(X)).toBe(false);
      }
    }
    void train;
    expect(waitedAt).toBeGreaterThan(0);
    expect(crossed).toBe(true);
  });

  it('踏切の上のバスは、閉じても進む', () => {
    const { m, tr, X } = crossingWorld();
    const a = tr.addStop(30, 8)!;
    const b = tr.addStop(30, 35)!;
    const ra = tr.addStop(29, 20, 'rail')!;
    const rb = tr.addStop(58, 20, 'rail')!;
    const r = tr.addRoute([ra.id, rb.id])!;
    r.modelId = 'mirai8000';
    const bus = tr.addVehicle(tr.addRoute([a.id, b.id])!.id, 0)!;
    let t = 1;
    for (; t < 3000 && bus.path[bus.pi] !== X; t++) tr.step(t);
    expect(bus.path[bus.pi]).toBe(X);
    tr.addVehicle(r.id, t);
    for (let k = 0; k < 400 && !tr.crossings.isClosed(X); k++) tr.step(t++);
    expect(tr.crossings.isClosed(X)).toBe(true);
    for (let k = 0; k < 50 && bus.path[bus.pi] === X; k++) tr.step(t++);
    expect(m.yOf(bus.path[bus.pi])).toBe(21);
  });
});

describe('古いセーブ', () => {
  it('読むと踏切が一覧に入り、電車の下の踏切だけが閉じている', () => {
    const { m, tr, X } = crossingWorld();
    for (let y = 5; y < 40; y++) connect(m, 50, y, 2, false);
    const Y = m.idx(50, 20);
    const ra = tr.addStop(29, 20, 'rail')!;
    const rb = tr.addStop(58, 20, 'rail')!;
    const r = tr.addRoute([ra.id, rb.id])!;
    r.modelId = 'mirai8000';
    tr.addVehicle(r.id, 0);
    const saved = JSON.parse(JSON.stringify(tr.store.save()));
    const tr2 = new Transit(m);
    tr2.store.restore(saved);
    expect(tr2.crossings.tiles.has(X)).toBe(true);
    expect(tr2.crossings.tiles.has(Y)).toBe(true);
    expect(tr2.crossings.isClosed(X)).toBe(true);
    expect(tr2.crossings.isClosed(Y)).toBe(false);
    expect(tr2.vehicles.length).toBe(1);
    expect(tr2.stops.size).toBe(2);
    expect(tr2.routes.size).toBe(1);
  });
});
