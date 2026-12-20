// Measures what the server sends to a client: bytes per second by message type, the size of the one-time messages, and how
// much of each frame is the same as the previous frame. Uses the watch page (no login).
//   1. npx vite --config tools/perf-watch/vite.config.ts --host 127.0.0.1 --port 5299
//   2. node tools/perf-watch/traffic.cjs   (PLAYWRIGHT=<path to playwright> SECONDS=60 PORT=5299)
const { chromium } = require(process.env.PLAYWRIGHT ?? 'playwright');
const { gzipSync } = require('node:zlib');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  const c = await p.context().newCDPSession(p);
  await c.send('Network.enable');
  const seconds = Number(process.env.SECONDS ?? 60);
  const stat = {};
  const prev = new Map();
  const changed = {};
  let updates = 0;
  let gz = 0;
  let gzFrames = 0;
  let firstAt = null;
  const t0 = Date.now();
  c.on('Network.webSocketFrameReceived', (e) => {
    const d = e.response.payloadData;
    let m;
    try {
      m = JSON.parse(d);
    } catch {
      return;
    }
    firstAt ??= Date.now() - t0;
    const s = (stat[m.type] ??= { n: 0, bytes: 0, max: 0, gzip: 0 });
    s.n++;
    s.bytes += d.length;
    s.max = Math.max(s.max, d.length);
    if (m.type !== 'frame') s.gzip += gzipSync(d).length;
    else if (gzFrames < 20) {
      gz += gzipSync(d).length;
      gzFrames++;
      s.gzip = gz;
    }
    if (m.type === 'frame') {
      for (const v of m.veh) {
        const old = prev.get(v.id);
        if (old) {
          updates++;
          for (const k of Object.keys(v)) if (k !== 'path' && JSON.stringify(old[k]) !== JSON.stringify(v[k])) changed[k] = (changed[k] ?? 0) + 1;
        }
        prev.set(v.id, v);
      }
    }
  });
  await p.goto(`http://127.0.0.1:${process.env.PORT ?? 5299}/watch.html`);
  await p.waitForTimeout(seconds * 1000);
  const kb = (n) => Math.round(n / 1024);
  const out = { seconds, firstMessageMs: firstAt, types: {} };
  for (const [k, v] of Object.entries(stat)) out.types[k] = { messages: v.n, totalKB: kb(v.bytes), maxKB: kb(v.max), ...(k === 'frame' ? { avgKB: +(v.bytes / v.n / 1024).toFixed(1), gzipOfFirst20FramesKB: +(v.gzip / Math.max(1, Math.min(20, v.n)) / 1024).toFixed(1), perSecondKB: kb(v.bytes / seconds) } : { gzipKB: kb(v.gzip) }) };
  out.frameVehicleFieldsChangedPercent = Object.fromEntries(Object.entries(changed).map(([k, n]) => [k, Math.round((n * 100) / Math.max(1, updates))]).sort((a, b) => b[1] - a[1]).slice(0, 8));
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
