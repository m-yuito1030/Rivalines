import { describe, expect, it } from 'vitest';
import { GameMap } from './gameMap';
import { SEA_LEVEL } from './constants';
import { connect } from './roads';
import { MONO_COST, MONO_MAX_GAP, hasMono, layMono, planMono, removeMonoLine, removeMonoTile } from './monorail';
import { applyBuild } from './buildApply';
import { applyLayers, decodeSave, encodeSave } from '../save/serialize';
import { Simulation } from '../sim/simulation';

const H = SEA_LEVEL + 10;
const flat = () => new GameMap(96, 1, new Uint8Array(96 * 96).fill(H));
const io = (cash = 1e9, owner?: number) => {
  const log = { paid: 0, msgs: [] as string[] };
  return { log, io: { afford: (c: number) => cash >= c, pay: (c: number) => ((log.paid += c), true), msg: (m: string) => log.msgs.push(m), owner } };
};

describe('モノレールの線路', () => {
  it('空き地に引ける。タイルは高架の層に入り、地上は変わらない。費用はタイルごと', () => {
    const m = flat();
    const { io: i, log } = io(1e9, 3);
    layMono(m, { x: 10, y: 20 }, { x: 20, y: 20 }, i);
    expect(log.paid).toBe(11 * MONO_COST);
    for (let x = 10; x <= 20; x++) {
      expect(hasMono(m.mono.get(m.idx(x, 20)))).toBe(true);
      expect(m.monoOwner.get(m.idx(x, 20))).toBe(3);
      expect(m.road.get(m.idx(x, 20)) | m.rail.get(m.idx(x, 20)) | m.span.get(m.idx(x, 20))).toBe(0);
    }
    // joined end to end: E at the start, W at the end, both at the middle
    expect(m.mono.get(m.idx(10, 20)) & 15).toBe(2);
    expect(m.mono.get(m.idx(15, 20)) & 15).toBe(10);
    expect(m.mono.get(m.idx(20, 20)) & 15).toBe(8);
    expect(m.railNext(m.monoNode(m.idx(10, 20)), 1)).toBe(m.monoNode(m.idx(11, 20)));
    // laying over the same tiles again costs nothing more
    const again = io();
    layMono(m, { x: 10, y: 20 }, { x: 20, y: 20 }, again.io);
    expect(again.log.paid).toBe(0);
  });
  it('家や道路の上は飛び越せるが、橋脚を立てられない所が3タイルを超えると引けない。両端は空き地', () => {
    const m = flat();
    for (let x = 14; x <= 16; x++) m.building.set(m.idx(x, 20), 3); // 3 houses in a row: passable
    expect(planMono(m, { x: 10, y: 20 }, { x: 24, y: 20 }).ok).toBe(true);
    m.building.set(m.idx(17, 20), 3); // 4 in a row
    const bad = planMono(m, { x: 10, y: 20 }, { x: 24, y: 20 });
    expect(bad.ok).toBe(false);
    expect(bad.reason).toContain(String(MONO_MAX_GAP));
    // roads count too, and the ends must be free
    const r = flat();
    connect(r, 10, 20, 1, false);
    expect(planMono(r, { x: 10, y: 20 }, { x: 20, y: 20 }).ok).toBe(false);
    expect(planMono(r, { x: 12, y: 20 }, { x: 20, y: 20 }).ok).toBe(true);
    // the ground below is not touched by the beam
    layMono(m, { x: 10, y: 20 }, { x: 13, y: 20 }, io().io);
    expect(m.building.get(m.idx(14, 20))).toBe(3);
  });
  it('水の上は3タイルまで、資金がなければ引けない', () => {
    const m = flat();
    for (let x = 14; x <= 16; x++) m.height[20 * 96 + x] = SEA_LEVEL;
    expect(planMono(m, { x: 10, y: 20 }, { x: 24, y: 20 }).ok).toBe(true);
    const poor = io(MONO_COST * 2);
    layMono(m, { x: 10, y: 30 }, { x: 20, y: 30 }, poor.io);
    expect(hasMono(m.mono.get(m.idx(10, 30)))).toBe(false);
    expect(poor.log.msgs[0]).toContain('資金');
  });
  it('撤去は自分のものだけで、まわりのつながりも外れる。作図ツールの経由でも動く', () => {
    const m = flat();
    applyBuild(m, 'monorail', { x: 10, y: 20 }, { x: 20, y: 20 }, io(1e9, 1).io);
    expect(hasMono(m.mono.get(m.idx(15, 20)))).toBe(true);
    removeMonoLine(m, { x: 10, y: 20 }, { x: 20, y: 20 }, io(1e9, 2).io); // another company: nothing happens
    expect(hasMono(m.mono.get(m.idx(15, 20)))).toBe(true);
    expect(removeMonoTile(m, 15, 20)).toBe(true);
    expect(m.mono.get(m.idx(14, 20)) & 2).toBe(0);
    expect(m.mono.get(m.idx(16, 20)) & 8).toBe(0);
    applyBuild(m, 'monodel', { x: 10, y: 20 }, { x: 20, y: 20 }, io(1e9, 1).io);
    expect(hasMono(m.mono.get(m.idx(10, 20)))).toBe(false);
  });
  it('セーブに入り、読み込むと元に戻る', async () => {
    const sim = new Simulation(new GameMap(256, 11, new Uint8Array(256 * 256).fill(H)));
    layMono(sim.map, { x: 10, y: 20 }, { x: 20, y: 20 }, io(1e9, 5).io);
    const d = await decodeSave((await encodeSave(sim.map, sim.state())) as Uint8Array<ArrayBuffer>);
    expect(d.header.version).toBe(7);
    const map = new GameMap(256, 11, new Uint8Array(256 * 256).fill(H));
    applyLayers(map, d);
    expect(map.mono).toEqual(sim.map.mono);
    expect(map.monoOwner.get(map.idx(12, 20))).toBe(5);
  });
});
