// Before/after numbers for the 3D ground prototype (design C-sprites 3.1).
//   1. SAV=<copy of a world.sav> npx vite --config tools/ground-3d/vite.config.ts --host 127.0.0.1 --port 5311
//   2. PLAYWRIGHT=<path to playwright> node tools/ground-3d/measure.cjs            (numbers, one JSON line per run)
//      SHOTS=<dir> PLAYWRIGHT=... node tools/ground-3d/measure.cjs               (screenshots of the three places, old / 3D / 3D + asphalt grain)
// The browser has no GPU here (SwiftShader), so the numbers are for comparing the two drawings with each other, not absolute.
const { chromium } = require(process.env.PLAYWRIGHT ?? 'playwright');
const base = `http://127.0.0.1:${process.env.PORT ?? 5311}/tools/ground-3d/bench.html`;
const profiles = [
  { name: 'pc', viewport: { width: 1280, height: 720 }, q: 'res=2' },
  { name: 'phone', viewport: { width: 390, height: 844 }, q: 'res=1.5&low=1' },
];
const run = async (b, viewport, q) => {
  const p = await b.newPage({ viewport });
  p.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 300)));
  p.on('console', (m) => m.type() === 'error' && console.log('console', m.text().slice(0, 300)));
  await p.goto(`${base}?${q}`);
  await p.waitForFunction('window.RESULT', null, { timeout: 600000, polling: 500 });
  return p;
};
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info'] });
  if (process.env.SHOTS) {
    for (const place of ['center', 'coast', 'mountain'])
      for (const [mode, zoom] of [
        [0, 1.5],
        [1, 1.5],
        [2, 1.5],
        [0, 3],
        [1, 3],
      ]) {
        const p = await run(b, { width: 960, height: 600 }, `res=2&zoom=${zoom}&shot=${place}&ground3d=${mode}`);
        await p.waitForTimeout(500);
        await p.screenshot({ path: `${process.env.SHOTS}/${place}-z${zoom}-g${mode}.png` });
        await p.close();
        console.log('shot', place, mode, zoom);
      }
  } else {
    const rounds = Number(process.env.ROUNDS ?? 2);
    for (let r = 0; r < rounds; r++)
      for (const pr of profiles)
        for (const mode of [0, 1, 2]) {
          const p = await run(b, pr.viewport, `${pr.q}&ground3d=${mode}`);
          const res = await p.evaluate(() => window.RESULT);
          console.log(JSON.stringify({ round: r, profile: pr.name, mode, ...res, places: undefined }));
          await p.close();
        }
  }
  await b.close();
})();
