import type { Cmd, CmdResult } from '../../src/shared/protocol';
import type { CommandContext } from './context';
import { fail } from './util';
import { LISTING_DAYS, isForSale } from '../../src/shared/sim/facility/listings';
import { STAFF } from '../../src/shared/sim/economy/staff';
import { assetValueFor, facilityValue, yen } from '../economyApi';

/** gift */
export function gift(cmd: Extract<Cmd, { t: 'gift' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { sim, co, who } = ctx;
  // Funding: send money to another company (within your own cash)
  const amount = Math.floor(Number(cmd.amount));
  if (!(amount >= 10_000)) return fail(tr('1万円以上を指定してください'));
  if (cmd.to === who || !sim.players.has(cmd.to)) return fail(tr('送り先が見つかりません'));
  if (!co.spend('gift-out', amount)) return fail(tr('資金が足りません(現金 {co})', { co: yen(co.cash) }));
  co.detail('gift_out', amount, { counterpartId: cmd.to });
  const to = sim.playerCompany(cmd.to);
  to.earn('gift-in', amount);
  to.detail('gift_in', amount, { counterpartId: who });
  return { ok: true, msg: tr('{amount}を送金しました', { amount: yen(amount) }) };
}

/** fin */
export function fin(cmd: Extract<Cmd, { t: 'fin' }>, ctx: CommandContext): CmdResult {
  const tr = ctx.tr;
  const { sim, map, co, who } = ctx;
  const noMoney = (what: string, cost: number) =>
    tr('資金が足りません({what} {cost} / 現金 {cash})。経営画面(F)で融資を受けられます', { what, cost: yen(cost), cash: yen(co.cash) });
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
    // Training is paid now and raises the skill of the whole staff at once (v3; the training levels are gone)
    if (co.skill >= 100) return fail(tr('熟練度が100のため、これ以上は研修できません'));
    const cost = co.trainCost;
    if (!co.afford(cost)) return fail(noMoney(tr('従業員の研修費'), cost));
    co.train();
    return { ok: true, msg: tr('従業員を研修しました。熟練度が {skill} になりました', { skill: Math.round(co.skill) }) };
  }
  if (cmd.op === 'hire') {
    const n = amount;
    if (!Number.isInteger(n) || n < 1) return fail(tr('入力した値が正しくありません'));
    const can = Math.floor(co.applicants);
    if (n > can) return fail(tr('採用できるのは、いまの応募者の {can}人までです', { can }));
    const cost = n * STAFF.hireFee;
    if (!co.afford(cost)) return fail(noMoney(tr('採用費'), cost));
    co.hire(n);
    return { ok: true, msg: tr('{n}人を採用しました({cost})', { n, cost: yen(cost) }) };
  }
  if (cmd.op === 'auto-hire') {
    if (amount !== 0 && amount !== 1) return fail(tr('入力した値が正しくありません'));
    co.autoHire = amount === 1;
    return { ok: true, msg: co.autoHire ? tr('足りない従業員を自動で採用するようにしました') : tr('従業員の自動の採用を止めました') };
  }
  // The hiring and education budgets were removed in v3: a screen from before the update still sending them is told to reload
  if (cmd.op === 'budget-hire' || cmd.op === 'budget-edu') return fail(tr('この操作は v3 でなくなりました。画面を読み込み直してください'));
  if (cmd.op === 'budget-ad') {
    if (!(STAFF.budgets as readonly number[]).includes(amount)) return fail(tr('入力した値が正しくありません'));
    co.staffBudget.ad = amount;
    return { ok: true, msg: tr('1日の予算を {amount} にしました', { amount: yen(amount) }) };
  }
  if (cmd.op === 'borrow') {
    const err = co.borrow(amount, co.credit, assets);
    return err ? fail(err) : { ok: true, msg: tr('{amount}を借り入れました', { amount: yen(amount) }) };
  }
  if (cmd.op === 'repay') {
    const paid = co.repay(amount === 0 ? Infinity : amount);
    return paid > 0 ? { ok: true, msg: tr('{paid}を返済しました', { paid: yen(paid) }) } : fail(tr('返済できません(現金不足または借入なし)'));
  }
  // rival-buy / rival-sell / consult-on / consult-off (removed in v3): an old screen still sending them gets the fallback below
  if (cmd.op === 'acquire' || cmd.op === 'sell') {
    const f = map.facilities.find((x) => x.id === cmd.id);
    if (!f) return fail(tr('施設が見つかりません'));
    const v = facilityValue(f);
    if (cmd.op === 'acquire') {
      if ((f.owner ?? 'player') === 'player' || f.owner === 'public') return fail(tr('この施設は買収できません(プレイヤーの施設と公共施設は対象外です)'));
      if (f.buyer !== undefined) return fail(tr('ほかの会社が購入の手続き中です'));
      const forSale = isForSale(f);
      if (!co.spend('acquire', v)) return fail(tr('資金が足りません(買収額 {v})', { v: yen(v) }));
      co.detail('property_buy', v, { note: f.name });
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
    co.detail('property_sell', get, { note: f.name });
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
