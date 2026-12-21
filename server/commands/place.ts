import type { Cmd, CmdResult } from '../../src/shared/protocol';
import type { CommandContext } from './context';
import { fail } from './util';
import { blockingRight } from '../../src/shared/sim/economy/auctions';
import { placeAirport } from '../../src/shared/world/airports';
import { AIRPORT_DESIGNS, AIRPORT_NAMES, AIRPORT_SIZES, type AirportSize, airportFootprint } from '../../src/shared/world/airportLayout';
import { planStation, subStationDigCost, validStationOptions } from '../../src/shared/world/stations';
import { STATIONMALL_RANGE, nearRailStop } from '../../src/shared/world/facilities';
import { DESIGN_COUNT, FACILITY_SPECS, FACILITY_TYPES, SPRITE_TYPES, facilityCost, facilityDims, placeFacility, planFacility } from '../../src/shared/world/facilities';
import type { FacilitySize, FacilityType } from '../../src/shared/world/facilities';
import { AIRPORT_PRICES, PRICES, yen } from '../economyApi';
import { canPlaceForm, isStopForm, STOP_FORM_NAMES } from '../../src/shared/sim/network/stopForm';

/** Why a stop cannot go on this tile (in plain words, for the message) */
function stopWhy(ctx: CommandContext, x: number, y: number, kind: 'road' | 'rail' | 'air'): string {
  const { map, tr } = ctx;
  if (!map.inBounds(x, y)) return tr('マップの外です');
  const i = map.idx(x, y);
  if (map.span.get(i)) return tr('橋・トンネルの上には置けません');
  if (kind === 'road') return tr('バス停は道路の上に置きます。先に道路を引くか、道路の上をクリックしてください');
  if (kind === 'rail') return tr('駅は直線の線路の上に置きます');
  return tr('空港のターミナルの上に置いてください');
}

/** ensureStop */
export function ensureStop(cmd: Extract<Cmd, { t: 'ensureStop' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, co, who } = ctx;
  if (!Number.isInteger(cmd.x) || !Number.isInteger(cmd.y) || !['road', 'rail', 'air'].includes(cmd.kind)) return fail(tr('不正な操作です'));
  if (!ctx.map.inBounds(cmd.x, cmd.y)) return fail(tr('マップの外です'));
  const under = typeof cmd.under === 'boolean' ? cmd.under : undefined;
  // The station on the side the player is looking at, or else the one on the other side
  const ex = t.stopAtTile(cmd.x, cmd.y, cmd.kind, under) ?? t.stopAtTile(cmd.x, cmd.y, cmd.kind);
  if (ex) return t.mayUse(ex, who) ? { ok: true, id: ex.id } : fail(tr('「{name}」は他社の停留所です。持ち主の許可がないと使えません', { name: ex.name }));
  // A new one goes on that side if there is track there
  const side = under !== undefined && ctx.map.railAt(ctx.map.node(ctx.map.idx(cmd.x, cmd.y), under)) ? under : undefined;
  const cost = cmd.kind === 'rail' ? PRICES.stationBase + PRICES.stationTile : PRICES.stop;
  if (!co.afford(cost)) return fail(tr('資金が足りません(新しい停留所 {cost})', { cost: yen(cost) }));
  const st = t.addStop(cmd.x, cmd.y, cmd.kind, side);
  if (!st) return fail(stopWhy(ctx, cmd.x, cmd.y, cmd.kind));
  co.spend('build', cost);
  return { ok: true, id: st.id, msg: tr('{name}を置きました({cost})', { name: st.name, cost: yen(cost) }) };
}

/** place */
export function place(cmd: Extract<Cmd, { t: 'place' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { sim, map, t, co, who, facOcc, charge } = ctx;
  const { tool, x, y } = cmd;
  if (!Number.isInteger(x) || !Number.isInteger(y)) return fail(tr('不正な操作です'));
  if (tool === 'stop') {
    const had = !!t.stopAtTile(x, y, 'road');
    if (cmd.stopForm !== undefined && !isStopForm(cmd.stopForm)) return fail(tr('不正な操作です'));
    // A form fits only some roads: normal and through stops a straight road, the road end form a dead end
    if (!had && cmd.stopForm && map.inBounds(x, y) && map.road.get(map.idx(x, y)) !== 0 && !canPlaceForm(cmd.stopForm, map.road.get(map.idx(x, y))))
      return fail(
        tr('「{form}」は{where}にだけ置けます', { form: tr(STOP_FORM_NAMES[cmd.stopForm]), where: cmd.stopForm === 'end' ? tr('行き止まりの道路の端') : tr('まっすぐな道路') }),
      );
    if (!had && !co.afford(PRICES.stop)) return fail(tr('資金が足りません(バス停 {PRICES})', { PRICES: yen(PRICES.stop) }));
    const st = t.addStop(x, y, 'road', undefined, had ? undefined : cmd.stopForm);
    if (!st) return fail(stopWhy(ctx, x, y, 'road'));
    if (!had) co.spend('build', PRICES.stop);
    // Only the first stop needs the "place one more" advice
    const mine = [...t.stops.values()].filter((s) => s.kind === 'road' && !s.waypoint && s.owner === st.owner).length;
    return {
      ok: true,
      id: st.id,
      msg: had
        ? tr('ここには、すでに{name}があります', { name: st.name })
        : mine < 2
          ? tr('{name}を置きました({cost})。もう1つ置いて、路線でつなぎます', { name: st.name, cost: yen(PRICES.stop) })
          : tr('{name}を置きました({cost})', { name: st.name, cost: yen(PRICES.stop) }),
    };
  }
  if (tool === 'substation' && cmd.opts) {
    // An underground station like a surface one: platform tracks and length, and a design. Tiles without subway track are dug at the chosen depth
    const o = cmd.opts;
    if (!validStationOptions(o)) return fail(tr('駅の設定が正しくありません'));
    const depth = Number(cmd.z) || 1;
    const plan = t.planUnder(x, y, o, depth);
    if (!plan.ok) return fail(tr('駅を置けません: {reason}', { reason: tr(plan.reason ?? '') }));
    const dig = subStationDigCost(plan);
    const joining = t.joinTarget(plan.info, true, cmd.join);
    const cost = (joining ? 0 : PRICES.stationBase) + PRICES.stationTile * plan.info.len * plan.info.tracks + dig;
    if (!co.afford(cost)) return fail(tr('資金が足りません(駅 {cost})', { cost: yen(cost) }));
    const r = t.addStation(x, y, o, depth, cmd.join);
    if (!r.stop) return fail(tr('駅を置けません: {reason}', { reason: tr(r.reason ?? '') }));
    co.spend('build', cost);
    if (r.joined)
      return {
        ok: true,
        id: r.stop.id,
        msg: tr('{name}を増築しました({tracks}番線・ホーム長{len}・{cost})。集客範囲を数え直しました', {
          name: r.stop.name,
          tracks: plan.info.tracks,
          len: plan.info.len,
          cost: yen(cost),
        }),
      };
    return {
      ok: true,
      id: r.stop.id,
      msg: tr('地下鉄の{name}を設置しました({tracks}番線・ホーム長{len}・深さ{depth}・{cost})。両端の地下鉄の線路を自分でつなぎます', {
        name: r.stop.name,
        tracks: plan.info.tracks,
        len: plan.info.len,
        depth: plan.depth,
        cost: yen(cost),
      }),
    };
  }
  if (tool === 'substation') {
    // An underground station: one tile on a straight subway track
    if (!map.inBounds(x, y)) return fail(tr('マップの外です'));
    const i = map.idx(x, y);
    if (!(map.subway.get(i) & 0x80)) return fail(tr('地下鉄の駅は、地下鉄の線路の上に置きます。先に「🚇 地下鉄」の「線路を引く」で線路を引いてください'));
    const r = map.railAt(map.node(i, true));
    if ((r & 0xf0) !== 0 || ((r & 15) !== 5 && (r & 15) !== 10)) return fail(tr('駅は、まっすぐな線路の上に置きます(曲がり角・分かれ道・斜めの所には置けません)'));
    const had = !!t.stopAtTile(x, y, 'rail', true);
    const cost = PRICES.stationBase + PRICES.stationTile;
    if (!had && !co.afford(cost)) return fail(tr('資金が足りません(駅 {cost})', { cost: yen(cost) }));
    const st = t.addStop(x, y, 'rail', true);
    if (!st) return fail(tr('停留所を置けません'));
    if (!had) co.spend('build', cost);
    return {
      ok: true,
      id: st.id,
      msg: had
        ? tr('ここには、すでに{name}があります', { name: st.name })
        : tr('地下鉄の{name}を置きました({cost})。2つ以上置いて、路線でつなぎます', { name: st.name, cost: yen(cost) }),
    };
  }
  if (tool === 'monostop' || tool === 'monodepot') {
    if (!map.inBounds(x, y) || !(map.mono.get(map.idx(x, y)) & 0x80)) return fail(tr('モノレールの線路の上に置いてください'));
    const own = map.monoOwner.get(map.idx(x, y));
    if (own && who && own !== who) return fail(tr('他社のモノレールの線路には置けません'));
    if (tool === 'monostop') {
      const had = !!t.stopAtTile(x, y, 'rail') && !!t.stopAtTile(x, y, 'rail')?.mono;
      if (!had && !co.afford(PRICES.monoStop)) return fail(tr('資金が足りません(モノレールの駅 {cost})', { cost: yen(PRICES.monoStop) }));
      const st = t.addMonoStop(x, y);
      if (!st) return fail(tr('モノレールの駅は、線がつながっている線路の上に置けます'));
      if (!had) co.spend('build', PRICES.monoStop);
      return {
        ok: true,
        id: st.id,
        msg: had
          ? tr('ここには、すでに{name}があります', { name: st.name })
          : tr('{name}を置きました({cost})。2つ以上置いて、路線でつなぎます', { name: st.name, cost: yen(PRICES.monoStop) }),
      };
    }
    const r = t.addMonoDepot(x, y);
    if (!r.depot) return fail(tr('車両基地を置けません: {reason}', { reason: tr(r.reason ?? '') }));
    if (!co.spend('build', PRICES.monoDepot)) {
      t.removeDepot(r.depot.id);
      return fail(tr('資金が足りません(車両基地 {cost})', { cost: yen(PRICES.monoDepot) }));
    }
    return { ok: true, id: r.depot.id, msg: tr('{name}を設置しました({cost})。タップして車両を購入できます', { name: r.depot.name, cost: yen(PRICES.monoDepot) }) };
  }
  if (tool === 'station') {
    const o = cmd.opts;
    if (!o) return fail(tr('駅の設定がありません'));
    if (!validStationOptions(o)) return fail(tr('駅の設定が正しくありません'));
    const plan = planStation(
      map,
      x,
      y,
      o,
      (i) =>
        !!(
          t.stopAtTile(i % map.size, Math.floor(i / map.size), 'road') ||
          t.stopAtTile(i % map.size, Math.floor(i / map.size), 'rail', false) ||
          t.stopAtTile(i % map.size, Math.floor(i / map.size), 'air')
        ),
    );
    const joining = plan.ok && !!t.joinTarget(plan.info, false, cmd.join);
    const cost = (joining ? 0 : PRICES.stationBase) + PRICES.stationTile * o.len * o.tracks;
    if (!co.afford(cost)) return fail(tr('資金が足りません(駅 {cost})', { cost: yen(cost) }));
    const r = t.addStation(x, y, o, undefined, cmd.join);
    if (!r.stop) return fail(tr('駅を置けません: {reason}', { reason: tr(r.reason ?? '') }));
    co.spend('build', cost);
    if (r.joined)
      return {
        ok: true,
        id: r.stop.id,
        msg: tr('{name}を増築しました({tracks}番線・ホーム長{len}・{cost})。集客範囲を数え直しました', { name: r.stop.name, tracks: o.tracks, len: o.len, cost: yen(cost) }),
      };
    return {
      ok: true,
      id: r.stop.id,
      msg: tr('{name}を設置しました({tracks}番線・ホーム長{len}・{cost})。両端の線路を自分でつなぎます', { name: r.stop.name, tracks: o.tracks, len: o.len, cost: yen(cost) }),
    };
  }
  if ((FACILITY_TYPES as string[]).includes(tool)) {
    const type = tool as FacilityType;
    const spec = FACILITY_SPECS[type];
    const sprite = SPRITE_TYPES.includes(type);
    if (blockingRight(sim.auctions, map.towns, who, type, x, y))
      return fail(tr('この街の{name}の独占権は他社が持っています(別の街に建てるか、次の競売に参加してください)', { name: spec.name }));
    // The player may choose any design and size (if unspecified: the largest size, with the design determined by location)
    const nDesign = DESIGN_COUNT[type] ?? 20;
    const size: FacilitySize = cmd.fac?.size ?? 'L';
    if (!['S', 'M', 'L'].includes(size)) return fail(tr('大きさが正しくありません'));
    if (cmd.fac && !(Number.isInteger(cmd.fac.design) && cmd.fac.design >= 0 && cmd.fac.design < nDesign)) return fail(tr('デザインが正しくありません'));
    const plan = planFacility(map, x, y, type, facOcc, sprite ? facilityDims(type, size) : undefined);
    if (!plan.ok) return fail(tr('{name}を建てられません: {reason}', { name: spec.name, reason: tr(plan.reason ?? '') }));
    if (type === 'stationmall' && !nearRailStop(t.stops.values(), plan, STATIONMALL_RANGE))
      return fail(tr('駅ビルは鉄道の駅から{STATIONMALL_RANGE}タイル以内にだけ建てられます', { STATIONMALL_RANGE }));
    const cost = sprite ? facilityCost(type, size) : spec.cost;
    const bad = charge(cost, 'build', spec.name);
    if (bad) return bad;
    const f = placeFacility(map, plan, type);
    f.playerId = who;
    if (sprite) {
      f.size = size;
      f.design = cmd.fac?.design ?? (plan.x0 * 31 + plan.y0 * 17 + f.id * 7) % nDesign;
    }
    return { ok: true, msg: tr('{name}を建設しました({cost})。{desc}', { name: f.name, cost: yen(cost), desc: spec.desc }) };
  }
  if (tool === 'depot') {
    const r = t.addDepot(x, y, cmd.kind, typeof cmd.under === 'boolean' ? cmd.under : undefined);
    if (!r.depot) return fail(tr('車両基地を置けません: {reason}', { reason: tr(r.reason ?? '') }));
    const cost = r.depot.kind === 'road' ? PRICES.depotRoad : r.depot.kind === 'rail' ? PRICES.depotRail : PRICES.depotAir;
    if (!co.spend('build', cost)) {
      t.removeDepot(r.depot.id);
      return fail(tr('資金が足りません(車両基地 {cost})', { cost: yen(cost) }));
    }
    return { ok: true, id: r.depot.id, msg: tr('{name}を設置しました({cost})。タップして車両を購入できます', { name: r.depot.name, cost: yen(cost) }) };
  }
  if (tool === 'waypoint') {
    if (!co.afford(PRICES.waypoint)) return fail(tr('資金が足りません'));
    const w = t.addWaypoint(x, y, typeof cmd.under === 'boolean' ? cmd.under : undefined);
    if (!w) return fail(tr('経由点は直線の線路(駅・他の経由点以外)にだけ置けます'));
    co.spend('build', PRICES.waypoint);
    return { ok: true, id: w.id, msg: tr('{name}を設置しました。路線作成中にクリックすると経路に追加できます', { name: w.name }) };
  }
  if (tool === 'signal') {
    if (!map.inBounds(x, y)) return fail(tr('マップの外です'));
    const below = t.railLayer(map.idx(x, y), typeof cmd.under === 'boolean' ? cmd.under : undefined);
    const before = t.signalMask(map.node(map.idx(x, y), below));
    if (before === 0 && !co.afford(PRICES.signal)) return fail(tr('資金が足りません(信号 {PRICES})', { PRICES: yen(PRICES.signal) }));
    const mk = t.cycleSignal(x, y, below);
    if (mk === null) return fail(tr('信号は直線の線路(駅・橋以外)にだけ置けます'));
    if (before === 0) co.spend('build', PRICES.signal);
    const names = [tr('北向き'), tr('東向き'), tr('南向き'), tr('西向き'), tr('北東向き'), tr('南東向き'), tr('南西向き'), tr('北西向き')];
    return { ok: true, msg: mk === 0 ? tr('信号を撤去しました') : tr('信号: {d}の列車用(一方向)', { d: names.filter((_, d) => mk & (1 << d)).join(tr('・')) }) };
  }
  if (tool === 'airport') {
    const size = AIRPORT_SIZES.includes(cmd.air?.size as AirportSize) ? (cmd.air!.size as AirportSize) : 'S';
    const axis = cmd.air?.axis === 'y' ? 'y' : 'x';
    const design = Number.isInteger(cmd.air?.design) && cmd.air!.design! >= 0 && cmd.air!.design! < AIRPORT_DESIGNS ? cmd.air!.design! : 0;
    const price = AIRPORT_PRICES[size];
    if (!co.afford(price)) return fail(tr('資金が足りません(空港 {PRICES})', { PRICES: yen(price) }));
    const a = placeAirport(map, x, y, size, axis, design);
    if (!a) {
      const { w, h } = airportFootprint(size, axis, design);
      return fail(tr('空港を置けません({w}×{h}の平らな空き地が必要です)', { w, h }));
    }
    co.spend('build', price);
    const st = t.addStop(a.x, a.y, 'air');
    return { ok: true, id: st?.id, msg: tr('空港({size})を建設しました({PRICES})', { size: tr(AIRPORT_NAMES[size].ja), PRICES: yen(price) }) };
  }
  return fail(tr('不正な操作です'));
}
