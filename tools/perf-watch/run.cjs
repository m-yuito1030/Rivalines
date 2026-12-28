// Measures how long the client's drawing takes against a real world, using the watch page (no login).
//   1. npx vite --config tools/perf-watch/vite.config.ts --host 127.0.0.1 --port 5299
//   2. node tools/perf-watch/run.cjs   (PLAYWRIGHT=<path to playwright> SECONDS=60 PORT=5299)
// The times are in ms: average/peak. The browser has no GPU here, so only the JavaScript side is meaningful.
const { chromium } = require(process.env.PLAYWRIGHT ?? 'playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  p.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 200)));
  await p.goto(`http://127.0.0.1:${process.env.PORT ?? 5299}/watch.html`);
  // The first half is warm-up (textures are built on first use); the peaks are cleared before the measured second half
  await p.waitForTimeout((Number(process.env.SECONDS ?? 60) * 1000) / 2);
  await p.evaluate(() => {
    for (const v of Object.values(window.__perf ?? {})) v.peak = 0;
  });
  await p.waitForTimeout((Number(process.env.SECONDS ?? 60) * 1000) / 2);
  const r = await p.evaluate(() => {
    const o = {};
    for (const [k, v] of Object.entries(window.__perf ?? {})) o[k] = { avg: +v.avg.toFixed(2), peak: +v.peak.toFixed(1) };
    return o;
  });
  console.log(JSON.stringify(r));
  await b.close();
})();
