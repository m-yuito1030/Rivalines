import type { Cmd, CmdResult } from '../../src/shared/protocol';
import type { CommandContext } from './context';
import { fail } from './util';
import { LISTING_DAYS, isForSale } from '../../src/shared/sim/facility/listings';
import { CONSULT } from '../../src/shared/sim/economy/consultTerms';
import { STAFF } from '../../src/shared/sim/economy/staff';
import { TRAINING } from '../../src/shared/sim/economy/economy';
import { acquireRival, divestRival } from '../../src/shared/sim/economy/rivals';
import { acquirePrice, assetValueFor, facilityValue, yen } from '../economyApi';

/** gift */
export function gift(cmd: Extract<Cmd, { t: 'gift' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { sim, co, who } = ctx;
  // Funding: send money to another company (within your own cash)
  const amount = Math.floor(Number(cmd.amount));
  if (!(amount >= 10_000)) return fail(tr('1万円以上を指定してください'));
  if (cmd.to === who || !sim.players.has(cmd.to)) return fail(tr('送り先が見つかりません'));
  if (!co.spend('gift-out', amount)) return fail(tr('資金が足りません(現金 {co})', { co: yen(co.cash) }));
  sim.playerCompany(cmd.to).earn('gift-in', amount);
  return { ok: true, msg: tr('{amount}を送金しました', { amount: yen(amount) }) };
}

/** fin */
export function fin(cmd: Extract<Cmd, { t: 'fin' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { sim, map, co, who } = ctx;
  // Only a real number is accepted: anything else would turn cash and debt into NaN
  const amount: unknown = cmd.amount ?? 0;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return fail(tr('入力した値が正しくありません'));
  const assets = assetValueFor(sim, who);
  if (cmd.op === 'payout') {
    if (![0, 0.2, 0.4].includes(amount)) return fail(tr('入力した値が正しくありません'));
    co.payout = amount;
    return { ok: true, msg: co.payout > 0 ? tr('配当性向を {co}% にしました', { co: Math.round(co.payout * 100) }) : tr('配当を行わない設定にしました') };
  }
  if (cmd.op === 'train') {
    const err = co.startTraining();
    return err ? fail(err) : { ok: true, msg: tr('従業員の研修を始めました({days}日後にレベル{to}になります)', { days: TRAINING.days, to: co.trainingPending!.to }) };
  }
  if (cmd.op === 'budget-hire' || cmd.op === 'budget-ad' || cmd.op === 'budget-edu') {
    if (!(STAFF.budgets as readonly number[]).includes(amount)) return fail(tr('入力した値が正しくありません'));
    co.staffBudget[cmd.op === 'budget-hire' ? 'hire' : cmd.op === 'budget-ad' ? 'ad' : 'edu'] = amount;
    return { ok: true, msg: tr('1日の予算を {amount} にしました', { amount: yen(amount) }) };
  }
  if (cmd.op === 'consult-on') {
    if (co.consult) return fail(tr('すでにコンサルと契約しています'));
    if (!co.spend('consult', CONSULT.fee)) return fail(tr('資金が足りません(コンサル料 {fee})', { fee: yen(CONSULT.fee) }));
    co.consult = { next: sim.day + CONSULT.days };
    return { ok: true, msg: tr('コンサルと契約しました({fee}を支払い、{days}日ごとに同額がかかります)', { fee: yen(CONSULT.fee), days: CONSULT.days }) };
  }
  if (cmd.op === 'consult-off') {
    if (!co.consult) return fail(tr('コンサルとは契約していません'));
    co.consult = undefined;
    return { ok: true, msg: tr('コンサルの契約を終えました') };
  }
  if (cmd.op === 'borrow') {
    const err = co.borrow(amount, co.credit, assets);
    return err ? fail(err) : { ok: true, msg: tr('{amount}を借り入れました', { amount: yen(amount) }) };
  }
  if (cmd.op === 'repay') {
    const paid = co.repay(amount === 0 ? Infinity : amount);
    return paid > 0 ? { ok: true, msg: tr('{paid}を返済しました', { paid: yen(paid) }) } : fail(tr('返済できません(現金不足または借入なし)'));
  }
  if (cmd.op === 'rival-buy' || cmd.op === 'rival-sell') {
    const r = sim.rivals.find((x) => x.id === cmd.id);
    if (!r) return fail(tr('会社が見つかりません'));
    if (cmd.op === 'rival-buy') {
      const err = acquireRival(co, r, map, who);
      return err ? fail(err) : { ok: true, msg: tr('{name}を買収しました({acquirePrice})', { name: r.name, acquirePrice: yen(acquirePrice(r)) }) };
    }
    const get = divestRival(co, r, who);
    return get > 0 ? { ok: true, msg: tr('{name}を手放しました({get})', { name: r.name, get: yen(get) }) } : fail(tr('傘下の会社ではありません'));
  }
  if (cmd.op === 'acquire' || cmd.op === 'sell') {
    const f = map.facilities.find((x) => x.id === cmd.id);
    if (!f) return fail(tr('施設が見つかりません'));
    const v = facilityValue(f);
    if (cmd.op === 'acquire') {
      if ((f.owner ?? 'player') === 'player' || f.owner === 'public') return fail(tr('この施設は買収できません(プレイヤーの施設と公共施設は対象外です)'));
      if (f.buyer !== undefined) return fail(tr('ほかの会社が購入の手続き中です'));
      const forSale = isForSale(f);
      if (!co.spend('acquire', v)) return fail(tr('資金が足りません(買収額 {v})', { v: yen(v) }));
      if (forSale) {
        // The property changes hands at the day close: the buyer earns and pays from the next day
        f.buyer = who;
        map.facilityVer++;
        return { ok: true, msg: tr('{name}を {v} で購入しました。収益と費用は、あすから自社のものになります', { name: f.name, v: yen(v) }) };
      }
      f.owner = 'player';
      f.playerId = who;
      f.listedDay = undefined;
      map.facilityVer++;
      return { ok: true, msg: tr('{name}を {v} で購入しました', { name: f.name, v: yen(v) }) };
    }
    if (f.playerId !== who) return fail(tr('自社の施設ではありません'));
    if (f.selling) return fail(tr('すでに売却の手続き中です'));
    const get = Math.round(v * 0.6);
    co.earn('sale', get);
    f.selling = true; // listed at the day close: today's sales and costs are still this company's
    map.facilityVer++;
    return {
      ok: true,
      msg: tr(
        '{name}を {get} で売却しました。きょうの収益と費用は自社のもので、あすから不動産物件として売りに出されます。{LISTING_DAYS}日間買い手がつかないと取り壊されて更地に戻ります',
        {
          name: f.name,
          get: yen(get),
          LISTING_DAYS,
        },
      ),
    };
  }
  return fail(tr('不正な操作です'));
}
