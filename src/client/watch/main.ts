/** The watch page: shows the world as it is being played, without logging in. The server decides where the camera looks (server/watch.ts) */
import { Application, Container, Graphics, Text } from 'pixi.js';
import '../ui/theme.css';
import './watch.css';
import { Simulation } from '../../shared/sim/simulation';
import { makeWorldMap } from '../../shared/world/bigTerrain';
import { TIERS, townTier } from '../../shared/world/town';
import { CLIENT_HEIGHT_CHUNKS, LEVEL_PX } from '../../shared/world/constants';
import type { ServerMsg } from '../../shared/protocol';
import { BASE } from '../connection/net';
import { Mirror } from '../connection/mirror';
import { Camera } from '../render/camera';
import { ChunkRenderer } from '../render/chunkRenderer';
import { TransitLayer } from '../render/transitLayer';
import { ConstructionFx } from '../render/constructionFx';
import { loadTreeSprites } from '../render/treeSprites';
import { loadBuildingSprites } from '../render/buildingSprites';
import { loadVehicleSprites } from '../render/vehicleSprites';
import { loadStationSprites } from '../render/stationSprites';
import { loadAirportSprites } from '../render/airportSprites';
import { tintOf } from '../render/dayTint';
import { StopLabels } from '../app/stopLabels';
import { $ } from '../app/dom';
import { initI18n, lang, tr } from '../i18n';

type Watch = Extract<ServerMsg, { type: 'watch' }>;

await initI18n();
/** `?stream=1`: the picture sent to a video stream. No buttons, and an address to come and play instead */
const stream = new URLSearchParams(location.search).get('stream') === '1';
document.body.classList.toggle('stream', stream);
document.title = `Rivalines – ${tr('いまのプレイ画面')}`;
$('nowTitle').textContent = tr('いまのプレイ画面');
$('whoTitle').textContent = tr('見る会社');
$('barNote').textContent = stream
  ? tr('Rivalines はブラウザで無料で遊べます → {url}', { url: location.host })
  : tr('見るだけのページです。ログインすると、自分の会社を作って遊べます');
const play = $<HTMLAnchorElement>('play');
play.textContent = tr('ゲームを始める');
// With the entrance (/live/ or /next/) you log in one level up; a single-world setup has its login form on the game page
play.href = BASE === '/' ? './' : '../';
const who = $('who');
const small = window.matchMedia('(max-width: 700px)').matches;
const setFolded = (on: boolean) => {
  who.classList.toggle('folded', on);
  $('whoToggle').textContent = on ? '□' : '_';
  $('whoToggle').setAttribute('aria-expanded', String(!on));
};
setFolded(small);
$('whoToggle').addEventListener('click', () => setFolded(!who.classList.contains('folded')));

const say = (text: string) => {
  $('msg').hidden = !text;
  $('msg').querySelector('p')!.textContent = text;
};
say(tr('サーバーに接続中…'));

/** Draw the world and return the function that takes the server's messages */
async function startView(init: Extract<ServerMsg, { type: 'watchinit' }>, pickCompany: (id: number | null) => void): Promise<(m: ServerMsg) => void> {
  await Promise.all([loadBuildingSprites(), loadTreeSprites(), loadVehicleSprites(), loadStationSprites(), loadAirportSprites()]);
  const map = makeWorldMap(init.world.size, init.world.seed);
  map.maxHeightChunks = CLIENT_HEIGHT_CHUNKS;
  const sim = new Simulation(
    map,
    { tick: 0, speed: 1, rng: 1, towns: [], transit: { nextId: 1, delivered: 0, transfers: 0, stops: [], routes: [], vehicles: [] }, rivals: [] },
    { multi: true },
  );
  const mirror = new Mirror(map, sim);
  const app = new Application();
  await app.init({ resizeTo: window, background: '#0b1a2b', antialias: false, autoDensity: true, resolution: Math.min(window.devicePixelRatio || 1, 1.5) });
  $('game').append(app.canvas);
  if (stream) app.ticker.maxFPS = 30; // the video is 30 frames a second

  const chunks = new ChunkRenderer(map, { lowMem: small, renderer: app.renderer });
  map.onTouch = (x, y) => chunks.markDirty(x, y);
  const world = new Container();
  world.addChild(chunks.container);
  const tint = new Graphics();
  tint.blendMode = 'multiply';
  const labels = new Container();
  app.stage.addChild(world, tint, labels);
  const transitLayer = new TransitLayer(map, sim.transit, app.renderer);
  // For tools/perf-watch: lets a measuring script read the drawing times
  (window as unknown as { __perf?: unknown }).__perf = transitLayer.perf;
  const construction = new ConstructionFx(map);
  world.addChild(transitLayer.g, construction.g);
  // The camera follows by itself; the visitor may only zoom
  const camera = new Camera(world, app.canvas, map.size);
  camera.leftPans = false;
  camera.zoom = small ? 1.2 : 1.5;
  const stopLabels = new StopLabels(labels, sim.transit, map, document.createElement('input'));
  const townTexts = new Map<number, Text>();

  let state: Watch | null = null;
  /** Cut straight to the next spot (instead of gliding) when the camera changes what it looks at */
  let cut = true;
  let shown = '';
  let tinted = '';

  const caption = (s: Watch) => {
    const company = s.companies.find((c) => c.id === s.shot.company);
    $('nowColor').hidden = !company;
    if (company) $('nowColor').style.background = `#${company.color.toString(16).padStart(6, '0')}`;
    $('nowName').querySelector('b')!.textContent = company?.name ?? s.shot.town ?? '';
    $('nowSub').textContent = s.shot.route ? tr('「{name}」を追いかけています', { name: s.shot.route }) : '';
    $('nowState').textContent = s.players > 0 ? tr('いま{n}人がプレイ中です', { n: s.players }) : tr('いまはコンピューターの会社が動いています');
  };

  const list = (s: Watch) => {
    // Rebuild only when something visible changes, so that a button is not replaced while it is being clicked
    const key = JSON.stringify([s.pick, s.companies.map((c) => [c.id, c.name, c.color, c.online])]);
    if (key === shown) return;
    shown = key;
    who.hidden = false;
    const row = (id: number | null, name: string, note: string, color: number | null) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.classList.toggle('on', s.pick === id);
      if (color !== null) {
        const i = document.createElement('i');
        i.style.background = `#${color.toString(16).padStart(6, '0')}`;
        b.append(i);
      }
      const n = document.createElement('span');
      n.textContent = name;
      const m = document.createElement('small');
      m.textContent = note;
      b.append(n, m);
      b.addEventListener('click', () => {
        pickCompany(id);
        if (small) setFolded(true);
      });
      return b;
    };
    $('whoList').replaceChildren(
      row(null, tr('おまかせ'), '', null),
      ...s.companies.map((c) => row(c.id, c.name, c.ai ? tr('コンピューター') : c.online ? tr('プレイ中') : tr('お休み中'), c.color)),
    );
  };

  app.ticker.add((t) => {
    sim.transit.smoothMirror();
    if (state) {
      const v = state.shot.vehicle === null ? undefined : sim.transit.vehicles.find((x) => x.id === state!.shot.vehicle);
      const p = v ? (v.mode === 'air' ? sim.transit.planePos(v) : sim.transit.position(v)) : state.shot;
      const w = Camera.tileToWorld(p.x + 0.5, p.y + 0.5);
      const lift = map.inBounds(Math.floor(p.x), Math.floor(p.y)) ? map.levelAt(Math.floor(p.x), Math.floor(p.y)) * LEVEL_PX : 0;
      const k = cut ? 1 : Math.min(1, t.deltaMS / 120);
      camera.x += (w.x - camera.x) * k;
      camera.y += (w.y - lift - camera.y) * k;
      cut = false;
    }
    const view = camera.update(0);
    chunks.update(view);
    const { width, height } = app.screen;
    const d = sim.date;
    // Redraw the overlay only when it changes
    const color = tintOf(d.hour + d.minute / 60);
    const look = `${color}:${width}:${height}`;
    if (look !== tinted) {
      tinted = look;
      tint.clear().rect(0, 0, width, height).fill(color);
    }
    transitLayer.draw(view, new Set());
    construction.draw(view, performance.now());
    for (const town of map.towns) {
      const wp = Camera.tileToWorld(town.x, town.y);
      const x = (wp.x - camera.x) * camera.zoom + width / 2;
      const y = (wp.y - camera.y) * camera.zoom + height / 2 - 20;
      let label = townTexts.get(town.id);
      const visible = x > -100 && x < width + 100 && y > -50 && y < height + 50;
      if (!visible) {
        if (label) label.visible = false;
        continue;
      }
      if (!label) {
        label = new Text({ text: '', style: { fontSize: 14, fill: 0xffffff, stroke: { color: 0x000000, width: 3 }, fontFamily: 'sans-serif' } });
        label.anchor.set(0.5, 1);
        labels.addChild(label);
        townTexts.set(town.id, label);
      }
      const text = `${town.name} 【${tr(TIERS[townTier(town)].name)}】${town.pop}`;
      if (label.text !== text) label.text = text;
      label.visible = true;
      label.position.set(x, y);
    }
    stopLabels.update(camera, width, height);
  });

  return (m) => {
    if (m.type !== 'watch') return mirror.apply(m);
    const before = state?.shot;
    if (!before || before.vehicle !== m.shot.vehicle || (m.shot.vehicle === null && (before.x !== m.shot.x || before.y !== m.shot.y))) cut = true;
    state = m;
    sim.tick = m.tick;
    say('');
    caption(m);
    list(m);
    const d = sim.date;
    $('wClock').textContent = `${d.year}/${d.month}/${d.day} ${String(d.hour).padStart(2, '0')}:${String(d.minute).padStart(2, '0')}`;
  };
}

/** Reload only once the server answers: during maintenance a reload would land on an error page that never comes back (a stream runs unattended) */
async function reloadWhenUp(): Promise<void> {
  try {
    const r = await fetch(`${BASE}api/status`, { cache: 'no-store' });
    if (r.ok && ((await r.json()) as { watch?: boolean }).watch) return location.reload();
  } catch {
    // not up yet
  }
  setTimeout(() => void reloadWhenUp(), 15_000);
}

function connect(): void {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}${BASE}ws?watch=1${stream ? '&stream=1' : ''}&lang=${lang()}`);
  const waiting: ServerMsg[] = [];
  let take: ((m: ServerMsg) => void) | null = null;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data as string) as ServerMsg;
    if (m.type === 'watchinit') {
      void startView(m, (company) => ws.send(JSON.stringify({ type: 'pick', company }))).then((f) => {
        take = f;
        waiting.splice(0).forEach(f);
      });
    } else if (take) take(m);
    else waiting.push(m);
  };
  ws.onclose = (e) => {
    say(e.code === 4003 ? tr('いまは見ている人が多いため、表示できません。しばらくしてからもう一度お試しください') : tr('接続が切れました。もう一度つなぎ直します…'));
    // Start over from a clean page (the world may have been restarted)
    setTimeout(() => void reloadWhenUp(), e.code === 4003 ? 60_000 : 10_000);
  };
}
connect();
