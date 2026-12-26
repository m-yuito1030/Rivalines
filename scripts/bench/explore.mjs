/** One player jumps to places nobody has looked at; how long does another player's command wait? Run it with scripts/bench/run.sh explore */
import { WebSocket } from 'ws';
const [, , label, BASE] = process.argv;
const T = () => performance.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function join(n) {
  const r = await (await fetch(BASE + '/api/register', { method: 'POST', body: JSON.stringify({ name: n + (Date.now() % 1e6), password: 'botpass12' }) })).json();
  const ws = new WebSocket(`${BASE.replace('http', 'ws')}/ws?token=${r.token}`);
  const h = { chunk: null, wait: new Map() };
  let q = 0;
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (m.type === 'chunk' && h.chunk) {
      h.chunk();
      h.chunk = null;
    }
    if (m.type === 'res') {
      h.wait.get(m.req)?.();
      h.wait.delete(m.req);
    }
  });
  await new Promise((a) => ws.on('open', a));
  return {
    view: (x, y) =>
      new Promise((res) => {
        h.chunk = res;
        ws.send(JSON.stringify({ type: 'view', x0: x - 40, y0: y - 40, x1: x + 40, y1: y + 40 }));
      }),
    ping: () =>
      new Promise((res) => {
        h.wait.set(++q, res);
        ws.send(JSON.stringify({ type: 'cmd', req: q, cmd: { t: 'routeSet', routeId: 1, patch: {} } }));
      }),
  };
}
const a = await join('mover'),
  b = await join('other');
await a.view(32000, 32000);
await b.view(32000, 32000);
await sleep(3000);
let on = true,
  worst = 0;
const base = [];
let jumping = false;
const prober = (async () => {
  while (on) {
    const t = T();
    await b.ping();
    const d = T() - t;
    if (jumping) worst = Math.max(worst, d);
    else base.push(d);
    await sleep(100);
  }
})();
await sleep(3000);
const hops = [];
for (let k = 1; k <= 6; k++) {
  jumping = true;
  worst = 0;
  const t = T();
  await a.view(32000 + k * 3100, 32000 + (k % 3) * 2900);
  const c = T() - t;
  await sleep(1500);
  hops.push([Math.round(c), Math.round(worst)]);
}
on = false;
base.sort((x, y) => x - y);
console.log(JSON.stringify({ label, otherIdleP50: +base[base.length >> 1].toFixed(1), otherIdleMax: Math.round(base.at(-1)), hops_mapMs_otherStallMs: hops }));
process.exit(0);
