// Screenshots of the watch page at 0, 6, 12 and 18 o'clock, to check that everything drawn gets dark at night (the time is fixed with ?hour=).
//   1. npx vite --config tools/perf-watch/vite.config.ts --host 127.0.0.1 --port 5299
//   2. node tools/perf-watch/night.cjs   (PLAYWRIGHT=<path to playwright> PORT=5299 OUT=<folder> WAIT=20)
// Add STREAM=1 for the stream's (softer) night.
const { chromium } = require(process.env.PLAYWRIGHT ?? 'playwright');
const path = require('node:path');
(async () => {
  const out = process.env.OUT ?? '.';
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  p.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 200)));
  for (const hour of [0, 6, 12, 18]) {
    const stream = process.env.STREAM === '1' ? '&stream=1' : '';
    await p.goto(`http://127.0.0.1:${process.env.PORT ?? 5299}/watch.html?hour=${hour}${stream}`);
    // Wait for the map to be drawn
    await p.waitForTimeout(Number(process.env.WAIT ?? 20) * 1000);
    const file = path.join(out, `night-${String(hour).padStart(2, '0')}.png`);
    await p.screenshot({ path: file });
    console.log(file);
  }
  await b.close();
})();
