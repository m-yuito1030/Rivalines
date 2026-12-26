import type { Cmd, CmdResult, ServicePlan } from '../../src/shared/protocol';
import { MAX_INTERVAL, MAX_SERVICE_VEHICLES } from '../../src/shared/sim/network/service';
import { vehiclePrice, yen } from '../economyApi';
import type { CommandContext } from './context';
import { fail } from './util';

/** servicePlan: how long a lap takes and what more vehicles would cost, for the preview on the timetable screen */
export function servicePlan(cmd: Extract<Cmd, { t: 'servicePlan' }>, ctx: CommandContext): CmdResult {
  const { t, tr, mine } = ctx;
  const r = t.routes.get(cmd.routeId);
  if (!mine(r)) return fail(tr('自社の路線ではありません'));
  const m = t.service.measure(r);
  const tight = t.service.measure(r, false);
  if (!m || !tight) return fail(tr('時刻表を作れません(経路が見つからない区間があります)'));
  const { model, cars } = t.service.newVehicle(r);
  const why = t.service.cannotAdd(r);
  const line = t.service.limits(r);
  const data: ServicePlan = {
    ...m,
    tight,
    ...(line ? { line } : {}),
    have: t.service.count(r),
    stock: t.service.usableStock(r).length,
    price: vehiclePrice(model, cars),
    ...(why ? { blocked: tr(why) } : {}),
  };
  return { ok: true, data };
}

/** routeService: put a route on the simple timetable, with the vehicles it takes */
export function routeService(cmd: Extract<Cmd, { t: 'routeService' }>, ctx: CommandContext): CmdResult {
  const { t, tr, co, sim, mine } = ctx;
  const r = t.routes.get(cmd.routeId);
  if (!mine(r)) return fail(tr('自社の路線ではありません'));
  const { interval, first, last } = cmd;
  if (!Number.isInteger(interval) || interval < 1 || interval > MAX_INTERVAL) return fail(tr('運行間隔は1〜{max}分で入力してください', { max: MAX_INTERVAL }));
  if (!Number.isInteger(first) || first < 0 || first >= 1440 || (last !== null && (!Number.isInteger(last) || last < first || last >= first + 1440)))
    return fail(tr('始発と最終の時刻を入力してください'));
  const s = { interval, first, last };
  const m = t.service.planFor(r, s);
  if (!m) return fail(tr('時刻表を作れません(経路が見つからない区間があります)'));
  const need = m.need;
  if (need > MAX_SERVICE_VEHICLES) return fail(tr('車両が{need}台必要です。1つの路線は{max}台までなので、運行間隔を長くしてください', { need, max: MAX_SERVICE_VEHICLES }));
  // Everything is checked before anything is bought: the timetable starts with all its vehicles or not at all
  const short = Math.max(0, need - t.service.count(r));
  const buy = Math.max(0, short - t.service.usableStock(r).length);
  const { model, cars } = t.service.newVehicle(r);
  const cost = buy * vehiclePrice(model, cars);
  if (buy > 0) {
    const why = t.service.cannotAdd(r);
    if (why) return fail(tr('購入できません: {reason}', { reason: tr(why) }));
    if (model.freight && !sim.industry) return fail(tr('このワールドでは貨物を運べません'));
    if (!co.afford(cost)) return fail(tr('資金が足りません(車両 {price} / 現金 {co})。経営画面(F)で融資を受けられます', { price: yen(cost), co: yen(co.cash) }));
  }
  t.service.set(r, s, sim.tick);
  t.service.takeStock(r, short - buy);
  for (let i = 0; i < buy; i++) t.service.addNew(r);
  if (cost > 0) co.spend('vehicle', cost);
  return {
    ok: true,
    msg: buy > 0 ? tr('{n}台を購入しました({price})。{interval}分間隔で運行します', { n: buy, price: yen(cost), interval }) : tr('{interval}分間隔で運行します', { interval }),
  };
}
