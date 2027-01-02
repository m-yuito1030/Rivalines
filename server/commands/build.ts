import type { Cmd, CmdResult } from '../../src/shared/protocol';
import type { CommandContext } from './context';
import { fail } from './util';
import { refundStock } from './fleet';
import { findTerminal, removeAirport } from '../../src/shared/world/airports';
import { DRAG_TOOLS, applyBuild, closeViaductsAround } from '../../src/shared/world/buildApply';
import { disconnectRail, railLineTiles } from '../../src/shared/world/rails';
import { disconnect, removeBuilding } from '../../src/shared/world/roads';
import { FACILITY_TILE, facilityAt } from '../../src/shared/world/facilities';
import { removeSpansAround } from '../../src/shared/world/spans';
import { removeSubwayTile } from '../../src/shared/world/subway';
import { PRICES, yen } from '../economyApi';

/** What changes under a viaduct need to know about, and tell, the trains */
const trackIO = (t: CommandContext['t']) => ({ moved: (from: number, to: number) => t.moveNode(from, to), train: (node: number) => t.reserved.has(node) });

/** build */
export function build(cmd: Extract<Cmd, { t: 'build' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { map, t, co, who } = ctx;
  if (!DRAG_TOOLS.includes(cmd.tool)) return fail(tr('不正な操作です'));
  if (![cmd.a.x, cmd.a.y, cmd.b.x, cmd.b.y].every(Number.isInteger)) return fail(tr('不正な操作です'));
  if (Math.max(Math.abs(cmd.a.x - cmd.b.x), Math.abs(cmd.a.y - cmd.b.y)) > 512) return fail(tr('一度に敷設できるのは512タイルまでです'));
  if (cmd.tool === 'bulldoze') {
    // The older line-shaped demolition runs through the same rules as the area demolition (it must not remove other companies' facilities or airports)
    const all = { road: true, rail: true, signal: true, stop: true, depot: true, waypoint: true, span: true, building: true, airport: true, subway: true };
    for (const tl of railLineTiles(cmd.a.x, cmd.a.y, cmd.b.x, cmd.b.y)) bulldoze({ t: 'bulldoze', a: { x: tl.x, y: tl.y }, b: { x: tl.x, y: tl.y }, kinds: all as never }, ctx);
    return { ok: true };
  }
  const msgs: string[] = [];
  const changed: [number, number][] = [];
  applyBuild(map, cmd.tool, cmd.a, cmd.b, {
    afford: (c) => co.afford(c),
    pay: (c) => co.spend('build', c),
    msg: (m) => msgs.push(m),
    owner: who,
    blocked: (i) => t.blocksBridge(i),
    ...trackIO(t),
    z: Array.isArray(cmd.z) && cmd.z.length === 2 && cmd.z.every((n) => Number.isInteger(n) && n >= 1 && n <= 4) ? (cmd.z as [number, number]) : undefined,
    touched: (x, y) => changed.push([x, y]),
  });
  t.touchNetworkTiles(changed); // paths through the changed tiles are searched again at the next departure / next tile
  return { ok: true, msg: msgs.join(' ') || undefined };
}

/** Whether the airport that has this tile is the player's (or nobody's: an old airport with no stop). The owner of an airport is the owner of its terminal stop */
function airportMine(ctx: CommandContext, x: number, y: number): boolean {
  const term = findTerminal(ctx.map, x, y);
  const stop = term ? ctx.t.stopAtTile(term.x, term.y, 'air') : undefined;
  return !stop?.owner || stop.owner === ctx.who;
}

/** bulldoze */
export function bulldoze(cmd: Extract<Cmd, { t: 'bulldoze' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { map, t, who } = ctx;
  const k = cmd.kinds;
  if (!k || ![cmd.a.x, cmd.a.y, cmd.b.x, cmd.b.y].every(Number.isInteger)) return fail(tr('不正な操作です'));
  const x0 = Math.max(0, Math.min(cmd.a.x, cmd.b.x));
  const x1 = Math.min(map.size - 1, Math.max(cmd.a.x, cmd.b.x));
  const y0 = Math.max(0, Math.min(cmd.a.y, cmd.b.y));
  const y1 = Math.min(map.size - 1, Math.max(cmd.a.y, cmd.b.y));
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 16384) return fail(tr('範囲が広すぎます(128×128タイルまで)'));
  // under: the underground view's demolition, which touches only the subway track and the stations and depots on it
  const under = cmd.under === true;
  const count = { road: 0, rail: 0, signal: 0, stop: 0, depot: 0, waypoint: 0, span: 0, building: 0, airport: 0, subway: 0 };
  const changed: [number, number][] = [];
  let parkedCenter = false;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = map.idx(x, y);
      const own = map.infraOwner.get(i);
      const mineInfra = !own || own === who; // other companies' rails and roads cannot be removed
      let hit = false;
      let hitInfra = false; // a surface road / rail / span was removed (then the tile's infrastructure owner may need clearing)
      const deckOwner = map.overOwner.get(i);
      const mineSpan = map.over.get(i) ? !deckOwner || deckOwner === who : mineInfra; // a deck over a track has its own owner
      if (!under && k.span && mineSpan && map.hasSpan(i) && removeSpansAround(map, x, y)) (count.span++, (hit = true), (hitInfra = true));
      if (!under && k.road && mineInfra && map.road.get(i)) {
        for (let d = 0; d < 4; d++) disconnect(map, x, y, d);
        count.road++;
        hit = true;
        hitInfra = true;
      }
      // A vehicle center's tracks are removed only together with the center (and not while trains are parked there)
      if (!under && k.rail && mineInfra && map.rail.get(i) && !t.depotAtTile(x, y, false)?.center) {
        for (let d = 0; d < 8; d++) disconnectRail(map, x, y, d);
        count.rail++;
        hit = true;
        hitInfra = true;
      }
      if (hitInfra) closeViaductsAround(map, x, y, trackIO(t));
      if (!under && k.signal && mineInfra && t.signals.has(i)) (t.signals.delete(i), t.version++, count.signal++, (hit = true));
      // Underground demolition takes only what is in the subway; otherwise the surface one goes first (and then an underground one, by its entrance)
      const layer = under ? true : undefined;
      if (k.stop) {
        for (const kind of ['road', 'rail', 'air'] as const) {
          if (under && kind !== 'rail') continue; // underground: only the (rail) stations, never the bus stop on the street above
          const s = t.stopAtTile(x, y, kind, layer);
          if (s && !s.waypoint && (!s.owner || s.owner === who)) (s.station ? t.removeStationAt(s, x, y) : t.removeStop(s.id), count.stop++, (hit = true));
        }
      }
      if (!under && k.waypoint) {
        const w = t.stopAtTile(x, y, 'rail');
        if (w?.waypoint && (!w.owner || w.owner === who)) (t.removeStop(w.id), count.waypoint++, (hit = true));
      }
      if (k.depot) {
        const d = t.depotAtTile(x, y, layer);
        if (d && (!d.owner || d.owner === who) && !(d.center && d.stock?.length)) (refundStock(d, ctx), t.removeDepot(d.id), count.depot++, (hit = true));
        else if (d?.center && d.stock?.length && d.owner === who) parkedCenter = true;
      }
      // Subway track: only the company's own (or unowned)
      if (k.subway && map.subway.get(i) & 0x80 && !t.depotAtTile(x, y, true)?.center) {
        const sown = map.subwayOwner.get(i);
        if ((!sown || sown === who) && removeSubwayTile(map, x, y)) (count.subway++, (hit = true));
      }
      // Other players' facilities cannot be removed (only towns', your own, and town buildings)
      const fac = map.building.get(i) === FACILITY_TILE ? facilityAt(map, x, y) : undefined;
      const others = !!fac && (fac.owner ?? 'player') === 'player' && fac.playerId !== undefined && fac.playerId !== who;
      if (!under && k.building && map.building.get(i) && !others && removeBuilding(map, x, y) !== null) (count.building++, (hit = true));
      if (!under && k.airport && map.air.get(i) && airportMine(ctx, x, y)) (removeAirport(map, x, y), count.airport++, (hit = true));
      if (hit) {
        changed.push([x, y]);
        if (hitInfra && !map.road.get(i) && !map.rail.get(i) && !map.span.get(i)) map.infraOwner.set(i, 0);
        map.touch(x, y);
      }
    }
  }
  t.touchNetworkTiles(changed);
  const names: [keyof typeof count, string][] = [
    ['road', tr('道路')],
    ['rail', tr('線路')],
    ['signal', tr('信号')],
    ['stop', tr('停留所・駅')],
    ['depot', tr('基地')],
    ['waypoint', tr('経由点')],
    ['span', tr('橋・トンネル')],
    ['building', tr('建物')],
    ['airport', tr('空港')],
    ['subway', tr('地下鉄の線路')],
  ];
  const parts = names.filter(([key]) => count[key] > 0).map(([key, label]) => `${label}${count[key]}`);
  if (parkedCenter && !parts.length) return fail(tr('電車が止まっている車両センターは撤去できません。先に電車を路線に出してください'));
  return { ok: true, msg: parts.length ? tr('撤去しました: {parts}', { parts: parts.join(tr('・')) }) : tr('選んだ種類の要素はありませんでした') };
}

/** signalLine */
export function signalLine(cmd: Extract<Cmd, { t: 'signalLine' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { map, t, co } = ctx;
  if (!cmd.a || !cmd.b || ![cmd.a.x, cmd.a.y, cmd.b.x, cmd.b.y].every(Number.isInteger) || Math.max(Math.abs(cmd.a.x - cmd.b.x), Math.abs(cmd.a.y - cmd.b.y)) > 400)
    return fail(tr('範囲が不正です(400タイルまで)'));
  const step = Math.max(1, Math.min(20, Math.round(Number(cmd.interval) || 3)));
  const tiles = railLineTiles(cmd.a.x, cmd.a.y, cmd.b.x, cmd.b.y);
  let placed = 0;
  let cost = 0;
  for (let i = 0; i < tiles.length - 1 && placed < 200; i += step) {
    const tl = tiles[i];
    const idx = map.idx(tl.x, tl.y);
    const below = t.railLayer(idx, cmd.under);
    const had = t.signalMask(map.node(idx, below));
    if (had === 1 << tl.d) continue;
    if (!co.afford(PRICES.signal)) {
      return { ok: true, msg: tr('資金が足りません。{placed}か所に信号を置きました({cost})', { placed, cost: yen(cost) }) };
    }
    if (t.setSignal(tl.x, tl.y, 1 << tl.d, below)) {
      if (!had) {
        co.spend('build', PRICES.signal);
        cost += PRICES.signal;
      }
      placed++;
    }
  }
  return placed
    ? { ok: true, msg: tr('信号を{placed}か所に置きました({cost})', { placed, cost: yen(cost) }) }
    : fail(tr('信号を置ける直線の線路がありません(駅・分岐・橋の上には置けません)'));
}
