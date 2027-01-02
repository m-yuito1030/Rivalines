import { initManual } from './ui/manual';
import { StopLabels } from './app/stopLabels';
import { initMusic } from './audio/musicUi';
import { startIcons } from './ui/icons';
import './ui/icons.css';
import { BACKGROUND, Daylight, addUnderground, mapGround, tintOf } from './render/dayTint';
import { $, isTouch } from './app/dom';
import { initAuth } from './app/auth';
import { initI18n, locale, tr } from './i18n';
import { Toast } from './app/toast';
import { StationPicker } from './app/stationPicker';
import { CenterPicker } from './app/centerPicker';
import { BulldozeOptions } from './app/bulldozeOptions';
import { MoneyFloat, type ToScreen } from './app/moneyFloat';
import { PaxBadges } from './app/paxBadges';
import { DelayBadges } from './app/delayBadges';
import { bulldozeTargets, clickTarget } from './app/bulldozeTargets';
import { confirmDialog } from './ui/confirm';
import { FacilityPicker } from './app/facilityPicker';
import { AirportPicker } from './app/airportPicker';
import { BusStopPicker } from './app/busStopPicker';
import { BottomBar } from './app/bottomBar';
import { keepInstallPrompt, openInstallGuide } from './app/installGuide';
import { toolForKey } from './app/toolGroups';
import { SettingsMenu } from './app/settingsMenu';
import { PlayersWindow } from './app/playersWindow';
import { Sheet } from './app/sheet';
import { Windows, type ShellWindow } from './ui/shell/windows';
import { navigate, setNavigator } from './ui/shell/navigate';
import { initNotices, notifyEvent } from './ui/shell/notice';
import { CompanyNotices } from './ui/companyNotices';
import { registerMapToggle, registerOtherItem, restoreMapToggles, switchMapToggle, type MapToggle, type OtherItem } from './ui/shell/registry';
import { stripIcons } from './ui/icons';
import { registerCrossingEventTexts } from './ui/crossingEvents';
import './ui/shell/shell.css';
import { Application, Container, Text } from 'pixi.js';
import { Simulation, TICKS_PER_DAY } from '../shared/sim/simulation';
import { net } from './connection/net';
import { Mirror } from './connection/mirror';
import { Camera } from './render/camera';
import { pickTile } from './render/pickTile';
import { ChunkRenderer, lodForZoom } from './render/chunkRenderer';
import { ground3dMode, loadGroundSprites } from './render/groundSprites';
import { Minimap } from './ui/minimap';
import { ToolController, type Tool } from './ui/tools';
import type { Cmd, CmdResult, PlaceTool } from '../shared/protocol';
import { type FacilityType, planFacility, placeFacility } from '../shared/world/facilities';
import { RoutePanel } from './ui/routePanel';
import { loadTreeSprites } from './render/treeSprites';
import { loadBuildingSprites } from './render/buildingSprites';
import { loadStationSprites } from './render/stationSprites';
import { loadAirportSprites } from './render/airportSprites';
import { loadVehicleSprites } from './render/vehicleSprites';
import { StatsPanel } from './ui/statsPanel';
import { AnalysisPanel } from './ui/analysisPanel';
import { ForSalePanel } from './ui/forSalePanel';
import { AdvicePanel } from './ui/advicePanel';
import { ForSaleLabels } from './app/forSaleLabels';
import { IndustryLabels } from './app/industryLabels';
import { IndustrySites } from './render/industrySprites';
import { FinancePanel } from './ui/financePanel';
import { RankingPanel } from './ui/rankingPanel';
import { DiagramPanel } from './ui/diagramPanel';
import { ListPanel } from './ui/listPanel';
import type { CompanyRow } from '../shared/sim/economy/ranking';
import { WEATHER_ICON, WEATHER_NAME, eventsToday, isHoliday, weatherOf } from '../shared/sim/world/events';
import { START_TOD, DAY_TICKS } from '../shared/sim/network/transit';
import { CAT_LABEL, yen } from '../shared/sim/economy/economy';
import { ratingName } from '../shared/sim/economy/rating';
import { InfoPanel, type Selection, findSelection } from './ui/infoPanel';
import { findVehicle } from './ui/vehicleSelect';
import { TransitLayer } from './render/transitLayer';
import { FRAME_BUDGET, LongFrames } from './render/frameBudget';
import { ChatPanel } from './ui/chatPanel';
import { GovPanel } from './ui/govPanel';
import { initReleaseNews } from './ui/releaseNews';
import { NewsPanel } from './ui/newsPanel';
import { TownNewsPanel } from './ui/townNews';
import { FirstGuide } from './ui/guide';
import { nearStop } from './ui/nearStop';
import { ConstructionFx } from './render/constructionFx';
import { UndergroundView } from './render/undergroundView';
import { SEA_LEVEL } from '../shared/world/constants';
import { TIERS, townTier } from '../shared/world/town';
import { placeAirport } from '../shared/world/airports';
import type { GameMap } from '../shared/world/gameMap';
// The theme goes last, so that it decides the look over the layout style sheets
import './ui/theme.css';

// The browser offers its install prompt soon after the page opens: keep it for the steps of "Add to Home Screen"
keepInstallPrompt();
await initI18n();
startIcons(document.body);
const toggleMusic = initMusic();
initAuth(startGame);

const pad = (n: number) => String(n).padStart(2, '0');

async function startGame(map: GameMap, sim: Simulation, mirror: Mirror, startAt: { x: number; y: number }, cam?: { x: number; y: number; zoom: number }): Promise<void> {
  await loadBuildingSprites();
  await loadTreeSprites();
  await loadVehicleSprites();
  await loadStationSprites();
  await loadAirportSprites();
  await loadGroundSprites(); // only with ?ground3d (3D ground prototype)
  const app = new Application();
  await app.init({ resizeTo: window, background: BACKGROUND, antialias: false, autoDensity: true, resolution: Math.min(window.devicePixelRatio || 1, 2) });
  $('game').append(app.canvas);

  const chunks = new ChunkRenderer(map, { lowMem: isTouch, renderer: app.renderer });
  map.onTouch = (x, y) => chunks.markDirty(x, y);
  const worldRoot = new Container();
  // The ground of the map, tinted by the time of day as one (see Daylight)
  const dayGround = mapGround(chunks.container);
  worldRoot.addChild(dayGround);
  app.stage.addChild(worldRoot);
  const labels = new Container();
  app.stage.addChild(labels);

  const camera = new Camera(worldRoot, app.canvas, map.size);
  if (cam) {
    camera.x = cam.x;
    camera.y = cam.y;
    camera.zoom = cam.zoom;
  } else {
    camera.centerOnTile(startAt.x, startAt.y);
    camera.zoom = 0.7;
  }

  const pick = (sx: number, sy: number) => {
    const w = camera.screenToWorld(sx, sy);
    return pickTile(map, w.x, w.y);
  };

  const transit = sim.transit;
  const transitLayer = new TransitLayer(map, transit, app.renderer);
  worldRoot.addChild(transitLayer.g);
  const constructionFx = new ConstructionFx(map);
  worldRoot.addChild(constructionFx.g);

  let setToolRef: (t: Tool) => void = () => {};
  const panel = new RoutePanel(
    $('routes'),
    transit,
    () => sim.tick,
    () => setToolRef('route'),
    () => setToolRef('pan'),
    () => sim.company,
    (msg, error) => toast.show(msg, error),
  );
  const facOcc = (i: number) => !!transit.stopAtTile(i % map.size, Math.floor(i / map.size)) || !!transit.depotAtTile(i % map.size, Math.floor(i / map.size));
  const stationPicker = new StationPicker();
  const centerPicker = new CenterPicker();
  const bulldozeOptions = new BulldozeOptions();
  const facilityPicker = new FacilityPicker();
  const airportPicker = new AirportPicker();
  const busStopPicker = new BusStopPicker();
  const toast = new Toast();
  /** Send an action to the server and show the result message */
  const run = async (cmd: Cmd): Promise<CmdResult> => {
    // Remember the place so the construction cost (a red minus) can be shown above where it was built
    if (cmd.t === 'place' || cmd.t === 'ensureStop') moneyFloat.setSpendAt(cmd.x + 0.5, cmd.y + 0.5);
    else if (cmd.t === 'build') moneyFloat.setSpendAt((cmd.a.x + cmd.b.x) / 2 + 0.5, (cmd.a.y + cmd.b.y) / 2 + 0.5);
    const r = await net.cmd(cmd);
    if (r.msg) toast.show(r.msg, !r.ok);
    return r;
  };
  const tools = new ToolController(map, camera, app.canvas, pick, (tool, tile) => {
    if (tool === 'route' && panel.inserting) {
      const ins = panel.inserting;
      const mode = transit.routes.get(ins.routeId)?.mode ?? 'road';
      const near = mode === 'road' ? nearStop(transit, tile.x, tile.y, net.id) : undefined;
      if (near) return panel.completeInsert(near.id);
      void run({ t: 'ensureStop', x: tile.x, y: tile.y, kind: mode, under: layer() }).then((r) => {
        if (r.ok && r.id !== undefined) panel.completeInsert(r.id);
      });
    } else if (tool === 'route' && panel.building) {
      const b = panel.building;
      const near = b.kind === 'road' ? nearStop(transit, tile.x, tile.y, net.id) : undefined;
      if (near) {
        if (b.stops[b.stops.length - 1] !== near.id) panel.addToBuild(near.id);
        return;
      }
      void run({ t: 'ensureStop', x: tile.x, y: tile.y, kind: b.kind, under: layer() }).then((r) => {
        if (r.ok && r.id !== undefined && b.stops[b.stops.length - 1] !== r.id) panel.addToBuild(r.id);
      });
    } else if (tool === 'center' || tool === 'subcenter') centerPicker.choose(tile);
    else if (tool === 'station') void run({ t: 'place', tool, x: tile.x, y: tile.y, opts: { ...stationPicker.opts }, join: joinChoice(tile.x, tile.y, false) });
    else if (tool === 'substation')
      void run({ t: 'place', tool, x: tile.x, y: tile.y, opts: { ...stationPicker.opts }, z: stationPicker.depth, join: joinChoice(tile.x, tile.y, true) });
    else if (tool !== 'route' && tool !== 'pan')
      void run({
        t: 'place',
        tool: tool as PlaceTool,
        x: tile.x,
        y: tile.y,
        under: layer(),
        ...(tool === 'stop' ? { stopForm: busStopPicker.form } : {}),
        ...(tool === 'airport' ? { air: { ...airportPicker.sel } } : {}),
        ...(FacilityPicker.choosable(tool) ? { fac: { ...facilityPicker.sel } } : {}),
      });
  });
  // In the underground view (and with the subway's own "Remove" tool) only the underground is demolished: the track, and the stations and depots on it
  const demolishUnder = () => tools.tool === 'subwaydel' || underground.active;
  tools.demolishTarget = (x, y) => clickTarget(map, transit, x, y, net.id, demolishUnder());
  tools.remoteBuild = (tool, a, b) => {
    if ((tool as string) === 'bulldoze' || (tool as string) === 'subwaydel') {
      const under = demolishUnder();
      // A click removes the one thing there, whatever it is; a drag removes the chosen kind in the area
      const one = a.x === b.x && a.y === b.y ? clickTarget(map, transit, a.x, a.y, net.id, under) : undefined;
      if (one === null) return void toast.show(tr('ここには撤去できるものがありません'));
      if (one?.blocked) return void toast.show(one.blocked);
      const kinds = one
        ? one.kinds
        : under
          ? { road: false, rail: false, signal: false, stop: true, depot: true, waypoint: false, span: false, building: false, airport: false, subway: true }
          : bulldozeOptions.kinds();
      const what = one ? (one.confirm ? [one.label] : []) : bulldozeTargets(map, transit, a, b, kinds, net.id, under);
      const go = () => void run({ t: 'bulldoze', a: one?.at ?? a, b: one?.at ?? b, kinds, ...(under ? { under: true } : {}) });
      // If it includes things that involve money or routes (stations, stops, depots, facilities, airports, ...), confirm before running it
      if (what.length === 0) go();
      else void confirmDialog(tr('次のものを撤去します: {parts}', { parts: what.join(tr('、')) }) + '\n' + tr('元に戻せません。よろしいですか？')).then((ok) => ok && go());
    } else if ((tool as string) === 'signalline') void run({ t: 'signalLine', a, b, interval: Number($<HTMLInputElement>('optSigInt').value) || 3, under: layer() });
    else void run({ t: 'build', tool, a, b, ...(tool === 'subway' ? { z: [...tools.subwayZ] as [number, number] } : {}) });
  };
  tools.onMessage = (msg) => toast.show(msg);
  tools.facilityPlanner = (x, y, type) => facilityPicker.plan(map, x, y, type, facOcc);
  tools.airportSel = airportPicker;
  centerPicker.planner = (x, y) => transit.centers.planAdd(x, y, centerPicker.shape, centerPicker.under);
  centerPicker.version = () => `${map.touchVer},${transit.version}`;
  centerPicker.onBuild = (at) =>
    void run({ t: 'buildCenter', x: at.x, y: at.y, shape: { ...centerPicker.shape }, under: centerPicker.under, z: centerPicker.depth }).then((r) => {
      if (r.ok) setTool('pan');
    });
  tools.centerTool = centerPicker;
  /** The nearest station of the company that a new station at (x,y) could be part of, and how close it is */
  const nearStation = (x: number, y: number, under: boolean) => {
    const plan = under
      ? transit.planUnder(x, y, stationPicker.opts, stationPicker.depth)
      : stationPicker.plan(
          map,
          x,
          y,
          (i) =>
            !!(
              transit.stopAtTile(map.xOf(i), map.yOf(i), 'road') ||
              transit.stopAtTile(map.xOf(i), map.yOf(i), 'rail', false) ||
              transit.stopAtTile(map.xOf(i), map.yOf(i), 'air')
            ),
        );
    return { plan, near: plan.ok ? transit.nearStations(plan.info, under, net.id)[0] : undefined };
  };
  /** The station the player wants the new platforms to join: only one that does not touch (a touching one is joined anyway) */
  const joinChoice = (x: number, y: number, under: boolean): number | undefined => {
    const n = nearStation(x, y, under).near;
    return stationPicker.joinNear && n && n.gap > 0 ? n.stop.id : undefined;
  };
  tools.bridgeBlocked = (i) => sim.transit.blocksBridge(i);
  tools.stationPlanner = (x, y) => {
    const under = stationPicker.isUnder;
    const { plan, near } = nearStation(x, y, under);
    stationPicker.setNote(
      !near
        ? ''
        : near.gap === 0
          ? tr('「{name}」に隣り合うので、増築(同じ駅)になります', { name: near.stop.name })
          : stationPicker.joinNear
            ? tr('近くの「{name}」(あと{gap}マス)の一部になります', { name: near.stop.name, gap: near.gap })
            : tr('近くに「{name}」がありますが、新しい駅になります', { name: near.stop.name }),
    );
    return plan;
  };
  const underground = new UndergroundView(map, chunks.container);
  let manualUnderground = false;
  let subwayToolOn = false;
  /** Where a click goes when a tile has track on both: the subway while the player is looking at it, otherwise left to the server (surface first) */
  const layer = (): true | undefined => (underground.mode === 'solid' || manualUnderground ? true : undefined);
  addUnderground(dayGround, underground.backdrop, underground.tracks);
  worldRoot.addChild(tools.overlay);
  // Day and night follow the in-game time sent by the server (there is no switch). The preview of what is being built, the labels and the HUD stay as they are
  const daylight = new Daylight(app.renderer.background, transitLayer, [dayGround, constructionFx.g]);

  const minimap = new Minimap($<HTMLCanvasElement>('minimap'), map, (tx, ty) => camera.centerOnTile(tx, ty));
  let discAt = 0;
  const plan: { id: number; at: number; ver: number; drawn: string; data: { legs: number[][]; stops: number[] } | null } = { id: -1, at: 0, ver: 0, drawn: '', data: null };
  // Show/hide the minimap at the bottom right. A saved choice wins; without one it starts hidden on phones and tablets, where it covers too much of the map
  const savedMap = localStorage.getItem('simulator-minimap');
  let showMap = savedMap === null ? !isTouch : savedMap !== '0';
  const mapEl = $('minimap');
  const mapBtn = $<HTMLInputElement>('optMinimap');
  const applyMap = () => {
    mapEl.style.display = showMap ? '' : 'none';
    mapBtn.checked = showMap;
  };
  applyMap();
  const toggleMap = () => {
    showMap = !showMap;
    localStorage.setItem('simulator-minimap', showMap ? '1' : '0');
    applyMap();
  };
  mapBtn.addEventListener('change', toggleMap);
  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) toggleMap();
  });
  const stats = $('stats');
  // Tile coordinates -> screen coordinates (so the floating money numbers and boarding counts show above vehicles and facilities)
  const toScreen: ToScreen = (tx, ty) => {
    const w = Camera.tileToWorld(tx, ty);
    const W = app.canvas.clientWidth;
    const H = app.canvas.clientHeight;
    const x = (w.x - camera.x) * camera.zoom + W / 2;
    const y = (w.y - camera.y) * camera.zoom + H / 2;
    return x < -80 || y < -80 || x > W + 80 || y > H + 80 ? null : { x, y };
  };
  const moneyFloat = new MoneyFloat($('cash'), yen, toScreen);
  const paxBadges = new PaxBadges(transit, toScreen, () => camera.zoom);
  const delayBadges = new DelayBadges(
    transit,
    toScreen,
    () => camera.zoom,
    (min) => tr('{min}分遅れ', { min }),
  );
  // Money earned by the company's own vehicles and facilities shows as a green plus above whatever earned it
  mirror.onEarn = (kind, id, amount) => {
    if (kind === 'veh') {
      const v = transit.vehicles.find((x) => x.id === id);
      if (!v) return;
      moneyFloat.earn(`v:${id}`, amount, tr(CAT_LABEL[`fare-${v.mode}`] ?? '運賃'), () => {
        const cur = transit.vehicles.find((x) => x.id === id);
        if (!cur) return null;
        const p = transit.position(cur);
        return { x: p.x + 0.5, y: p.y + 0.5 };
      });
    } else {
      const f = map.facilities.find((x) => x.id === id);
      if (f) moneyFloat.earn(`f:${id}`, amount, tr(CAT_LABEL.facility), () => ({ x: f.x0 + f.w / 2, y: f.y0 + f.h / 2 }));
    }
  };
  // The development display (FPS, drawing state, etc.) is normally hidden. It appears with Ctrl+Shift+D, or by adding ?debug=1 to the URL.
  // On a phone, tapping the clock at the top of the screen five times quickly also toggles it. The chosen state is remembered
  const DEBUG_KEY = 'rivalines-debug';
  const setDebug = (on: boolean) => {
    document.body.classList.toggle('debug', on);
    try {
      localStorage.setItem(DEBUG_KEY, on ? '1' : '0');
    } catch {
      /* it works even if saving fails */
    }
  };
  const qDebug = new URLSearchParams(location.search).get('debug');
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(DEBUG_KEY);
  } catch {
    /* it works even if reading fails */
  }
  setDebug(qDebug !== null ? qDebug !== '0' : saved === '1');
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      setDebug(!document.body.classList.contains('debug'));
    }
  });
  let clockTaps: number[] = [];
  // pointerdown, not click: the clock's inner elements are replaced several times a second, and a tap whose target is replaced before the finger lifts gets no click
  $('clock').addEventListener('pointerdown', () => {
    const now = performance.now();
    clockTaps = [...clockTaps.filter((t) => now - t < 2000), now];
    if (clockTaps.length >= 5) {
      clockTaps = [];
      setDebug(!document.body.classList.contains('debug'));
    }
  });
  let mmVersion = 0;
  let mmTime = 0;
  const clock = $('clock');
  let lastEventDay = -1;
  const ratingEl = $('rating');
  ratingEl.addEventListener('click', () => statsPanel.toggle());
  let mouse = { x: 0, y: 0 };
  const track = (e: PointerEvent) => (mouse = { x: e.clientX, y: e.clientY });
  app.canvas.addEventListener('pointermove', track);
  app.canvas.addEventListener('pointerdown', track);

  // Opening and closing the route panel (a bottom sheet on phones)
  const routesEl = $('routes');
  // The route panel starts closed (open it with "Routes" on the bottom bar). On a PC too, so the screen has more room
  const routesWin = {
    get isOpen() {
      return routesEl.classList.contains('open');
    },
    open: () => routesEl.classList.add('open'),
    close: () => routesEl.classList.remove('open'),
  };
  panel.onClose = () => routesWin.close();

  // The bottom bar is made once the windows it opens exist (further down)
  let bar: BottomBar | undefined;
  const syncStopForm = () => {
    tools.stopForm = tools.tool === 'stop' ? { form: busStopPicker.form, onlyValid: busStopPicker.onlyValid } : null;
  };
  busStopPicker.onChange = syncStopForm;
  busStopPicker.onCancel = () => setToolRef?.('pan');
  const setTool = (t: Tool) => {
    tools.setTool(t);
    stationPicker.setVisible(t === 'station' || t === 'substation', t === 'substation');
    facilityPicker.setTool(t);
    centerPicker.setVisible(t === 'center' || t === 'subcenter', t === 'subcenter');
    airportPicker.setVisible(t === 'airport');
    // The bus stop form dialog opens whenever the bus stop tool is chosen (also again by choosing it a second time)
    if (t === 'stop') {
      syncStopForm();
      busStopPicker.open();
    } else {
      if (busStopPicker.isOpen) busStopPicker.close();
      tools.stopForm = null;
    }
    $('signalOpts').hidden = t !== 'signalline';
    // Every subway tool shows the underground (and the how-to panel)
    const subwayTool = t === 'subway' || t === 'subwaydel' || t === 'portal' || t === 'substation' || t === 'subcenter';
    $('subwayOpts').hidden = !subwayTool || t === 'substation' || t === 'subcenter' || t === 'subwaydel';
    subwayToolOn = subwayTool;
    bulldozeOptions.setVisible(t === 'bulldoze' || t === 'subwaydel');
    bar?.highlight(t);
    if (t !== 'route' && (panel.building || panel.inserting)) panel.cancelBuild();
  };
  setToolRef = setTool;
  // Subway depth selectors (depth at the start and at the end of the line)
  const syncSubwayZ = () => {
    tools.subwayZ = [Number($<HTMLSelectElement>('optSubZ0').value) || 1, Number($<HTMLSelectElement>('optSubZ1').value) || 1];
  };
  $('optSubZ0').addEventListener('change', syncSubwayZ);
  $('optSubZ1').addEventListener('change', syncSubwayZ);
  document.querySelectorAll('.optx').forEach((b) => b.addEventListener('click', () => setTool('pan')));
  // A tool chosen on the bottom bar (its small windows, or the phone's sheet and strip)
  const pickTool = (t: Tool, under?: boolean) => {
    if (isTouch) routesWin.close(); // phone: selecting a tool closes the route sheet
    if (under) setUnderground(true); // the signal tools in the subway group work on the underground track
    setTool(t);
  };
  // Underground view on / off: the button first in the subway tools, and PageDown / PageUp
  const setUnderground = (on: boolean) => {
    manualUnderground = on;
    document.querySelectorAll('.ug-btn').forEach((b) => b.classList.toggle('on', on));
  };
  const undergroundButton = () => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ug-btn';
    b.textContent = locale().t('ui.ugBtn');
    b.title = locale().t('ui.ugBtn.title');
    b.classList.toggle('on', manualUnderground);
    b.addEventListener('click', () => setUnderground(!manualUnderground));
    return b;
  };
  // See-through buildings on / off: a map display switch in "More", and C
  const seeThrough: MapToggle = {
    id: 'seeThrough',
    label: () => stripIcons(locale().t('ui.seeBtn')),
    icon: '🏢',
    order: 10,
    get: () => chunks.seeThrough,
    set: (on) => (chunks.seeThrough = transitLayer.seeThrough = on),
  };
  registerMapToggle(seeThrough);
  // The company's vehicles' delays on the map (R-40): the server sends them to this connection only while it is on. A reconnect reloads the page, and the restore below sends it again
  registerMapToggle({
    id: 'delay',
    label: () => tr('車両の遅延'),
    icon: '⏱',
    order: 20,
    get: () => delayBadges.on,
    set: (on) => {
      delayBadges.on = on;
      net.setDelayOverlay(on);
    },
  });
  const toggleSeeThrough = () => switchMapToggle(seeThrough, !chunks.seeThrough);
  // Back to the surface: the button shown only underground, and PageUp. A subway tool keeps the view underground, so it is put away too
  const toSurface = () => {
    setUnderground(false);
    if (subwayToolOn) setTool('pan');
  };
  $('surfaceBtn').addEventListener('click', toSurface);
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'PageDown') setUnderground(true);
    else if (e.key === 'PageUp') toSurface();
    else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) toggleSeeThrough();
  });
  // The tools' keys are listed in toolGroups.ts (TOOL_KEYS)
  const OPTION_WINDOWS = ['stationOpts', 'facilityOpts', 'centerOpts', 'airportOpts', 'bulldozeOpts', 'signalOpts', 'subwayOpts'];
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'enter' && panel.building) panel.finishBuild();
    else if (k === 'escape') {
      // A full-screen window closes by itself; otherwise the tool's options first, then the small windows from the top, then back to moving
      if (document.querySelector('[id$="-modal"]:not([hidden])')) return;
      if (OPTION_WINDOWS.some((id) => !$(id).hidden) || !bar?.closeTop()) setTool('pan');
    } else {
      const t = toolForKey(k);
      if (t) setTool(t);
    }
  });

  // Town name labels (screen coordinates)
  const labelTexts = new Map<number, Text>();
  const stopLabels = new StopLabels(
    labels,
    transit,
    map,
    $<HTMLInputElement>('optStopNames'),
    () => underground.active,
    () => transitLayer.showAll,
  );
  const forSaleLabels = new ForSaleLabels(labels, map, () => sim.day);
  const industryLabels = mirror.industryOn ? new IndustryLabels(labels, map, () => mirror.industries) : null;
  // Industry sites are drawn into the chunks (the atlas is loaded when the first one comes into view)
  const industrySites = mirror.industryOn ? new IndustrySites(map, (x, y) => chunks.markDirty(x, y)) : null;
  chunks.industries = industrySites;
  transitLayer.setIndustries(industrySites);
  transitLayer.setCompanyColors((id) => mirror.players.find((p) => p.id === id)?.color);

  (window as unknown as Record<string, unknown>).__mp = { map, sim, camera, net, mirror };
  if (import.meta.env.DEV)
    (window as unknown as Record<string, unknown>).__game = {
      map,
      sim,
      camera,
      transitLayer,
      chunks,
      placeAirport,
      placeFacility: (type: FacilityType, x: number, y: number) => {
        const pl = planFacility(map, x, y, type, () => false);
        return pl.ok ? placeFacility(map, pl, type) : pl.reason;
      },
    };

  // Info for tapping a stop/town (with the move tool, released with almost no movement)
  const info = new InfoPanel(
    $('info'),
    map,
    transit,
    () => sim.tick,
    (x, y) => camera.centerOnTile(x, y),
    (msg) => tools.onMessage?.(msg),
    () => sim.company,
  );
  info.players = () => mirror.players;
  panel.freightOn = mirror.industryOn;
  if (mirror.industryOn) info.industries = () => mirror.industries;
  const infoPanel = info; // inside the per-frame code, `info` is shadowed by another variable name
  // Vehicle follow: the camera follows a vehicle. Moving the camera by hand or closing the info panel releases it
  let followId = -1;
  let followAt = { x: 0, y: 0 };
  infoPanel.onFollow = (id) => {
    followId = followId === id ? -1 : id;
    infoPanel.followId = followId;
    followAt = { x: camera.x, y: camera.y };
  };
  let down: { x: number; y: number; t: number } | null = null;
  app.canvas.addEventListener('pointerdown', (e) => {
    down = e.button === 0 && !camera.multiTouch ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
  });
  app.canvas.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (!d || e.button !== 0 || tools.tool !== 'pan' || camera.multiTouch) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 600) return;
    const tile = pick(e.clientX, e.clientY);
    // If a tile with a vehicle on it is pressed, the vehicle takes priority (its path is shown with arrows). Otherwise a stop, town, etc., and last a vehicle on a neighbouring tile
    // Only what is on screen can be picked: in the underground view the subway trains, on the surface the others
    const seen = transitLayer.showAll || underground.mode === 'ghost' ? undefined : underground.active;
    const veh0 = tile ? findVehicle(transit, map.size, tile.x, tile.y, 0, seen) : null;
    let sel: Selection | null = veh0 ? { kind: 'vehicle', id: veh0.id } : tile ? findSelection(map, transit, tile.x, tile.y, underground.active) : null;
    if (!sel && tile) {
      const near = findVehicle(transit, map.size, tile.x, tile.y, 1, seen);
      if (near) sel = { kind: 'vehicle', id: near.id };
    }
    if (sel) {
      if (isTouch) closeWindows(infoWin);
      info.show(sel);
    } else info.close();
  });

  // Statistics screen
  const statsPanel = new StatsPanel(
    $('stats-modal'),
    $('statsBody'),
    transit,
    () => map.towns,
    () => sim.rating,
    () => sim.migrated,
  );
  const anaPanel = new AnalysisPanel(
    $('analysis-modal'),
    $('anaBody'),
    transit,
    () => map.facilities,
    (x, y) => camera.centerOnTile(x, y),
    (m) => tools.onMessage?.(m),
  );
  const salePanel = new ForSalePanel(
    $('sale-modal'),
    $('saleBody'),
    map,
    () => sim.day,
    () => sim.company.cash,
    (x, y) => camera.centerOnTile(x, y),
    (m) => tools.onMessage?.(m),
  );
  const advicePanel = new AdvicePanel(
    $('advice-modal'),
    $('adviceBody'),
    () => sim.company,
    () => map.facilities,
    () => map.towns,
    transit,
    () => sim.day,
    (x, y) => camera.centerOnTile(x, y),
    (m) => tools.onMessage?.(m),
  );
  const finPanel = new FinancePanel(
    $('fin-modal'),
    $('finBody'),
    () => sim.company,
    map,
    transit,
    () => sim.rating,
    (msg) => tools.onMessage?.(msg),
    () => sim.date,
    () => mirror.pacts,
    () => mirror.players,
  );
  sim.onDayClosed = (close) => {
    const r = close.fiscal.find((f) => f.companyId === 0)?.report; // single player: the one company is ID 0
    if (!r) return;
    tools.onMessage?.(
      tr('第{period}期決算({from}〜{to}): 当期純利益 {net}、法人税 {tax}、配当 {dividend}。経営画面(F)で決算書を確認できます', {
        period: r.period,
        from: r.from,
        to: r.to,
        net: yen(r.netIncome),
        tax: yen(r.tax),
        dividend: yen(r.dividend),
      }),
    );
  };
  const companyRows = (): CompanyRow[] => {
    const rows: CompanyRow[] = mirror.players.map((p) => ({
      name: p.id === net.id ? tr('自社({name})', { name: p.company }) : p.company,
      marketCap: p.marketCap,
      price: p.price,
      netWorth: p.netWorth,
      profit: p.profit,
      passengers: p.passengers,
      isPlayer: p.id === net.id,
    }));
    return rows.sort((a, b) => b.marketCap - a.marketCap);
  };
  const rankPanel = new RankingPanel(
    $('rank-modal'),
    $('rankBody'),
    companyRows,
    map,
    transit,
    () => mirror.weekly,
    () => mirror.players,
  );
  const diaPanel = new DiagramPanel(
    $('dia-modal'),
    $('diaBody'),
    transit,
    () => sim.tick,
    (m) => tools.onMessage?.(m),
  );
  panel.onTimetable = (id) => diaPanel.openFor(id);
  panel.towns = () => map.towns;
  panel.onSee = (x, y) => {
    camera.centerOnTile(x, y);
    // On phones the panel covers the lower part of the screen: put the place in the middle of what is left above it
    const box = $('routes').getBoundingClientRect();
    if (box.width >= innerWidth * 0.9) camera.y += (innerHeight - box.top) / 2 / camera.zoom;
  };
  const listPanel = new ListPanel(
    $('list-modal'),
    $('listBody'),
    map,
    transit,
    (x, y) => camera.centerOnTile(x, y),
    () => mirror.myVehicles,
  );
  $('rank').addEventListener('click', () => rankPanel.toggle());
  $('cash').addEventListener('click', () => finPanel.toggle());
  // Only one window on screen at a time: opening another closes the previous one
  // On phones the route sheet and the info panel also cover the screen, so they are included (on a PC they are always-visible side panels, so they are excluded)
  const infoWin = {
    get isOpen() {
      return info.isOpen;
    },
    open() {},
    close: () => info.close(),
  };
  // On a touch screen, the floating windows (tool options, route and info sheets, the guide) step aside while the map is being moved
  let panTimer = 0;
  camera.onGesture = (on) => {
    window.clearTimeout(panTimer);
    if (on) document.body.classList.add('panning');
    else panTimer = window.setTimeout(() => document.body.classList.remove('panning'), 250);
  };
  // Settings, the player list and the news are windows that open from the menu
  const settingsSheet = new Sheet($('menu'), $('menuX'));
  const playersSheet = new Sheet($('players-modal'), $('playersX'));
  const newsSheet = new Sheet($('news-modal'), $('newsX'));
  const windows = new Windows();
  for (const w of [statsPanel, finPanel, rankPanel, diaPanel, settingsSheet, playersSheet, newsSheet]) windows.add(w);
  windows.add({
    get isOpen() {
      return listPanel.isOpen;
    },
    open() {},
    close: () => listPanel.close(),
  });
  if (isTouch) {
    windows.add(routesWin);
    windows.add(infoWin, false);
  }
  const closeWindows = (except?: ShellWindow) => windows.closeAll(except);
  // Where notices and "things to review" lead (shell/navigate.ts). The panels (D4) and structures (D6) are added later
  const goTile = (x: number, y: number) => {
    if (isTouch) closeWindows();
    camera.centerOnTile(x, y);
  };
  setNavigator((t) => {
    if (t.kind === 'tile') goTile(t.x, t.y);
    else if (t.kind === 'stop' || t.kind === 'facility' || t.kind === 'vehicle') {
      const stop = t.kind === 'stop' ? transit.stops.get(t.id) : undefined;
      const fac = t.kind === 'facility' ? map.facilities.find((f) => f.id === t.id) : undefined;
      if (stop) goTile(stop.idx % map.size, Math.floor(stop.idx / map.size));
      else if (fac) goTile(fac.x0 + (fac.w >> 1), fac.y0 + (fac.h >> 1));
      else if (isTouch) closeWindows();
      info.show({ kind: t.kind, id: t.id });
      if (t.kind === 'vehicle' && followId !== t.id) infoPanel.onFollow(t.id);
    }
  });
  initNotices(navigate);
  // Kept notices (v3 update, events while away): shown until closed, then the server forgets them
  const companyNotices = new CompanyNotices((id) => net.ackNotice(id));
  mirror.setNoticeHandler((list) => companyNotices.receive(list));
  // The company's events while connected (frame.ev): each bundle registers its words with registerEventText
  registerCrossingEventTexts(transit);
  mirror.onEvent = (ev) => notifyEvent(ev);
  restoreMapToggles();
  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) finPanel.toggle();
    else if (e.key === 'Escape' && finPanel.isOpen) finPanel.close();
    else if (e.key === 'Escape' && rankPanel.isOpen) rankPanel.close();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey && !(e.target instanceof HTMLInputElement)) statsPanel.toggle();
    else if (e.key === 'Escape' && statsPanel.isOpen) statsPanel.close();
    else if (e.key === 'Escape' && info.isOpen) info.close();
  });

  // Public chat (always-visible button with an unread-count badge) and announcements (a red dot on the menu)
  new ChatPanel(
    (m) => tools.onMessage?.(m),
    () => isTouch && closeWindows(),
  );
  const newsPanel = new NewsPanel(newsSheet);
  const townNews = new TownNewsPanel(() => mirror.news, newsSheet);
  window.setInterval(() => townNews.update(), 2000);
  // The first-steps card for a company that has no bus running yet, and the menu entries that bring it (and the manual) back
  const openManual = initManual(() => settingsSheet.close());
  const guide = new FirstGuide(transit, {
    stop: () => setTool('stop'),
    depot: () => setTool('depot'),
    routes: () => routesWin.open(),
    manual: openManual,
    state: () => ({ bar: bar!, tool: tools.tool, building: panel.building }),
  });
  window.setInterval(() => guide.update(), 1500);
  window.setInterval(() => guide.refreshCue(), 180);
  const govPanel = new GovPanel((m) => tools.onMessage?.(m));
  const newsUnread = () => newsPanel.hasUnread || $('releaseBtn').classList.contains('unread');
  // "More" on the bottom bar. The analysis, statistics, properties and advice stay here until the new management window (D4)
  const item = (id: string, icon: string, key: string, order: number, open: () => void): OtherItem => {
    const it: OtherItem = { id, icon, order, open, label: () => stripIcons(locale().t(key)).replace(/\s*\([A-Z]\)$/, '') };
    return it;
  };
  for (const it of [
    item('players', '👥', 'ui.playersBtn', 10, () => playersSheet.open()),
    item('guide', '❓', 'ui.guideBtn', 20, () => guide.show()),
    item('manual', '📖', 'ui.manualBtn', 40, openManual),
    item('music', '🎵', 'ui.musicBtn', 50, toggleMusic),
    item('settings', '⚙', 'ui.menuBtn', 60, () => settingsSheet.open()),
    item('home', '📱', 'ui.bar.addHome', 70, () => void openInstallGuide()),
    item('analysis', '🧮', 'ui.anaBtn', 100, () => anaPanel.toggle()),
    item('stats', '📊', 'ui.statsBtn', 110, () => statsPanel.toggle()),
    item('forSale', '🏘', 'ui.saleBtn', 120, () => salePanel.toggle()),
    item('advice', '🧭', 'ui.adviceBtn', 140, () => advicePanel.toggle()),
  ])
    registerOtherItem(it);
  // On a phone the bar has room for five buttons only: these windows are in "More" too
  const phoneItems = [
    item('dia', '📈', 'ui.diaBtn', 1, () => diaPanel.toggle()),
    item('list', '📍', 'ui.listBtn', 2, () => listPanel.toggle()),
    item('rank', '🏆', 'ui.rankBtn', 3, () => rankPanel.toggle()),
    { ...item('news', '📰', 'ui.newsBtn', 4, () => newsSheet.open()), badge: () => (newsUnread() ? 1 : 0) },
  ];
  const toggleWin = (w: { isOpen: boolean; open(): void; close(): void }) => () => (w.isOpen ? w.close() : w.open());
  bar = new BottomBar({
    onTool: (d) => pickTool(d.tool, d.under),
    undergroundButton,
    phoneItems: () => phoneItems,
    windows: {
      fin: { open: toggleWin(finPanel), isOpen: () => finPanel.isOpen },
      routes: { open: toggleWin(routesWin), isOpen: () => routesWin.isOpen },
      dia: { open: toggleWin(diaPanel), isOpen: () => diaPanel.isOpen },
      list: { open: () => listPanel.toggle(), isOpen: () => listPanel.isOpen },
      rank: { open: toggleWin(rankPanel), isOpen: () => rankPanel.isOpen },
      news: { open: toggleWin(newsSheet), isOpen: () => newsSheet.isOpen },
    },
  });
  bar.highlight(tools.tool);
  const showDots = () => bar?.setNewsUnread(newsUnread());
  document.addEventListener('rivalines:unread', showDots);
  new SettingsMenu({ players: () => mirror.players, notify: (m) => tools.onMessage?.(m), sheet: settingsSheet });
  new PlayersWindow({ transit, players: () => mirror.players, notify: (m) => tools.onMessage?.(m), sheet: playersSheet });

  $('verLine').textContent = `Rivalines v${__APP_VERSION__}`;

  $('start').hidden = true;
  $('hud').hidden = false;
  initReleaseNews();
  showDots();

  let uiAt = 0;
  let mmZoom = -1;
  let mmLeft = 0;
  let mmTop = 0;
  let perfSim = 0;
  let perfChunk = 0;
  let perfLayer = 0;
  let perfLabels = 0;
  let fpsAcc = 0;
  let fpsN = 0;
  let fps = 0;
  const longFrames = new LongFrames();
  // The time in another tab is not a stall: the first frame after coming back is not counted
  let wasHidden = document.hidden;
  document.addEventListener('visibilitychange', () => (wasHidden ||= document.hidden));
  app.ticker.add((t) => {
    // elapsedMS is the real time since the last frame (deltaMS is cut off at 100 ms, which would hide every freeze)
    const frameMs = wasHidden ? 0 : t.elapsedMS;
    if (!wasHidden) longFrames.add(performance.now(), frameMs);
    wasHidden = document.hidden;
    const dt = Math.min(0.1, t.deltaMS / 1000);
    const tA = performance.now();
    const tB = performance.now();
    transit.smoothMirror(); // smoothly interpolate the server's 10 Hz state to 60 fps
    paxBadges.update();
    delayBadges.update();
    moneyFloat.tick();
    const view = camera.update(dt);
    industrySites?.sync(mirror.industries);
    chunks.update(view);
    const tC = performance.now();
    tools.draw();
    bulldozeOptions.update(tools.aimed, demolishUnder());
    {
      const d0 = sim.date;
      // It always follows the server's in-game time, except underground: there it is the same day and night (otherwise the subway view goes dark at night)
      daylight.update(underground.active ? 0xffffff : tintOf(d0.hour + d0.minute / 60));
    }
    transitLayer.draw(view, new Set(panel.building?.stops ?? []));
    constructionFx.draw(view, performance.now());
    // The underground is shown while a subway tool is selected, and also while a rail route is being made (so its subway stations can be clicked)
    const routeRail = panel.building?.kind === 'rail';
    // Portals and rail routes need both worlds, so surface stations and trains are drawn for them too. Otherwise only the underground ones are
    underground.mode = !(subwayToolOn || routeRail || manualUnderground) ? 'off' : tools.tool === 'portal' || (routeRail && !subwayToolOn) ? 'ghost' : 'solid';
    $('surfaceBtn').hidden = !(subwayToolOn || manualUnderground);
    constructionFx.g.visible = !underground.active;
    transitLayer.underground = underground.active;
    transitLayer.showAll = routeRail && !subwayToolOn;
    underground.draw(view);
    const tD = performance.now();
    perfSim = perfSim * 0.9 + (tB - tA) * 0.1;
    perfChunk = perfChunk * 0.9 + (tC - tB) * 0.1;
    perfLayer = perfLayer * 0.9 + (tD - tC) * 0.1;
    // Throttle numeric display updates (DOM) to 4 Hz. Structural changes are reflected immediately
    const nowMs = performance.now();
    const uiTick = nowMs - uiAt > 250;
    if (uiTick) uiAt = nowMs;
    panel.refresh(uiTick);
    if (map.editVersion !== mmVersion && performance.now() - mmTime > 1000) {
      mmVersion = map.editVersion;
      mmTime = performance.now();
      minimap.rebuild();
    }
    if (followId >= 0) {
      const sel = infoPanel.selection;
      const fv = transit.vehicles.find((x) => x.id === followId);
      const moved = Math.hypot(camera.x - followAt.x, camera.y - followAt.y) > 4;
      if (!fv || moved || !(sel?.kind === 'vehicle' && sel.id === followId)) {
        followId = -1;
        infoPanel.followId = -1;
      } else {
        const p = fv.mode === 'air' ? transit.planePos(fv) : transit.position(fv);
        const w = Camera.tileToWorld(p.x, p.y);
        camera.x += (w.x - camera.x) * 0.2;
        camera.y += (w.y - camera.y) * 0.2;
        followAt = { x: camera.x, y: camera.y };
      }
    }
    // Show the selected vehicle's path with arrows (the leg it is heading for now uses the local path; beyond that, the plan the server computed)
    {
      const sel = infoPanel.selection;
      const v = sel?.kind === 'vehicle' ? transit.vehicles.find((x) => x.id === sel.id) : undefined;
      if (v) {
        if (plan.id !== v.id || nowMs - plan.at > 3000) {
          plan.id = v.id;
          plan.at = nowMs;
          void net.cmd({ t: 'vehPlan', id: v.id }).then((r) => {
            if (r.ok && plan.id === v.id) {
              plan.data = r.data as { legs: number[][]; stops: number[] };
              plan.ver++;
            }
          });
        }
        const key = `${v.id}:${v.state}:${v.pi}:${v.order}:${plan.ver}`;
        if (key !== plan.drawn) {
          plan.drawn = key;
          const route = transit.routes.get(v.routeId);
          const cur = v.state === 'move' ? Array.from(v.path.subarray(Math.min(v.pi, v.path.length - 1))) : [];
          const legs = [cur, ...(plan.data?.legs ?? [])].filter((l) => l.length > 1);
          const stopTiles: number[] = [];
          for (const oi of plan.data?.stops ?? []) {
            const st = route && transit.stops.get(route.orders[oi]?.stopId);
            if (st) stopTiles.push(st.idx);
          }
          const dst = route && transit.stops.get(route.orders[v.order]?.stopId);
          if (dst && v.state === 'move') stopTiles.unshift(dst.idx);
          const reserved = v.mode === 'rail' && v.state === 'move' ? Array.from(v.path.subarray(Math.min(v.pi, v.path.length - 1), Math.min(v.resTo, v.path.length - 1) + 1)) : [];
          transitLayer.setRoute(legs, route?.color ?? 0xffd24a, stopTiles, reserved);
        }
      } else if (plan.drawn) {
        plan.drawn = '';
        plan.id = -1;
        plan.data = null;
        transitLayer.setRoute(null);
      }
    }
    if (nowMs - discAt > 400) {
      // Tell the server the area being viewed (tiles): only tiles and vehicles in that area are sent
      discAt = nowMs;
      const tl = [
        Camera.worldToTile(view.left, view.top),
        Camera.worldToTile(view.right, view.top),
        Camera.worldToTile(view.right, view.bottom),
        Camera.worldToTile(view.left, view.bottom),
      ];
      const x0 = Math.floor(Math.min(...tl.map((q) => q.x)));
      const x1 = Math.ceil(Math.max(...tl.map((q) => q.x)));
      const y0 = Math.floor(Math.min(...tl.map((q) => q.y)));
      const y1 = Math.ceil(Math.max(...tl.map((q) => q.y)));
      net.sendView(x0, y0, x1, y1);
    }
    if (showMap && (uiTick || view.zoom !== mmZoom || view.left !== mmLeft || view.top !== mmTop)) {
      minimap.draw(view);
      mmZoom = view.zoom;
      mmLeft = view.left;
      mmTop = view.top;
    }

    // Town labels
    const tLabels = performance.now();
    const w = app.screen.width;
    const h = app.screen.height;
    for (const town of map.towns) {
      // (the isometric position worked out in place: this runs for every town of the world every frame, and a new object per town is garbage)
      const x = ((town.x - town.y) * 32 - camera.x) * camera.zoom + w / 2;
      const y = ((town.x + town.y) * 16 - camera.y) * camera.zoom + h / 2 - 20;
      let label = labelTexts.get(town.id);
      const show = x > -100 && x < w + 100 && y > -50 && y < h + 50 && (camera.zoom >= 0.12 || town.pop >= 300);
      if (!show) {
        if (label) label.visible = false;
        continue;
      }
      if (!label) {
        label = new Text({ text: '', style: { fontSize: 14, fill: 0xffffff, stroke: { color: 0x000000, width: 3 }, fontFamily: 'sans-serif' } });
        label.anchor.set(0.5, 1);
        labels.addChild(label);
        labelTexts.set(town.id, label);
      }
      const text = `${town.name} 【${tr(TIERS[townTier(town)].name)}】${Math.round(town.pop)}`;
      if (label.text !== text) label.text = text;
      label.visible = true;
      label.position.set(x, y);
    }

    stopLabels.update(camera, w, h);
    forSaleLabels.update(camera, w, h);
    industryLabels?.update(camera, w, h);
    perfLabels = perfLabels * 0.9 + (performance.now() - tLabels) * 0.1;

    fpsAcc += frameMs;
    if (frameMs > 0 && ++fpsN >= 20) {
      fps = Math.round((fpsN * 1000) / fpsAcc);
      fpsAcc = fpsN = 0;
    }
    const d = sim.date;
    const rt = sim.rating;
    const rname = ratingName(rt.score);
    const rtext = tr(rt.locked ? '評価 {rating}({score}) 開発不可' : '評価 {rating}({score})', { rating: tr(rname), score: Math.round(rt.score) });
    if (ratingEl.textContent !== rtext) {
      ratingEl.textContent = rtext;
      ratingEl.className = rt.locked || rt.score < 35 ? 'bad' : rt.score >= 75 ? 'good' : '';
    }
    const rankEl = $('rank');
    if (uiTick) {
      const rows = companyRows();
      const rk = rows.findIndex((p) => p.isPlayer) + 1;
      // A company that runs nothing yet sees no place number (it would only say "near the bottom")
      const running = transit.vehicles.some((v) => (transit.routes.get(v.routeId)?.owner ?? net.id) === net.id);
      const rtxt = running ? tr('🏆 {rank}位/{total}社', { rank: rk, total: rows.length }) : tr('🏆 ランキング');
      if (rankEl.textContent !== rtxt) rankEl.textContent = rtxt;
    }
    const cashEl = $('cash');
    const narrow = window.matchMedia('(max-width: 820px)').matches; // on narrow screens show the loan shortened (if long, the badges stack up and block the map)
    const cashText = `💴 ${yen(sim.company.cash)}${sim.company.loan > 0 ? (narrow ? tr(' 借{amount}', { amount: locale().compactMoney(sim.company.loan) }) : tr(' (借入 {amount})', { amount: yen(sim.company.loan) })) : ''}`;
    if (cashEl.textContent !== cashText) {
      cashEl.textContent = cashText;
      cashEl.className = sim.company.cash < 0 ? 'neg' : '';
    }
    if (uiTick) moneyFloat.update(sim.company.total);
    if (uiTick) govPanel.update(mirror.gov);
    const dayNo = Math.floor((sim.tick + START_TOD) / DAY_TICKS);
    const wx = weatherOf(map.seed, dayNo);
    if (dayNo !== lastEventDay) {
      if (lastEventDay >= 0) {
        const mine = eventsToday(map.seed, map.facilities, dayNo, (f) => (f.owner ?? 'player') === 'player' && f.playerId === net.id);
        const ev = mine.map((e) => tr('{facility}で{event}(需要{mul}倍)', { facility: e.facility.name, event: tr(e.event.name), mul: e.event.mul })).join(tr('、'));
        tools.onMessage?.(
          tr('今日は{weather}{holiday}{events}', { weather: tr(WEATHER_NAME[wx]), holiday: isHoliday(dayNo) ? tr('・休日') : '', events: ev ? tr('。') + ev : '' }),
        );
      }
      lastEventDay = dayNo;
    }
    const ctext = tr('{date}{holiday}{weather} {time} 第{period}期Q{quarter}', {
      date: locale().date(d.year, d.month, d.day, d.weekday),
      holiday: isHoliday(dayNo) ? tr('祝') : '',
      weather: WEATHER_ICON[wx],
      time: `${pad(d.hour)}:${pad(d.minute)}`,
      period: d.period,
      quarter: d.quarter,
    });
    if (clock.textContent !== ctext) clock.textContent = ctext;

    if (!uiTick) return;
    const tile = pick(mouse.x, mouse.y);
    let info = 'tile -';
    if (tile) {
      const i = map.idx(tile.x, tile.y);
      const hgt = map.heightAt(tile.x, tile.y);
      const town = map.towns[map.owner.get(i) - 1];
      const stop = transit.stopAtTile(tile.x, tile.y);
      info =
        tr('tile ({x}, {y})  {terrain} 高度 {height}', { x: tile.x, y: tile.y, terrain: tr(hgt <= SEA_LEVEL ? '海' : '陸'), height: hgt }) +
        (town ? `  [${town.name}]` : '') +
        (stop ? tr('  🚏{name} 待ち{waiting} 圏人口{pop}', { name: stop.name, waiting: Math.floor(stop.waiting), pop: stop.pop }) : '');
    }
    if (!document.body.classList.contains('debug')) return;
    const pop = map.towns.reduce((s, t) => s + t.pop, 0);
    stats.textContent =
      tr('FPS {fps}  zoom {zoom}  LOD {lod}  sim {sim}ms 描画準備 {chunk}ms 車両 {layer}ms', {
        fps,
        zoom: camera.zoom.toFixed(2),
        lod: lodForZoom(camera.zoom),
        sim: perfSim.toFixed(1),
        chunk: perfChunk.toFixed(1),
        layer: perfLayer.toFixed(1),
      }) +
      ` labels ${perfLabels.toFixed(1)}ms` +
      '\n' +
      `roads ${transitLayer.perf.roads.text()} rails ${transitLayer.perf.rails.text()} facs ${transitLayer.perf.facs.text()} depots ${transitLayer.perf.depots.text()} front ${transitLayer.perf.front.text()} veh ${transitLayer.perf.veh.text()} overlay ${transitLayer.perf.overlay.text()} (avg/peak ms)` +
      '\n' +
      `long frames (>${FRAME_BUDGET.longFrameMs}ms / >${FRAME_BUDGET.veryLongFrameMs}ms, 10 s) ${longFrames.text()}` +
      '\n' +
      `ground3d ${ground3dMode()} chunk draw ${chunks.drawStat.text()} fill ${chunks.fillStat.text()} (avg/peak ms)` +
      '\n' +
      tr('map {size}² seed {seed}  街 {towns} 総人口 {pop}', { size: map.size, seed: map.seed, towns: map.towns.length, pop }) +
      '\n' +
      tr('chunks {chunks} (待ち {pending}) cache {cache}MB  tick/日 {ticks}', {
        chunks: chunks.chunksVisible,
        pending: chunks.pendingCount,
        cache: chunks.cacheMB.toFixed(0),
        ticks: TICKS_PER_DAY,
      }) +
      '\n' +
      info;
  });
}
