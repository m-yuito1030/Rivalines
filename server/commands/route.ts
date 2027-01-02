import type { Cmd, CmdResult } from '../../src/shared/protocol';
import type { CommandContext } from './context';
import { MAX_ORDERS_PER_ROUTE, MAX_ROUTES_PER_PLAYER, MINT, clampName, fail, finite } from './util';
import { refundStock } from './fleet';
import { clampCars, freightMismatch, modelOf } from '../../src/shared/data/models';
import { TX_METHODS } from '../../src/shared/protocol';
import { clampFareMul } from '../../src/shared/sim/network/fares';
import { DAY_TICKS, RANKS } from '../../src/shared/sim/network/transit';
import type { OrderCond, Route } from '../../src/shared/sim/network/transit';
import { SHARP_ROUTE } from '../../src/shared/sim/network/orderEditor';
import { vehiclePrice, yen } from '../economyApi';

/** Why a route on the simple timetable refuses a change to single departure times */
export const SIMPLE_TIMETABLE = 'この路線の発車時刻は、運行間隔と始発・最終から決まります。ダイヤの画面で変更してください';

/** If the player's routes are at the cap, a failure result (check before an action that adds routes) */
function routeLimit(ctx: CommandContext): CmdResult | null {
  const tr = ctx.tr;
  let n = 0;
  for (const r of ctx.t.routes.values()) if (r.owner === ctx.who) n++;
  return n >= MAX_ROUTES_PER_PLAYER ? fail(tr('路線は1社{MAX_ROUTES_PER_PLAYER}本までです', { MAX_ROUTES_PER_PLAYER })) : null;
}

/** routeCreate */
export function routeCreate(cmd: Extract<Cmd, { t: 'routeCreate' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, who } = ctx;
  if (!Array.isArray(cmd.stops) || cmd.stops.length > 200 || !cmd.stops.every((s) => Number.isInteger(s))) return fail(tr('停留所の指定が正しくありません'));
  const full = routeLimit(ctx);
  if (full) return full;
  if (new Set(cmd.stops).size < 2) return fail(tr('路線には異なる停留所を2つ以上選んでください'));
  const foreign = cmd.stops.map((id) => t.stops.get(id)).find((s) => s && !t.mayUse(s, who));
  if (foreign) return fail(tr('「{name}」は他社の停留所です。持ち主の許可がないと路線に使えません', { name: foreign.name }));
  if (cmd.freight && !ctx.sim.industry) return fail(tr('このワールドでは貨物を運べません'));
  if (cmd.freight) {
    // Bus stops only, or surface stations only (subway stations do not handle cargo)
    const stops = cmd.stops.map((id) => t.stops.get(id));
    const kind = stops[0]?.kind;
    if (!stops.every((s) => s && s.kind === kind && (kind === 'road' || (kind === 'rail' && !s.under))))
      return fail(tr('貨物の路線は、バス停だけか、地上の駅だけで作れます(地下鉄の駅は使えません)'));
  }
  if (t.planner.sharpSpots(cmd.stops.map((stopId) => ({ stopId }))).size) return fail(tr(SHARP_ROUTE));
  const r = t.addRoute(cmd.stops, !!cmd.freight);
  return r
    ? {
        ok: true,
        id: r.id,
        msg: r.freight
          ? tr('貨物の路線「{name}」を作りました。「＋車両」で貨物の車両を買うと走り出します', { name: r.name })
          : tr('路線「{name}」を作りました。路線パネルの「＋車両」で車両を買うと走り出します', { name: r.name }),
      }
    : fail(tr('路線を作れません(同じ種別の停留所を2つ以上選んでください)'));
}

/** Argument kinds for tx: id = integer ID/index / dir = +1 or -1 / num = finite number */
const TX_ARGS: Record<(typeof TX_METHODS)[number], ('id' | 'dir' | 'num')[]> = {
  removeRoute: ['id'],
  shareRoute: ['id'],
  unshareRoute: ['id'],
  removeDepot: ['id'],
  removeVehicle: ['id'],
  removeResting: ['id'],
  departHeld: ['id'],
  moveOrder: ['id', 'id', 'dir'],
  insertOrder: ['id', 'id', 'id'],
  removeOrder: ['id', 'id'],
  autoTimetable: ['id', 'num'],
  splitTrain: ['id', 'id'],
  coupleTrains: ['id', 'id'],
};
/** Whether the tx arguments `a` have the fixed shape (count, integers, direction, finite numbers) for method m */
export function validTxArgs(m: string, a: unknown): boolean {
  const spec = (TX_ARGS as Record<string, ('id' | 'dir' | 'num')[] | undefined>)[m];
  if (!spec || !Array.isArray(a) || a.length !== spec.length) return false;
  return spec.every((kind, i) => (kind === 'id' ? Number.isSafeInteger(a[i]) : kind === 'dir' ? a[i] === 1 || a[i] === -1 : typeof a[i] === 'number' && Number.isFinite(a[i])));
}

/** tx */
export function tx(cmd: Extract<Cmd, { t: 'tx' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { sim, t, who, mine } = ctx;
  if (!TX_METHODS.includes(cmd.m)) return fail(tr('不正な操作です'));
  const a = cmd.a;
  // Arguments are checked strictly per method (count, type, range) so that fractions, NaN, strings, or extra arguments cannot corrupt ordering or vehicle numbers
  if (!validTxArgs(cmd.m, a)) return fail(tr('不正な操作です'));
  const vehOwner = (vid: number) => t.routes.get(t.vehicles.find((v) => v.id === vid)?.routeId ?? -1)?.owner;
  switch (cmd.m) {
    case 'removeDepot': {
      const d = t.depots.get(a[0]);
      if (!d || d.owner !== who) return fail(tr('自社の車両基地ではありません'));
      if (d.center && d.stock?.length) return fail(tr('電車が止まっている車両センターは撤去できません。先に電車を路線に出してください'));
      refundStock(d, ctx);
      t.removeDepot(a[0]);
      return { ok: true };
    }
    case 'removeVehicle':
    case 'splitTrain':
    case 'departHeld':
      if (vehOwner(a[0]) !== who) return fail(tr('自社の車両ではありません'));
      break;
    case 'coupleTrains':
      if (vehOwner(a[0]) !== who || vehOwner(a[1]) !== who) return fail(tr('自社の車両ではありません'));
      break;
    default:
      if (!mine(t.routes.get(a[0]))) return fail(tr('自社の路線ではありません'));
  }
  let res: unknown;
  switch (cmd.m) {
    case 'removeRoute':
      t.removeRoute(a[0]);
      res = true;
      break;
    case 'moveOrder':
      res = t.moveOrder(a[0], a[1], a[2] as -1 | 1);
      break;
    case 'insertOrder':
      if ((t.routes.get(a[0])?.orders.length ?? 0) >= MAX_ORDERS_PER_ROUTE) return fail(tr('1つの路線のオーダーは{MAX_ORDERS_PER_ROUTE}個までです', { MAX_ORDERS_PER_ROUTE }));
      res = t.insertOrder(a[0], a[1], a[2]);
      break;
    case 'removeOrder':
      res = t.removeOrder(a[0], a[1]);
      break;
    case 'shareRoute': {
      const full = routeLimit(ctx);
      if (full) return full;
      res = t.shareRoute(a[0]);
      break;
    }
    case 'unshareRoute':
      t.unshareRoute(a[0]);
      res = true;
      break;
    case 'autoTimetable':
      res = t.autoTimetable(a[0], a[1]);
      if (res) t.syncOrders(a[0]);
      else return fail(tr('時刻表を作れません(経路が見つからない区間があります)'));
      break;
    case 'removeVehicle':
      t.removeVehicle(a[0]);
      res = true;
      break;
    case 'removeResting':
      res = !!t.routes.get(a[0])?.rest?.pop();
      if (!res) return fail(tr('車両基地で待機している車両がありません'));
      t.version++;
      break;
    case 'splitTrain':
      res = t.splitTrain(a[0], a[1], sim.tick);
      if (!res) return fail(tr('分割できません(後ろに線路が足りない/停車中でない)'));
      break;
    case 'departHeld':
      res = t.departHeld(a[0], sim.tick);
      if (!res) return fail(tr('この編成は待機中ではないため、出発できません'));
      break;
    case 'coupleTrains':
      res = t.coupleTrains(a[0], a[1]);
      if (!res) return fail(tr('連結できません(端がつながっていない/両数が多すぎる)'));
      break;
  }
  if (res && typeof res === 'object' && 'ok' in res && !(res as { ok: boolean }).ok)
    return fail((res as { reason?: string }).reason ?? tr('処理に失敗しました。もう一度お試しください'));
  return { ok: true, id: res && typeof res === 'object' && 'id' in res ? (res as { id: number }).id : undefined };
}

/** routeSet */
export function routeSet(cmd: Extract<Cmd, { t: 'routeSet' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, mine } = ctx;
  const r = t.routes.get(cmd.routeId);
  if (!mine(r)) return fail(tr('自社の路線ではありません'));
  const p = cmd.patch;
  if (p.name !== undefined) r.name = clampName(p.name) || r.name;
  if (p.modelId !== undefined) {
    const m = modelOf(p.modelId);
    if (m.mode !== r.mode) return fail(tr('種別が違います'));
    const mixed = freightMismatch(m, r.freight);
    if (mixed) return fail(tr(mixed));
    const why = t.wrongTrack(
      m,
      r.orders.map((o) => o.stopId),
    );
    if (why) return fail(tr(why));
    r.modelId = m.id;
    r.cars = m.defaultCars;
  }
  if (p.cars !== undefined) r.cars = clampCars(modelOf(r.modelId), Number(p.cars));
  if (p.fareMul !== undefined && !Number.isFinite(Number(p.fareMul))) return fail(tr('運賃の倍率が不正です'));
  if (p.fareMul !== undefined) r.fareMul = clampFareMul(p.fareMul) === 1 ? undefined : clampFareMul(p.fareMul);
  if (p.period !== undefined && Number(p.period) > 0) {
    if (r.svc) return fail(tr(SIMPLE_TIMETABLE));
    // The service period is only accepted between 15 minutes and 7 days (ticks), so extreme values cannot break the timetable
    r.period = Math.max(DAY_TICKS / 96, Math.min(DAY_TICKS * 7, Number(p.period)));
    t.syncOrders(r.id);
  }
  t.version++;
  return { ok: true };
}

/** orderSet */
export function orderSet(cmd: Extract<Cmd, { t: 'orderSet' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, mine } = ctx;
  const r = t.routes.get(cmd.routeId);
  if (!mine(r)) return fail(tr('自社の路線ではありません'));
  const o = Number.isInteger(cmd.index) ? r.orders[cmd.index] : undefined;
  if (!o) return fail(tr('オーダーがありません'));
  const p = cmd.patch;
  if (r.svc && (p.kind === 'timed' || p.departTod !== undefined)) return fail(tr(SIMPLE_TIMETABLE));
  if (typeof p.pass === 'boolean') {
    const stopsHere = r.orders.filter((x, i) => i !== cmd.index && !x.pass && !t.stops.get(x.stopId)?.waypoint).length;
    if (p.pass && (t.stops.get(o.stopId)?.waypoint || stopsHere < 2)) return fail(tr('停車する駅が2つ未満になるため通過にできません'));
    const after = r.orders.map((x, i) => (i === cmd.index ? { ...x, pass: p.pass ? true : undefined } : x));
    if (t.planner.sharpAdded(r.orders, after)) return fail(tr(SHARP_ROUTE));
    o.pass = p.pass ? true : undefined;
    r.legMeasured = undefined;
  }
  if (p.kind === 'dwell' || p.kind === 'full' || p.kind === 'timed') o.kind = p.kind;
  if (typeof p.dwell === 'number') o.dwell = Math.max(10, Math.min(6000, p.dwell));
  if (typeof p.maxWait === 'number') o.maxWait = Math.max(10, Math.min(36000, p.maxWait));
  if (typeof p.departTod === 'number' && Number.isFinite(p.departTod)) o.departTod = Math.max(0, Math.min(DAY_TICKS - 1, p.departTod));
  if ('cond' in p) {
    const c = p.cond as { kind?: string; op?: string; value?: number; to?: number } | null;
    const cond: OrderCond | undefined =
      c && (c.kind === 'load' || c.kind === 'wait' || c.kind === 'tod') && (c.op === 'ge' || c.op === 'lt')
        ? { kind: c.kind, op: c.op, value: Number(c.value) || 0, to: Math.max(0, Math.min(r.orders.length - 1, Number(c.to) || 0)) }
        : undefined;
    const after = r.orders.map((x, i) => (i === cmd.index ? { ...x, cond } : x));
    if (cond && t.planner.sharpAdded(r.orders, after)) return fail(tr(SHARP_ROUTE));
    o.cond = cond;
  }
  t.service.refresh(r);
  t.syncOrders(r.id);
  t.version++;
  return { ok: true };
}

/** routeClone */
export function routeClone(cmd: Extract<Cmd, { t: 'routeClone' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, mine } = ctx;
  const src = t.routes.get(cmd.routeId);
  if (!mine(src)) return fail(tr('自社の路線ではありません'));
  const full = routeLimit(ctx);
  if (full) return full;
  const copy = t.cloneRoute(src.id, !!cmd.reverse, Math.round(finite(cmd.shiftMin)) * MINT);
  return copy ? { ok: true, id: copy.id, msg: tr('「{name}」を作りました。車両は車両基地から購入してください', { name: copy.name }) } : fail(tr('路線を複製できませんでした'));
}

/** routeRank */
export function routeRank(cmd: Extract<Cmd, { t: 'routeRank' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, mine } = ctx;
  const src = t.routes.get(cmd.routeId);
  if (!mine(src)) return fail(tr('自社の路線ではありません'));
  const rank = Math.round(Number(cmd.rank));
  if (!(rank >= 0 && rank < RANKS.length)) return fail(tr('種別が不正です'));
  let target: Route | null = src;
  if (cmd.copy) {
    const full = routeLimit(ctx);
    if (full) return full;
    target = t.cloneRoute(src.id, false, Math.round(finite(cmd.shiftMin ?? 5, 5)) * MINT);
    if (!target) return fail(tr('路線を複製できませんでした'));
    target.name = `${src.name.replace(/\((複製|\+\d+分)\)$/, '')}(${RANKS[rank].name})`;
  }
  const ranked = t.applyRank(target.id, rank);
  if (ranked !== true) {
    if (target !== src) t.removeRoute(target.id); // do not leave the copy behind
    return fail(tr(ranked === 'sharp' ? SHARP_ROUTE : '種別を設定できません'));
  }
  return {
    ok: true,
    id: target.id,
    msg: tr('{name}にしました(停車駅 {length}/{length2})。通過駅は各駅の「通過」で変えられます', {
      name: RANKS[rank].name,
      length: target.orders.filter((o) => !o.pass && !t.stops.get(o.stopId)?.waypoint).length,
      length2: target.orders.length,
    }),
  };
}

/** orderShift */
export function orderShift(cmd: Extract<Cmd, { t: 'orderShift' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, mine } = ctx;
  const r = t.routes.get(cmd.routeId);
  if (!mine(r)) return fail(tr('自社の路線ではありません'));
  if (!Number.isSafeInteger(cmd.from)) return fail(tr('不正な操作です'));
  const delta = Math.round(finite(cmd.delta));
  const at = r.orders[cmd.from];
  // On a simple timetable every train of the route waits longer at that stop
  if (r.svc && at) at.dwell = Math.max(10, Math.min(6000, at.dwell + delta));
  for (let i = Math.max(0, cmd.from); i < r.orders.length; i++) {
    const o = r.orders[i];
    if (o.kind === 'timed') o.departTod = (((o.departTod + delta) % DAY_TICKS) + DAY_TICKS) % DAY_TICKS;
  }
  t.service.refresh(r);
  t.syncOrders(r.id);
  t.version++;
  return { ok: true };
}

/** routeReplace */
export function routeReplace(cmd: Extract<Cmd, { t: 'routeReplace' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { t, co, mine } = ctx;
  const r = t.routes.get(cmd.routeId);
  if (!mine(r)) return fail(tr('自社の路線ではありません'));
  const m = modelOf(r.modelId);
  const why = t.wrongTrack(
    m,
    r.orders.map((o) => o.stopId),
  );
  if (why) return fail(tr(why));
  let changed = 0;
  let paid = 0;
  for (const v of t.vehicles.filter((x) => x.routeId === r.id)) {
    if (v.modelId === m.id) continue;
    const oldM = modelOf(v.modelId);
    if (oldM.mode !== m.mode) continue;
    const cars = m.mode === 'rail' ? clampCars(m, v.cars) : 1;
    if (m.mode === 'rail' && cars !== v.cars) continue; // do not swap to a model with a different car count (it would change the train length)
    const net_ = vehiclePrice(m, cars) - vehiclePrice(oldM, v.cars) * 0.5;
    if (net_ > 0 && !co.afford(net_)) return { ok: changed > 0, msg: tr('資金が足りません。{changed}両を置き換えました({paid})', { changed, paid: yen(paid) }) };
    if (net_ > 0) co.spend('vehicle', net_);
    else co.earn('sale', -net_);
    paid += net_;
    v.modelId = m.id;
    v.cap = m.cap * cars;
    v.speed = m.speed;
    v.load = Math.min(v.load, v.cap);
    changed++;
  }
  // The ones in the depot too
  for (const x of r.rest ?? []) {
    const oldM = modelOf(x.modelId);
    const cars = m.mode === 'rail' ? clampCars(m, x.cars) : 1;
    if (x.modelId === m.id || oldM.mode !== m.mode || (m.mode === 'rail' && cars !== x.cars)) continue;
    const diff = vehiclePrice(m, cars) - vehiclePrice(oldM, x.cars) * 0.5;
    if (diff > 0 && !co.afford(diff)) return { ok: changed > 0, msg: tr('資金が足りません。{changed}両を置き換えました({paid})', { changed, paid: yen(paid) }) };
    if (diff > 0) co.spend('vehicle', diff);
    else co.earn('sale', -diff);
    paid += diff;
    x.modelId = m.id;
    changed++;
  }
  t.version++;
  return changed
    ? { ok: true, msg: tr('{changed}両を「{name}」に置き換えました(差額 {paid}。旧車両は評価額の50%で下取り)', { changed, name: m.name, paid: yen(paid) }) }
    : fail(tr('置き換える車両がありません(すでに同じ車種、または両数が合いません)'));
}
