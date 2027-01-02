import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation, type SimState } from '../src/shared/sim/simulation';
import type { RecordEvent } from '../src/shared/sim/records';
import type { UpgradeStep } from '../src/shared/sim/upgrade/v3Upgrade';
import { SCHEMA } from './db/schema';
import { HistoryDb } from './history';
import { openDatabase } from './sqlite';
import { openWorld, tellLastLogins } from './startup';
import { Usage, realDayOf } from './usage';

const flat = (size = 64) => new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 10));

/** A v2 save with two companies (no `upgrades`) */
function v2Save(): SimState {
  const sim = new Simulation(flat(), undefined, { multi: true });
  sim.playerCompany(1);
  sim.playerCompany(2);
  const s = JSON.parse(JSON.stringify(sim.state())) as SimState;
  delete s.upgrades;
  return s;
}
const load = (s: SimState) => new Simulation(flat(), JSON.parse(JSON.stringify(s)) as SimState, { multi: true });

describe('起動の順番(00-interfaces 1.2、B1)', () => {
  it('PT9: records を有効 → 更新 → 保存 → drain の順に動く', async () => {
    const save = v2Save();
    const sim = load(save);
    const log: string[] = [];
    const step: UpgradeStep = {
      mark: 'v3Consult',
      run: (ctx) => {
        log.push(`update records=${ctx.sim.records.enabled}`);
        ctx.refund(1, 'consult', 1_000_000, 'コンサル');
      },
    };
    const written: RecordEvent[] = [];
    await openWorld(sim, save, {
      steps: [step],
      save: async (s) => void log.push(`save mark=${s.upgrades.v3Consult !== undefined} pending=${s.records.size}`),
      write: (ev) => {
        log.push(`drain ${ev.length}`);
        written.push(...ev);
      },
    });
    expect(log).toEqual(['update records=true', 'save mark=true pending=1', 'drain 1']);
    expect(written).toMatchObject([{ kind: 'money', companyId: 1, entryKind: 'refund_consult', amount: 1_000_000, note: 'コンサル' }]);
  });

  it('PT9: 保存の前に落ちても、古いセーブから読み直せば返金と明細は1回だけ', async () => {
    const save = v2Save();
    const step: UpgradeStep = { mark: 'v3Rivals', run: (ctx) => ctx.refund(2, 'rival', 500, 'A社') };
    const written: RecordEvent[] = [];
    // First start: dies while saving, so nothing is written and world.sav stays the old one
    const first = load(save);
    await expect(
      openWorld(first, save, {
        steps: [step],
        save: () => Promise.reject(new Error('落ちた')),
        write: (ev) => written.push(...ev),
      }),
    ).rejects.toThrow();
    expect(written).toEqual([]);
    // Second start from the same old save
    let saved: SimState | undefined;
    const second = load(save);
    await openWorld(second, save, { steps: [step], save: async (s) => void (saved = s.state()), write: (ev) => written.push(...ev) });
    expect(written).toHaveLength(1);
    // Third start from the new save: nothing more
    const third = load(saved!);
    await openWorld(third, saved, { steps: [step], save: async () => {}, write: (ev) => written.push(...ev) });
    expect(written).toHaveLength(1);
    expect(third.playerCompany(2).total.refund).toBe(500);
  });

  it('新しいワールドも保存まで行い、すべての印が立つ', async () => {
    const sim = new Simulation(flat(), undefined, { multi: true });
    let saves = 0;
    await openWorld(sim, undefined, { save: async () => void saves++ });
    expect(saves).toBe(1);
    expect(sim.upgrades.v3Money).toBe(sim.day);
    expect(sim.records.enabled).toBe(true);
  });
});

describe('A4: 起動したときの記録と最後のログイン', () => {
  it('PT-A-28: 更新で出た返金の明細が、つなぎを受け付ける前に MONEY_ENTRY に入る', async () => {
    const save = v2Save();
    const sim = load(save);
    const db = openDatabase(':memory:', SCHEMA);
    const h = HistoryDb.open(db)!;
    h.attach(sim, false);
    const step: UpgradeStep = { mark: 'v3Consult', run: (ctx) => ctx.refund(1, 'consult', 1_000_000, 'コンサル') };
    await openWorld(sim, save, { steps: [step], save: async () => {}, write: (ev) => h.writeRecords(ev) });
    expect(
      db
        .prepare('SELECT WORLD_ID, COMPANY_ID, ENTRY_KIND, AMOUNT, NOTE_TEXT FROM MONEY_ENTRY')
        .all()
        .map((r) => ({ ...r })),
    ).toEqual([{ WORLD_ID: h.worldId, COMPANY_ID: 1, ENTRY_KIND: 'refund_consult', AMOUNT: 1_000_000, NOTE_TEXT: 'コンサル' }]);
    h.close();
    db.close();
  });

  it('利用の記録の全アカウントの最後の接続を渡すので、world.sav に最後のログインがなくても守られる', () => {
    const now = Date.UTC(2027, 0, 2, 3);
    const db = openDatabase(':memory:', SCHEMA);
    const put = db.prepare('INSERT INTO ACCOUNT_USAGE (ACCOUNT_ID, LAST_CONNECTED_AT, PLAY_SEC, CREATED_BY, CREATED_AT, UPDATED_BY, UPDATED_AT) VALUES (?, ?, 0, 0, 0, 0, 0)');
    put.run(1, now - 3 * 86_400_000); // 3 days ago
    put.run(2, now - 30 * 86_400_000); // a month ago
    put.run(3, 0); // signed up, never connected
    const usage = new Usage(db);
    const sim = load(v2Save()); // the home server's save: no last logins yet
    expect(sim.isProtected(1)).toBe(false);
    expect(tellLastLogins(sim, usage, now)).toBe(2);
    expect(sim.realDay).toBe(realDayOf(now));
    expect(sim.isProtected(1)).toBe(true);
    expect(sim.isProtected(2)).toBe(false);
    expect(sim.isProtected(3)).toBe(false);
    // kept in world.sav from then on
    expect(load(JSON.parse(JSON.stringify(sim.state())) as SimState).isProtected(1, realDayOf(now))).toBe(true);
    usage.close();
    db.close();
  });
});
