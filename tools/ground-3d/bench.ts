// Measures the ground drawing on a copy of a world, at three places (the town centre, the coast, the mountains), with the old drawing
// or the 3D prototype (?ground3d=1). Run by tools/ground-3d/measure.cjs; the result is left in window.RESULT.
//   ?res=2        fixed chunk resolution (ChunkRenderer's `resolution`), so the before and after are drawn at the same scale
//   ?low=1        the phone settings (lowMem)
//   ?zoom=1.5     screen zoom       ?pan=6  seconds of panning at each place
//   ?shot=center  only go to one place and stop (for screenshots)
//   ?micro=1      (open with ground3d=1) draw the three places with the old drawing, 3D, 3D + grain in turn on this page, without showing them,
//                 so the three are measured under the same machine load. Each update() stands for one frame's chunk work
import { Application, Container } from 'pixi.js';
import { applyLayers, decodeSave } from '../../src/shared/save/serialize';
import { makeWorldMap } from '../../src/shared/world/bigTerrain';
import { Simulation } from '../../src/shared/sim/simulation';
import { CLIENT_HEIGHT_CHUNKS, LEVEL_PX } from '../../src/shared/world/constants';
import type { GameMap } from '../../src/shared/world/gameMap';
import { ChunkRenderer, type View } from '../../src/client/render/chunkRenderer';
import { loadBuildingSprites } from '../../src/client/render/buildingSprites';
import { loadTreeSprites } from '../../src/client/render/treeSprites';
import { loadAirportSprites } from '../../src/client/render/airportSprites';
import { composedBytes, groundAtlasBytes, groundSpritesReady, loadGroundSprites, setGround3dMode } from '../../src/client/render/groundSprites';

const q = new URLSearchParams(location.search);
const RES = Number(q.get('res') ?? 2);
const LOW = q.get('low') === '1';
const ZOOM = Number(q.get('zoom') ?? 1.5);
const PAN_S = Number(q.get('pan') ?? 6);
const SHOT = q.get('shot');

const d = await decodeSave(new Uint8Array(await (await fetch('/world.sav')).arrayBuffer()));
const map = makeWorldMap(d.header.size, d.header.seed);
map.maxHeightChunks = CLIENT_HEIGHT_CHUNKS;
applyLayers(map, d);
new Simulation(map, d.header.sim, { multi: true, industry: true });
await Promise.all([loadBuildingSprites(), loadTreeSprites(), loadAirportSprites(), loadGroundSprites()]);

/** The three places: the biggest town, the biggest town by the sea, the highest town */
function places(m: GameMap): Record<string, { x: number; y: number }> {
  const towns = [...m.towns].sort((a, b) => b.pop - a.pop);
  const nearWater = (x: number, y: number) => {
    for (let dy = -10; dy <= 10; dy += 2) for (let dx = -10; dx <= 10; dx += 2) if (m.inBounds(x + dx, y + dy) && m.levelAt(x + dx, y + dy) === 0) return true;
    return false;
  };
  const coast = towns.find((t) => nearWater(t.x, t.y)) ?? towns[1];
  // The town with the most high ground around it (not the biggest town, which is measured already)
  const height = (x: number, y: number) => {
    let n = 0;
    for (let dy = -12; dy <= 12; dy += 3) for (let dx = -12; dx <= 12; dx += 3) n += m.inBounds(x + dx, y + dy) ? m.levelAt(x + dx, y + dy) : 0;
    return n;
  };
  const mountain = towns.slice(1).sort((a, b) => height(b.x, b.y) - height(a.x, a.y))[0] ?? towns[0];
  const at = (t: { x: number; y: number }) => ({ x: t.x, y: t.y });
  return { center: at(towns[0]), coast: at(coast), mountain: at(mountain) };
}
const spots = places(map);

if (q.get('micro') === '1') {
  const W = Number(q.get('w') ?? 1280) / ZOOM;
  const H = Number(q.get('h') ?? 720) / ZOOM;
  const out: Record<string, unknown>[] = [];
  for (let round = 0; round < Number(q.get('rounds') ?? 2); round++)
    for (const [name, p] of Object.entries(spots)) {
      // the three drawings of one place one after another, so they meet the same machine load
      for (const mode of [0, 1, 2]) {
        setGround3dMode(mode);
        const r = new ChunkRenderer(map, { lowMem: LOW, resolution: RES });
        const x = (p.x - p.y) * 32;
        const y = (p.x + p.y) * 16 + 16 - map.levelAt(p.x, p.y) * LEVEL_PX;
        const v: View = { left: x - W / 2, right: x + W / 2, top: y - H / 2, bottom: y + H / 2, zoom: ZOOM };
        let long33 = 0;
        let long100 = 0;
        let maxMs = 0;
        const t0 = performance.now();
        for (let n = 0; n < 100000; n++) {
          const a = performance.now();
          r.update(v);
          const ms = performance.now() - a;
          if (ms > 33) long33++;
          if (ms > 100) long100++;
          maxMs = Math.max(maxMs, ms);
          if (r.pendingCount === 0 && n > 0) break;
          await new Promise((ok) => setTimeout(ok, 0));
        }
        out.push({ round, mode, place: name, chunks: r.chunksVisible, fillMs: Math.round(performance.now() - t0), chunkMeanMs: +r.drawStat.mean.toFixed(1), chunkMaxMs: +r.drawStat.max.toFixed(1), long33, long100, maxUpdateMs: +maxMs.toFixed(1), cacheMB: +r.cacheMB.toFixed(1) });
        console.log(JSON.stringify(out[out.length - 1]));
        r.container.destroy({ children: true, texture: true, textureSource: true });
      }
    }
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  (window as unknown as { RESULT: unknown }).RESULT = { runs: out, atlasMB: +(groundAtlasBytes() / 1048576).toFixed(2), composedMB: +(composedBytes() / 1048576).toFixed(2), heapMB: mem ? +(mem.usedJSHeapSize / 1048576).toFixed(1) : null };
  await new Promise(() => {}); // the page stops here
}

const app = new Application();
await app.init({ resizeTo: window, background: '#0b1a2b', antialias: false, autoDensity: true, resolution: 1 });
document.body.append(app.canvas);
const chunks = new ChunkRenderer(map, { lowMem: LOW, renderer: app.renderer, resolution: RES > 0 ? RES : undefined });
const world = new Container();
world.addChild(chunks.container);
app.stage.addChild(world);

let cx = 0;
let cy = 0;
const aim = (p: { x: number; y: number }) => {
  cx = (p.x - p.y) * 32;
  cy = (p.x + p.y) * 16 + 16 - map.levelAt(p.x, p.y) * LEVEL_PX;
};
const viewNow = (): View => {
  const w = app.screen.width / ZOOM;
  const h = app.screen.height / ZOOM;
  return { left: cx - w / 2, right: cx + w / 2, top: cy - h / 2, bottom: cy + h / 2, zoom: ZOOM };
};

interface Phase {
  name: string;
  fillMs: number;
  frames: number;
  long33: number;
  long100: number;
  maxFrameMs: number;
}
const phases: Phase[] = [];
let phase: Phase | null = null;
let panUntil = 0;
let filled = false;
const order = SHOT ? [SHOT] : ['center', 'coast', 'mountain'];
let next = 0;
let t0 = performance.now();
let fillsBefore = 0;

const start = () => {
  const name = order[next++];
  aim(spots[name]);
  phase = { name, fillMs: -1, frames: 0, long33: 0, long100: 0, maxFrameMs: 0 };
  phases.push(phase);
  filled = false;
  fillsBefore = chunks.fillStat.count;
  t0 = performance.now();
};
start();

app.ticker.add((t) => {
  const ms = t.elapsedMS;
  const view = viewNow();
  chunks.update(view);
  world.scale.set(ZOOM);
  world.position.set(app.screen.width / 2 - cx * ZOOM, app.screen.height / 2 - cy * ZOOM);
  if (!phase) return;
  if (!filled) {
    if (chunks.pendingCount === 0 && chunks.fillStat.count > fillsBefore) {
      filled = true;
      phase.fillMs = chunks.fillStat.last;
      panUntil = performance.now() + PAN_S * 1000;
      if (SHOT) return void done();
    } else if (performance.now() - t0 > 120_000) return void done();
    return;
  }
  // Panning: a steady drag to the lower right, as a player looking around (new chunks come in at the edge)
  phase.frames++;
  if (ms > 33) phase.long33++;
  if (ms > 100) phase.long100++;
  phase.maxFrameMs = Math.max(phase.maxFrameMs, ms);
  cx += 240 * (ms / 1000);
  cy += 120 * (ms / 1000);
  if (performance.now() >= panUntil) {
    if (next < order.length) start();
    else done();
  }
});

function done(): void {
  phase = null;
  // Stop drawing, so a screenshot is taken at once (without a GPU a frame can take seconds)
  app.ticker.stop();
  app.render();
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  (window as unknown as { RESULT: unknown }).RESULT = {
    ground3d: groundSpritesReady(),
    res: RES,
    low: LOW,
    zoom: ZOOM,
    phases,
    chunkDraw: { count: chunks.drawStat.count, meanMs: +chunks.drawStat.mean.toFixed(2), maxMs: +chunks.drawStat.max.toFixed(1) },
    cacheMB: +chunks.cacheMB.toFixed(1),
    atlasMB: groundSpritesReady() ? +(groundAtlasBytes() / 1048576).toFixed(2) : 0,
    composedMB: +(composedBytes() / 1048576).toFixed(2),
    heapMB: mem ? +(mem.usedJSHeapSize / 1048576).toFixed(1) : null,
    places: spots,
  };
}
