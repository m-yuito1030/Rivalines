import type { Cmd, CmdResult } from '../../src/shared/protocol';
import type { CommandContext } from './context';
import { MINT, clampName, fail } from './util';
import { SIMPLE_TIMETABLE } from './route';
import { clampCars, modelOf } from '../../src/shared/data/models';
import { vehiclePrice, yen } from '../economyApi';
import { isReservedName } from '../reservedNames';
import { validCenterShape } from '../../src/shared/world/vehicleCenter';
import type { CenterBuildPlan } from '../../src/shared/sim/network/centerOps';
import { SUB_DEPTH_MAX } from '../../src/shared/world/subway';

/** rename */
export function rename(cmd: Extract<Cmd, { t: 'rename' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, who } = ctx;
  const name = clampName(cmd.name);
  if (!name) return fail(tr('名前を入力してください'));
  if (cmd.kind === 'facility') {
    // Facilities: your own only. Names that could be mistaken for the operators or an official account are refused (the reason for the refusal is hidden, as for user and company names)
    const f = ctx.map.facilities.find((x) => x.id === cmd.id);
    if (!f) return fail(tr('施設が見つかりません'));
    if ((f.owner ?? 'player') !== 'player' || f.playerId !== who) return fail(tr('自社の施設ではありません'));
    if (isReservedName(name)) return fail(tr('この名前は使えません'));
    f.name = name;
    ctx.map.facilityVer++; // resend the facility list to everyone connected
    return { ok: true };
  }
  const e = cmd.kind === 'stop' ? t.stops.get(cmd.id) : t.depots.get(cmd.id);
  if (!e) return fail(tr('停留所または車両基地が見つかりません'));
  if (e.owner && e.owner !== who) return fail(tr('他社のものは名前を変えられません'));
  e.name = name;
  t.version++;
  return { ok: true };
}

/** buyVehicle */
export function buyVehicle(cmd: Extract<Cmd, { t: 'buyVehicle' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { sim, t, co, who, mine } = ctx;
  const r = t.routes.get(cmd.routeId);
  if (!mine(r)) return fail(tr('自社の路線ではありません'));
  const depot = cmd.depotId !== undefined ? t.depots.get(cmd.depotId) : t.nearestDepot(r.id, who);
  if (!depot) return fail(tr('車両基地がありません。先に車両基地を置いてください'));
  if (depot.owner && depot.owner !== who) return fail(tr('他社の車両基地は使えません'));
  const m = modelOf(cmd.modelId);
  if (m.freight && !ctx.sim.industry) return fail(tr('このワールドでは貨物を運べません'));
  const cars = m.mode === 'rail' ? clampCars(m, cmd.cars) : 1;
  const price = vehiclePrice(m, cars);
  if (!co.afford(price)) return fail(tr('資金が足りません(車両 {price} / 現金 {co})。経営画面(F)で融資を受けられます', { price: yen(price), co: yen(co.cash) }));
  const res = t.buyVehicle(depot.id, r.id, m.id, cars, sim.tick);
  if (!res.vehicle) return fail(tr('購入できません: {reason}', { reason: tr(res.reason ?? '') }));
  co.spend('vehicle', price);
  return { ok: true, id: res.vehicle.id, msg: tr('{name}を購入しました({price})。路線のオーダーで運行します', { name: m.name, price: yen(price) }) };
}

/** buyStock: buy a vehicle into the depot's siding */
export function buyStock(cmd: Extract<Cmd, { t: 'buyStock' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, co, who } = ctx;
  const depot = t.depots.get(cmd.depotId);
  if (!depot) return fail(tr('車両基地がありません'));
  if (depot.owner && depot.owner !== who) return fail(tr('他社の車両基地は使えません'));
  const m = modelOf(cmd.modelId);
  if (m.freight && !ctx.sim.industry) return fail(tr('このワールドでは貨物を運べません'));
  const cars = m.mode === 'rail' ? clampCars(m, cmd.cars) : 1;
  const price = vehiclePrice(m, cars);
  if (!co.afford(price)) return fail(tr('資金が足りません(車両 {price} / 現金 {co})。経営画面(F)で融資を受けられます', { price: yen(price), co: yen(co.cash) }));
  const res = t.buyToStock(depot.id, m.id, cars);
  if (!res.stock) return fail(tr('購入できません: {reason}', { reason: tr(res.reason ?? '') }));
  co.spend('vehicle', price);
  const params = { name: m.name, price: yen(price) };
  return { ok: true, id: res.stock.id, msg: depot.center ? tr('{name}を購入し、番線に入れました({price})', params) : tr('{name}を購入し、留置線に入れました({price})', params) };
}

/** assignStock: send a parked vehicle out onto one of the company's routes */
export function assignStock(cmd: Extract<Cmd, { t: 'assignStock' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { sim, t, who, mine } = ctx;
  const depot = t.depots.get(cmd.depotId);
  if (!depot || (depot.owner && depot.owner !== who)) return fail(tr('自社の車両基地ではありません'));
  const r = t.routes.get(cmd.routeId);
  if (!mine(r)) return fail(tr('自社の路線ではありません'));
  const res = t.assignStock(depot.id, cmd.stockId, r.id, sim.tick);
  if (!res.vehicle) return fail(tr('出庫できません: {reason}', { reason: tr(res.reason ?? '') }));
  return { ok: true, id: res.vehicle.id, msg: tr('{name}へ出庫しました。路線のオーダーで運行します', { name: r.name }) };
}

/** Vehicles still parked in a depot that is being removed: pay their price back to the company */
export function refundStock(depot: { stock?: { modelId: string; cars: number }[] }, ctx: CommandContext): number {
  let sum = 0;
  for (const sv of depot.stock ?? []) {
    const m = modelOf(sv.modelId);
    sum += vehiclePrice(m, m.mode === 'rail' ? sv.cars : 1);
  }
  if (sum > 0) ctx.co.earn('sale', sum);
  return sum;
}

/** vehPlan */
export function vehPlan(cmd: Extract<Cmd, { t: 'vehPlan' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t } = ctx;
  const plan = t.planAhead(Number(cmd.id), 3);
  return plan ? { ok: true, data: plan } : fail(tr('車両が見つかりません'));
}

/** vehOffset */
export function vehOffset(cmd: Extract<Cmd, { t: 'vehOffset' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, mine } = ctx;
  const v = t.vehicles.find((x) => x.id === cmd.id);
  if (!v || !mine(t.routes.get(v.routeId))) return fail(tr('自社の車両ではありません'));
  if (!Number.isFinite(cmd.offset)) return fail(tr('不正な操作です'));
  if (t.routes.get(v.routeId)!.svc) return fail(tr(SIMPLE_TIMETABLE));
  const P = t.routes.get(v.routeId)!.period;
  v.offset = Math.round((((cmd.offset % P) + P) % P) / MINT) * MINT;
  t.version++;
  return { ok: true };
}

/**
 * Pay for a center or a track: the build payments, plus a money entry each for the levelling and the removal of buildings (when not 0).
 * The center itself is not booked as infrastructure, since its valuation already counts it in net worth; the levelling and the removal are (E-staff-money.md 2)
 */
function payCenter(ctx: CommandContext, cost: CenterBuildPlan['cost']): void {
  const { co } = ctx;
  const clear = cost.total - cost.build;
  co.pay('build', Math.round(cost.build * co.buildMul), { infra: false });
  co.pay('build', Math.round(clear * co.buildMul));
  // The entries show what was actually paid (a national policy can make building cheaper or dearer)
  if (cost.terraform) co.detail('terraform', Math.round(cost.terraform * co.buildMul));
  if (cost.demolish) co.detail('demolish', Math.round(cost.demolish * co.buildMul));
}

/** The breakdown for the reply (left out when nothing was cleared: the reply is as before) */
const breakdown = (cost: CenterBuildPlan['cost']) => ({
  total: yen(cost.total),
  build: yen(cost.build),
  terraform: yen(cost.terraform),
  demolish: yen(cost.demolish),
});

/** buildCenter: a vehicle center with its tracks. On the surface, town buildings in the way are removed and the ground is levelled first (R-42) */
export function buildCenter(cmd: Extract<Cmd, { t: 'buildCenter' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, co } = ctx;
  if (!Number.isInteger(cmd.x) || !Number.isInteger(cmd.y) || !validCenterShape(cmd.shape)) return fail(tr('車両センターの設定が正しくありません'));
  const under = cmd.under === true;
  const depth = under ? Math.max(1, Math.min(SUB_DEPTH_MAX, Math.round(Number(cmd.z)) || 1)) : undefined;
  // Plan, check the money, then build: all in this one command, so the map does not change in between
  const p = t.centers.planAdd(cmd.x, cmd.y, cmd.shape, under);
  if (p.reason) return fail(tr('車両センターを建てられません: {reason}', { reason: tr(p.reason) }));
  const { cost } = p;
  if (!co.afford(cost.total)) return fail(tr('資金が足りません(車両センター {cost})', { cost: yen(cost.total) }));
  const depot = t.centers.commit(cmd.x, cmd.y, cmd.shape, p.plan, depth);
  payCenter(ctx, cost);
  const msg =
    cost.total === cost.build
      ? tr('{name}を建てました({cost})。出入口を本線につないでください', { name: depot.name, cost: yen(cost.total) })
      : tr('{name}を建てました(合計 {total}。建設 {build}・整地 {terraform}・建物の撤去 {demolish})。出入口を本線につないでください', { name: depot.name, ...breakdown(cost) });
  return { ok: true, id: depot.id, msg };
}

/** centerTracks: add or take up one track. An added track clears its tiles the same way as a new center */
export function centerTracks(cmd: Extract<Cmd, { t: 'centerTracks' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, co, who } = ctx;
  const d = t.depots.get(cmd.depotId);
  if (!d?.center || (d.owner && d.owner !== who)) return fail(tr('自社の車両センターではありません'));
  if (cmd.delta !== 1 && cmd.delta !== -1) return fail(tr('不正な操作です'));
  if (cmd.delta === -1) {
    const r = t.centers.removeTrack(d.id);
    if (r.reason) return fail(tr('番線を変えられません: {reason}', { reason: tr(r.reason) }));
    return { ok: true, msg: tr('番線を1本減らしました') };
  }
  const p = t.centers.planTrack(d.id);
  if (p.reason) return fail(tr('番線を変えられません: {reason}', { reason: tr(p.reason) }));
  const { cost } = p;
  if (!co.afford(cost.total)) return fail(tr('資金が足りません(番線 {cost})', { cost: yen(cost.total) }));
  t.centers.commitTrack(d, p.plan);
  payCenter(ctx, cost);
  const msg =
    cost.total === cost.build
      ? tr('番線を1本増やしました({cost})', { cost: yen(cost.total) })
      : tr('番線を1本増やしました(合計 {total}。番線 {build}・整地 {terraform}・建物の撤去 {demolish})', breakdown(cost));
  return { ok: true, msg };
}

/** toDepot: send a train back to a vehicle center */
export function toDepot(cmd: Extract<Cmd, { t: 'toDepot' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, mine } = ctx;
  const v = t.vehicles.find((x) => x.id === cmd.vehicleId);
  if (!v || !mine(t.routes.get(v.routeId))) return fail(tr('自社の車両ではありません'));
  if (v.mode !== 'rail') return fail(tr('車両センターに戻せるのは電車だけです'));
  const d = t.centers.homeFor(v);
  if (!d) return fail(tr('入れる車両センターがありません。空いている番線があり、線路がつながっている必要があります'));
  v.home = d.id;
  t.version++;
  return { ok: true, msg: tr('次の駅に着いたら、{name}に入ります', { name: d.name }) };
}
