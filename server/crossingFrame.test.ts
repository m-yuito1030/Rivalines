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
