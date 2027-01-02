import { describe, expect, it } from 'vitest';
import { SEA_LEVEL } from '../../world/constants';
import { GameMap } from '../../world/gameMap';
import { Transit } from '../network/transit';
import { Company, SLOTS_PER_DAY } from './economy';
import { STAFF, requiredStaff, staffMulOf, staffRatio } from './staff';

const flat = (): GameMap => new GameMap(64, 1, new Uint8Array(64 * 64).fill(SEA_LEVEL + 10));

describe('従業員', () => {
  it('充足率と動き: 足りないほど落ちるが、0 人でも完全には止まらない。熟練度が高いと少ない人数でまかなえる', () => {
    expect(staffRatio(10, 100, 10)).toBe(1);
    expect(staffRatio(10, 0, 10)).toBeCloseTo(0.7);
    expect(staffRatio(5, 100, 10)).toBeCloseTo(0.5);
    expect(staffRatio(0, 100, 0)).toBe(1);
    expect(staffMulOf(1)).toBe(1);
    expect(staffMulOf(0)).toBe(STAFF.floor);
  });

  it('最初の日: 既にある分は必要数ぴったり(最低人数以上)が無料で付く。新しく増えた分は、採用するまで足りない', () => {
    const m = flat();
    const t = new Transit(m);
    const c = new Company();
    c.endOfDay(0, m, t, 50);
    expect(requiredStaff(m, t)).toBe(0);
    expect(c.staff).toBeGreaterThanOrEqual(STAFF.minStart);
    expect(c.staffMul).toBe(1);
  });

  it('給料は毎日かかり、締めでは人は増えない(採用は応募者から、区切りと手で行う)', () => {
    const m = flat();
    const t = new Transit(m);
    const c = new Company();
    c.endOfDay(0, m, t, 50);
    const before = c.staff;
    c.endOfDay(1, m, t, 50);
    expect(c.staff).toBeLessThan(before); // some quit
    expect(c.total.wage).toBeGreaterThan(0);
    expect(c.total.recruit ?? 0).toBe(0);
    expect(c.total.ad ?? 0).toBe(0);
  });

  it('応募者は区切りごとに増えて7日分で止まる。手で雇うと人数・熟練度・現金・応募者がその場で変わる', () => {
    const c = new Company();
    c.autoHire = false;
    for (let k = 0; k < SLOTS_PER_DAY; k++) c.staffSlot(k);
    expect(c.applicants).toBeCloseTo(STAFF.baseApplicants);
    for (let d = 0; d < 10; d++) for (let k = 0; k < SLOTS_PER_DAY; k++) c.staffSlot(k);
    expect(c.applicants).toBeCloseTo(STAFF.baseApplicants * STAFF.applicantDays);
    expect(c.total.ad ?? 0).toBe(0); // hiring by hand does not advertise
    c.staff = 10;
    c.skill = 90;
    const cash = c.cash;
    c.hire(5);
    expect(c.staff).toBe(15);
    expect(c.skill).toBeCloseTo((90 * 10 + STAFF.newSkill * 5) / 15);
    expect(cash - c.cash).toBe(5 * STAFF.hireFee);
    expect(c.total.recruit).toBe(5 * STAFF.hireFee);
    expect(c.applicants).toBeCloseTo(STAFF.baseApplicants * STAFF.applicantDays - 5);
  });

  it('自動の採用: 足りない会社は区切りで応募者の数まで雇い、広告費は補充している区切りにだけかかる', () => {
    const c = new Company();
    c.staffReady = true;
    c.staffReq = 100;
    c.staff = 50;
    c.skill = 100;
    c.staffBudget.ad = 50_000;
    for (let k = 0; k < SLOTS_PER_DAY; k++) c.staffSlot(k);
    const perDay = STAFF.baseApplicants + 50_000 / STAFF.adPerApplicant;
    // Everyone who applied was hired (staff is still short of 100 x 1.3 + 5), and the day's advertising adds up to the budget exactly
    expect(c.staff + c.applicants).toBeCloseTo(50 + perDay);
    expect(c.applicants).toBeLessThan(1);
    expect(c.total.ad).toBe(50_000);
    expect(c.total.recruit).toBe((c.staff - 50) * STAFF.hireFee);
    // Enough staff: no advertising and no hiring; the applicants come in at the base rate
    c.staff = 200;
    const ad = c.total.ad;
    for (let k = 0; k < SLOTS_PER_DAY; k++) c.staffSlot(k);
    expect(c.total.ad).toBe(ad);
    expect(c.staff).toBe(200);
    // No cash for the hiring fee: nobody is hired
    c.staff = 50;
    c.cash = STAFF.hireFee - 1;
    c.applicants = 5;
    c.staffSlot(0);
    expect(c.staff).toBe(50);
  });

  it('研修: すぐに熟練度が上がり100で止まる。費用は人数に比例する。熟練度で運行費が下がる', () => {
    const c = new Company();
    c.staff = 40;
    c.skill = 50;
    expect(c.trainCost).toBe(40 * STAFF.trainPerHead);
    c.train();
    expect(c.skill).toBe(50 + STAFF.trainStep);
    expect(c.total.training).toBe(40 * STAFF.trainPerHead);
    c.skill = 97;
    c.train();
    expect(c.skill).toBe(100);
    expect(c.costMul).toBeCloseTo(1 - STAFF.skillCostCut);
    c.skill = STAFF.newSkill;
    expect(c.costMul).toBe(1);
    c.staff = 80;
    expect(c.trainCost).toBe(80 * STAFF.trainPerHead);
  });

  it('保存と復元で、従業員・熟練度・予算が残る。古いセーブ(従業員の項目なし)は最初の日に無料で付く', () => {
    const c = new Company();
    c.staff = 33;
    c.skill = 77;
    c.staffBudget = { ad: 0 };
    c.staffReady = true;
    c.applicants = 4.5;
    c.autoHire = false;
    const r = Company.from(JSON.parse(JSON.stringify(c.toJSON())));
    expect([r.staff, r.skill, r.staffBudget, r.staffReady, r.applicants, r.autoHire]).toEqual([33, 77, { ad: 0 }, true, 4.5, false]);
    const old = Company.from({ cash: 1, loan: 0, today: {}, total: {}, history: [], lastDay: 0 });
    expect(old.staffReady).toBe(false);
    expect(old.staffMul).toBe(1);
  });

  it('古いセーブ(R-57): 採用の予算が0円でない会社は自動の採用が入、0円なら切。教育の予算と研修の段階は読み捨てる', () => {
    const base = { cash: 1, loan: 0, today: {}, total: {}, history: [], lastDay: 0 };
    const on = Company.from({ ...base, staffBudget: { hire: 100_000, ad: 20_000, edu: 50_000 }, training: 3, trainingPending: { to: 4, left: 2 } });
    expect(on.autoHire).toBe(true);
    expect(on.staffBudget).toEqual({ ad: 20_000 });
    expect(on.applicants).toBe(0);
    expect('training' in on.toJSON()).toBe(false);
    expect(Company.from({ ...base, staffBudget: { hire: 0, ad: 0, edu: 0 } }).autoHire).toBe(false);
    expect(Company.from(base).autoHire).toBe(true);
  });

  it('研修は熟練度を上げ、旅客需要が増えて数か月で元が取れる', () => {
    const c = new Company();
    c.staff = 100;
    c.skill = STAFF.newSkill;
    const base = c.serviceMul;
    c.skill = 100;
    const trained = c.serviceMul;
    expect(trained / base).toBeGreaterThan(1.05);
    // Cost of taking 100 staff from a new hire's skill to full, against an example company earning 1,000,000/day from fares
    const cost = Math.ceil((100 - STAFF.newSkill) / STAFF.trainStep) * 100 * STAFF.trainPerHead;
    // ... that also runs its vehicles for 500,000/day (skill lowers the running costs too)
    const gainPerDay = 1_000_000 * (trained / base - 1) + 500_000 * (1 - c.costMul);
    expect(cost / gainPerDay).toBeLessThan(365); // paid back within a year (the numbers are provisional: E-staff-money.md 4)
    expect(cost / gainPerDay).toBeGreaterThan(14); // but not within two weeks
  });
});
