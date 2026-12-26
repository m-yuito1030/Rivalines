/** Ordinary response times: N players build and look around on a small world whose towns already exist. Run it with scripts/bench/run.sh steady */
import { WebSocket } from 'ws';
const [, , label, BASE, n] = process.argv;
const N = +n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = () => performance.now();
process.on('unhandledRejection', (e) => {
  console.error('REJ', e);
  process.exit(1);
});
const cmdMs = [],
  buildMs = [],
  chunkMs = [],
  joinMs = [],
  fails = {},
  bytes = {};
let count = false;
const errs = (k, r) => {
  if (!r.ok) fails[k + ':' + (r.msg ?? '').slice(0, 40)] = (fails[k + ':' + (r.msg ?? '').slice(0, 40)] ?? 0) + 1;
};
async function bot(i) {
  const r = await (await fetch(BASE + '/api/register', { method: 'POST', body: JSON.stringify({ name: `b${i}x${Date.now() % 1e6}`, password: 'botpass12' }) })).json();
  if (!r.token) throw new Error('register: ' + JSON.stringify(r));
  const ws = new WebSocket(`${BASE.replace('http', 'ws')}/ws?token=${r.token}`);
  let req = 0;
  const wait = new Map();
  let onChunk = null;
  const t0 = T();
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (count) bytes[m.type] = (bytes[m.type] ?? 0) + d.length;
    if (m.type === 'res') {
      wait.get(m.req)?.(m.res);
      wait.delete(m.req);
    }
    if (m.type === 'chunk' && onChunk) {
      const f = onChunk;
      onChunk = null;
      f();
    }
  });
  await new Promise((a, b) => {
    ws.on('open', a);
    ws.on('error', b);
  });
  const cmd = (c) =>
    new Promise((res, rej) => {
      const q = ++req;
      wait.set(q, res);
      setTimeout(() => wait.has(q) && rej(new Error('timeout ' + c.t)), 30000).unref();
      ws.send(JSON.stringify({ type: 'cmd', req: q, cmd: c }));
    });
  const view = (x, y, chunk) =>
    new Promise((res) => {
      if (chunk) {
        const f = () => res(true);
        onChunk = f;
        setTimeout(() => {
          if (onChunk === f) onChunk = null;
          res(false);
        }, 10000).unref();
      }
      ws.send(JSON.stringify({ type: 'view', x0: x - 40, y0: y - 40, x1: x + 40, y1: y + 40 }));
      if (!chunk) res(true);
    });
  let ox = 300 + (i % 8) * 450,
    oy = 300 + Math.floor(i / 8) * 450,
    veh = 0,
    rt = { ok: false };
  await view(ox, oy, true);
  joinMs.push(T() - t0);
  for (let tr = 0; tr < 12 && !rt.ok; tr++, ox += 37, oy += 23) {
    await sleep(700);
    if (!(await cmd({ t: 'build', tool: 'road', a: { x: ox, y: oy }, b: { x: ox + 30, y: oy } })).ok) continue;
    const a = await cmd({ t: 'ensureStop', x: ox + 2, y: oy, kind: 'road' }),
      b = await cmd({ t: 'ensureStop', x: ox + 28, y: oy, kind: 'road' });
    if (!a.ok || !b.ok) continue;
    if (!(await cmd({ t: 'place', tool: 'depot', x: ox + 5, y: oy })).ok) continue;
    rt = await cmd({ t: 'routeCreate', stops: [a.id, b.id] });
    if (rt.ok) break;
  }
  errs('route', rt);
  if (rt.ok)
    for (let k = 0; k < 3; k++) {
      const v = await cmd({ t: 'buyVehicle', routeId: rt.id, modelId: 'bus-s', cars: 1 });
      errs('buy', v);
      if (v.ok) veh++;
    }
  return { ws, cmd, view, ox, oy, i, veh, rt: rt.id };
}
const bots = [];
for (let i = 0; i < N; i++) {
  const t = T();
  bots.push(await bot(i));
}
console.error('setup done s', Math.round(T() / 1000));
console.error('fails', JSON.stringify(fails));
{
  const ok = bots.filter((b) => b.veh > 0);
  for (const b of bots) if (!b.veh) b.ws.close();
  bots.length = 0;
  bots.push(...ok);
}
const ACTIVE = bots.length;
await sleep(5000);
const wire0 = bots.reduce((s, b) => s + b.ws._socket.bytesRead, 0);
count = true;
const tm = T();
const DUR = 40000;
const loops = [];
const pc = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(1) : null;
};
const sampler = setInterval(async () => {
  try {
    loops.push((await (await fetch(BASE + '/api/status')).json()).perf);
  } catch {}
}, 2000);
await Promise.all(
  bots.map(async (b) => {
    let k = 0;
    await sleep((b.i * 97) % 1500);
    while (T() - tm < DUR) {
      let t = T();
      errs('rename', await b.cmd({ t: 'routeSet', routeId: b.rt, patch: { name: 'r' + k } }));
      cmdMs.push(T() - t);
      await sleep(300 + Math.random() * 200);
      t = T();
      const r = await b.cmd({ t: 'build', tool: 'road', a: { x: b.ox + (k % 28), y: b.oy + 1 }, b: { x: b.ox + (k % 28), y: b.oy + 3 } });
      if (r.ok) buildMs.push(T() - t);
      else errs('build', r);
      await sleep(300 + Math.random() * 200);
      if (k % 4 === 0) {
        t = T();
        if (await b.view(200 + ((b.ox + 700 + k * 150) % 3600), 200 + ((b.oy + 1300 + k * 90) % 3600), true)) chunkMs.push(T() - t);
        else fails.chunk = (fails.chunk ?? 0) + 1;
        await sleep(300);
        await b.view(b.ox, b.oy, false);
      }
      await sleep(300);
      k++;
    }
  }),
);
clearInterval(sampler);
const sec = (T() - tm) / 1000;
const wire = bots.reduce((s, b) => s + b.ws._socket.bytesRead, 0) - wire0;
const st = (a) => ({ n: a.length, p50: pc(a, 0.5), p95: pc(a, 0.95), max: pc(a, 1) });
const raw = Object.fromEntries(Object.entries(bytes).map(([k, v]) => [k, +(v / 1024 / sec / ACTIVE).toFixed(2)]));
console.log(
  JSON.stringify({
    label,
    N: ACTIVE,
    veh: bots.reduce((s, b) => s + b.veh, 0),
    join: st(joinMs),
    cmd: st(cmdMs),
    build: st(buildMs),
    chunk: st(chunkMs),
    loopP50: pc(
      loops.map((l) => l.loopMs),
      0.5,
    ),
    loopMax: pc(
      loops.map((l) => l.loopMs),
      1,
    ),
    simP50: pc(
      loops.map((l) => l.simMs),
      0.5,
    ),
    replP50: pc(
      loops.map((l) => l.replMs),
      0.5,
    ),
    throttled: loops.filter((l) => l.throttled).length,
    wireKBsPerPlayer: +(wire / 1024 / sec / ACTIVE).toFixed(2),
    rawKBs: raw,
    fails,
  }),
);
process.exit(0);
