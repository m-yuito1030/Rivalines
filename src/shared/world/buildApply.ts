import type { GameMap } from './gameMap';
import { bulldoze, canConnect, connect, lineTiles, makeTwoWay } from './roads';
import { autoRailPath, canConnectRail, connectRail, railLineTiles } from './rails';
import { CONN, DX8, DY8 } from './directions';
import { PRICES, yen } from '../sim/economy/economy';
import { buildSpan, buildViaduct, canPassUnder, closeUnderViaduct, openUnderViaduct, planSpan, planViaduct } from './spans';
import { layNewSubway, layPortal, removeSubwayLine } from './subway';
import { MAX_TERRAFORM_AREA, lower, raise, setLevel } from './terraform';

export type DragTool =
  'road' | 'oneway' | 'twoway' | 'bulldoze' | 'rail' | 'railauto' | 'raise' | 'lower' | 'level' | 'roadspan' | 'railspan' | 'railviaduct' | 'subway' | 'subwaydel' | 'portal';
export const DRAG_TOOLS: readonly string[] = [
  'road',
  'oneway',
  'twoway',
  'bulldoze',
  'rail',
  'railauto',
  'raise',
  'lower',
  'level',
  'roadspan',
  'railspan',
  'railviaduct',
  'subway',
  'subwaydel',
  'portal',
];
/** Price of a viaduct per tile (a rail bridge costs PRICES.bridge * 1.3; the elevated deck is dearer) */
export const VIADUCT_PRICE = Math.round(PRICES.bridge * 2.2);
export const RECT_TOOLS: readonly string[] = ['raise', 'lower', 'level'];
type Tile = { x: number; y: number };

/** Construction I/O: checking and paying funds, messages, and (multiplayer) infrastructure ownership */
export interface BuildIO {
  afford: (cost: number) => boolean;
  pay: (cost: number) => boolean;
  msg: (m: string) => void;
  /** Multiplayer: the owner (company) of the tiles laid. Demolition only works on the company's own (or unowned) tiles */
  owner?: number;
  /** The subway tool: the depth at the start and at the end of the line (1-4; the depth changes evenly along it, as a slope) */
  z?: [number, number];
  /** Whether something on the surface of a tile (a station, a stop, a depot) keeps a bridge from passing over it */
  blocked?: (i: number) => boolean;
  /** The track on this tile moved between the surface and the deck layer (a road or track now passes under a viaduct, or no longer does): rail node `from` is now `to` */
  moved?: (from: number, to: number) => void;
  /** Whether a train is on (or has reserved) this rail node */
  train?: (node: number) => boolean;
  /** Report tiles where track or road changed (to narrow down which paths need searching again) */
  touched?: (x: number, y: number) => void;
}

/** Rectangle drag range (with a cap) */
export function dragRect(a: Tile, b: Tile): Tile[] {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.min(Math.max(a.x, b.x), x0 + MAX_TERRAFORM_AREA - 1);
  const y1 = Math.min(Math.max(a.y, b.y), y0 + MAX_TERRAFORM_AREA - 1);
  const out: Tile[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x, y });
  return out;
}

const claim = (map: GameMap, x: number, y: number, owner: number | undefined) => {
  if (!owner || !map.inBounds(x, y)) return;
  const i = map.idx(x, y);
  if (!map.infraOwner.get(i)) map.infraOwner.set(i, owner);
};

/** After roads or tracks were removed around (x,y): viaduct tiles with nothing left below become ordinary viaduct tiles again */
export function closeViaductsAround(map: GameMap, x: number, y: number, io: Pick<BuildIO, 'moved' | 'train'>): void {
  for (let j = y - 1; j <= y + 1; j++) {
    for (let i = x - 1; i <= x + 1; i++) {
      if (!map.inBounds(i, j)) continue;
      const k = map.idx(i, j);
      // Not while a train is still on the track that was taken up: it would find itself on the viaduct
      if (!io.train?.(k) && closeUnderViaduct(map, k)) io.moved?.(map.overNode(k), k);
    }
  }
}

/** Run a drag action (road, rail, demolish, terraform, bridge/tunnel). Shared by the toolbar drag and the server command */
export function applyBuild(map: GameMap, tool: DragTool, a: Tile, b: Tile, io: BuildIO): void {
  if (!map.inBounds(a.x, a.y) || !map.inBounds(b.x, b.y)) return;
  if (RECT_TOOLS.includes(tool)) {
    const target = map.levelAt(a.x, a.y);
    for (const t of dragRect(a, b)) {
      if (!io.afford(PRICES.terraform)) return void io.msg(`資金が足りません(整地は1タイル ${yen(PRICES.terraform)})`);
      const changed = tool === 'raise' ? raise(map, t.x, t.y) : tool === 'lower' ? lower(map, t.x, t.y) : setLevel(map, t.x, t.y, target);
      if (changed) io.pay(PRICES.terraform);
    }
    return;
  }
  if (tool === 'portal') return layPortal(map, a, io);
  if (tool === 'subway' || tool === 'subwaydel') {
    // Subway is its own layer: it does not touch the surface network, so no path needs searching again
    const z = io.z ?? [1, 1];
    if (tool === 'subway') layNewSubway(map, a, b, z[0], z[1], io);
    else removeSubwayLine(map, a, b, io);
    return;
  }
  if (tool === 'railviaduct') {
    const pre = planViaduct(map, a.x, a.y, b.x, b.y, io.blocked);
    const cost = pre.fresh * VIADUCT_PRICE;
    if (pre.ok && !io.afford(cost)) return void io.msg(`資金が足りません(高架 ${yen(cost)})`);
    const plan = buildViaduct(map, a.x, a.y, b.x, b.y, io.blocked);
    if (plan.ok) {
      io.pay(cost);
      const crossed = new Set(plan.crossed);
      for (const k of plan.tiles) {
        // Above someone's track or road only the deck becomes the builder's
        if (crossed.has(k)) map.overOwner.set(k, io.owner ?? 0);
        else if (!map.over.get(k)) claim(map, k % map.size, Math.floor(k / map.size), io.owner);
        io.touched?.(k % map.size, Math.floor(k / map.size));
      }
    }
    io.msg(plan.ok ? `高架を架けました(${yen(cost)})` : `架設できません: ${plan.reason}`);
    return;
  }
  if (tool === 'roadspan' || tool === 'railspan') {
    const mode = tool === 'roadspan' ? 'road' : 'rail';
    const pre = planSpan(map, a.x, a.y, b.x, b.y, mode, io.blocked);
    const cost = pre.ok ? (pre.tiles.length - 2) * (pre.kind === 'bridge' ? PRICES.bridge : PRICES.tunnel) * (mode === 'rail' ? 1.3 : 1) : 0;
    if (pre.ok && !io.afford(cost)) return void io.msg(`資金が足りません(${pre.kind === 'bridge' ? '橋' : 'トンネル'} ${yen(cost)})`);
    const plan = buildSpan(map, a.x, a.y, b.x, b.y, mode, io.blocked);
    if (plan.ok) {
      io.pay(cost);
      for (const k of plan.tiles) {
        // Above someone's track or road only the deck becomes the builder's
        if (map.over.get(k)) map.overOwner.set(k, io.owner ?? 0);
        else claim(map, k % map.size, Math.floor(k / map.size), io.owner);
        io.touched?.(k % map.size, Math.floor(k / map.size));
      }
    }
    io.msg(plan.ok ? `${plan.kind === 'bridge' ? '橋を架けました' : 'トンネルを掘りました'}(${yen(cost)})` : `架設できません: ${plan.reason}`);
    return;
  }
  let tiles: { x: number; y: number; d: number }[];
  if (tool === 'railauto') {
    // Auto-laying: from start to end, prefer existing track and connect by the shortest way avoiding height differences, buildings, and crossings
    const path = autoRailPath(map, a, b, io.blocked);
    if (!path) return void io.msg('自動で敷設できる経路が見つかりません(水域・建物・高低差などで遮られています。橋・整地を使うか、途中に目印を置いてください)');
    tiles = path;
  } else tiles = tool === 'rail' || tool === 'bulldoze' ? railLineTiles(a.x, a.y, b.x, b.y) : lineTiles(a.x, a.y, b.x, b.y); // a diagonal drag for demolishing follows a diagonal line too
  if (tool === 'bulldoze') {
    for (const t of tiles) {
      const i = map.idx(t.x, t.y);
      const own = map.infraOwner.get(i);
      if (io.owner && own && own !== io.owner) continue; // another company's facilities cannot be demolished
      bulldoze(map, t.x, t.y);
      closeViaductsAround(map, t.x, t.y, io);
      io.touched?.(t.x, t.y);
      if (map.road.get(i) === 0 && map.rail.get(i) === 0) map.infraOwner.set(i, 0);
    }
    return;
  }
  let spent = 0;
  for (let i = 0; i < tiles.length - 1; i++) {
    const t = tiles[i];
    if (tool === 'twoway') {
      makeTwoWay(map, t.x, t.y, t.d);
      io.touched?.(t.x, t.y);
      continue;
    }
    // Only newly laid edges cost money (overwriting an existing edge is free)
    const isRail = tool === 'rail' || tool === 'railauto';
    const blocked = io.blocked ?? (() => false);
    if (!(isRail ? canConnectRail(map, t.x, t.y, t.d, true, blocked) : canConnect(map, t.x, t.y, t.d, true, blocked))) continue;
    const k = map.idx(t.x, t.y);
    const isNew = !((isRail ? map.rail.get(k) : map.road.get(k)) & CONN(t.d));
    const price = isRail ? PRICES.rail : PRICES.road;
    if (isNew && !io.afford(price)) {
      io.msg(`資金が足りません(1タイル ${yen(price)})。ここまでで ${yen(spent)}`);
      return;
    }
    // A viaduct over either tile makes room for it
    for (const u of [k, map.idx(t.x + DX8[t.d], t.y + DY8[t.d])]) {
      if (!canPassUnder(map, u, t.d, blocked)) continue;
      openUnderViaduct(map, u);
      io.moved?.(u, map.overNode(u));
    }
    if (isRail) connectRail(map, t.x, t.y, t.d, true);
    else connect(map, t.x, t.y, t.d, tool === 'oneway', true);
    io.touched?.(t.x, t.y);
    io.touched?.(t.x + DX8[t.d], t.y + DY8[t.d]);
    if (isNew) {
      io.pay(price);
      spent += price;
      claim(map, t.x, t.y, io.owner);
      claim(map, t.x + DX8[t.d], t.y + DY8[t.d], io.owner); // the tile at the end of a diagonal line also becomes the company's
    }
  }
  if (spent > 0) io.msg(`建設費 ${yen(spent)}`);
}
