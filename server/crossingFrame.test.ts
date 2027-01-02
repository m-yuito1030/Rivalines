import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GameMap } from '../src/shared/world/gameMap';
import { Simulation } from '../src/shared/sim/simulation';
import { SEA_LEVEL } from '../src/shared/world/constants';
import { Mirror } from '../src/client/connection/mirror';
import type { ServerMsg } from '../src/shared/protocol';
import { Replicator } from './replicate';
import { Accounts } from './accounts';

type Frame = Extract<ServerMsg, { type: 'frame' }>;

describe('踏切の開閉の通信(frame.xc)', () => {
  it('見えている範囲で変わった踏切だけを送り、見る場所を変えると範囲の中の閉じている踏切を送る', () => {
    const size = 128;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 20));
    const sim = new Simulation(map, undefined, { multi: true });
    const sent: ServerMsg[] = [];
    const repl = new Replicator(sim, new Accounts(join(mkdtempSync(join(tmpdir(), 'acc-')), 'accounts.json')));
    const client = repl.newClient({ readyState: 1, send: (s: string) => sent.push(JSON.parse(s)) } as never, 1, 'p1');
    repl.setView(client, 80, 90, 110, 110);
    const cmap = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 20));
    const csim = new Simulation(cmap, undefined, { multi: true });
    const mirror = new Mirror(cmap, csim);
    const xc = () => {
      sent.length = 0;
      repl.frame([client]);
      const f = sent.find((m): m is Frame => m.type === 'frame')!;
      for (const m of sent) mirror.apply(m);
      return f.xc;
    };
    const X = map.idx(95, 100);
    expect(xc()).toBeUndefined();
    // A train keeps the crossing closed (what Crossings.resync records)
    sim.transit.crossings.closedBy.set(X, new Map([[99, 0]]));
    expect(xc()).toEqual([[X, 1]]);
    expect(csim.transit.crossings.shown.has(X)).toBe(true);
    expect(xc()).toBeUndefined(); // nothing changed
    repl.setView(client, 0, 0, 30, 30); // looking elsewhere
    expect(xc()).toEqual([[X, 0]]);
    repl.setView(client, 80, 90, 110, 110); // back again: the closed one is sent again
    expect(xc()).toEqual([[X, 1]]);
    sim.transit.crossings.closedBy.delete(X);
    expect(xc()).toEqual([[X, 0]]);
    expect(csim.transit.crossings.shown.has(X)).toBe(false);
  });
});

describe('会社ごとの出来事の振り分け(frame.ev と notices)', () => {
  it('つないでいる会社には frame.ev、つないでいない会社には notices に入り、両方には入らない。観戦者には送らない', () => {
    const size = 64;
    const map = new GameMap(size, 1, new Uint8Array(size * size).fill(SEA_LEVEL + 20));
    const sim = new Simulation(map, undefined, { multi: true });
    const sent: ServerMsg[] = [];
    const watched: ServerMsg[] = [];
    const repl = new Replicator(sim, new Accounts(join(mkdtempSync(join(tmpdir(), 'acc-')), 'accounts.json')));
    const client = repl.newClient({ readyState: 1, send: (s: string) => sent.push(JSON.parse(s)) } as never, 1, 'p1');
    const watcher = { ...repl.newClient({ readyState: 1, send: (s: string) => watched.push(JSON.parse(s)) } as never, 1, 'w'), watcher: true };
    repl.setView(client, 0, 0, 30, 30);
    repl.setView(watcher, 0, 0, 30, 30);
    sim.playerCompany(1);
    sim.playerCompany(2);
    const ev = { kind: 'majorRepairDue', tick: 5, target: { kind: 'stop', id: 1 }, due: 3, cost: 10 } as const;
    sim.companyEvents.push(1, ev);
    sim.companyEvents.push(2, ev);
    repl.frame([watcher, client]);
    repl.parkEvents();
    const frames = sent.filter((m): m is Frame => m.type === 'frame');
    expect(frames.at(-1)!.ev).toEqual([ev]);
    expect(watched.some((m) => m.type === 'frame' && m.ev)).toBe(false);
    expect(sim.players.get(1)!.notices).toEqual([]);
    expect(sim.players.get(2)!.notices).toEqual([expect.objectContaining({ kind: 'event', ev })]);
    expect(sim.companyEvents.pendingIds()).toEqual([]);
    sent.length = 0;
    repl.frame([client]);
    expect(sent.find((m): m is Frame => m.type === 'frame')!.ev).toBeUndefined();
  });
});
