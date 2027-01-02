import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompanyNotices, v3NoticeBody } from './companyNotices';
import { NoticeStack, type Notice } from './shell/notice';
import { registerEventText, resetRegistry } from './shell/registry';
import type { CompanyNotice } from '../../shared/protocol/notices';

const v3 = (id: number): CompanyNotice => ({ id, kind: 'v3-upgrade', day: 3, refunds: [{ reason: 'consult', amount: 1_000_000 }] });

describe('会社への知らせの表示(B1)', () => {
  afterEach(() => resetRegistry());

  it('閉じるまで残る形で1回だけ出し、閉じたら notice-ack を送る', () => {
    const ack = vi.fn();
    let shown: readonly Notice[] = [];
    const stack = new NoticeStack(
      (s) => (shown = s),
      () => {},
    );
    const cn = new CompanyNotices(ack, (n) => stack.push(n));
    cn.receive([v3(4)]);
    cn.receive([v3(4)]); // the whole list comes again when another is added
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ key: 'company-notice:4', mode: 'stay', title: 'v3 への更新のお知らせ' });
    expect(ack).not.toHaveBeenCalled();
    stack.close('company-notice:4');
    expect(ack).toHaveBeenCalledWith(4);
  });

  it("'event' は登録された文で出す。文のない種類は出さず、ack もしない(サーバーに残る)", () => {
    const ack = vi.fn();
    const show = vi.fn();
    const cn = new CompanyNotices(ack, show);
    const ev: CompanyNotice = { id: 7, kind: 'event', day: 2, ev: { kind: 'crossingAccident' } as never };
    cn.receive([ev]);
    expect(show).not.toHaveBeenCalled();
    registerEventText('crossingAccident', () => ({ key: 'a', title: '踏切事故', body: '', level: 'warn' }));
    cn.receive([ev]);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0][0]).toMatchObject({ key: 'company-notice:7', title: '踏切事故', mode: 'stay' });
    show.mock.calls[0][0].onClose();
    expect(ack).toHaveBeenCalledWith(7);
  });
});

describe('v3 への更新のお知らせの行(E1)', () => {
  it('研修のレベルと資産の数え方の直しを、項目があるときだけ書く', () => {
    const body = v3NoticeBody({ id: 1, kind: 'v3-upgrade', day: 3, refunds: [], training: 4, assetFix: { before: 10_000_000, after: 9_000_000 } });
    expect(body).toContain('レベル4');
    expect(body).toContain('純資産が');
    expect(v3NoticeBody({ id: 2, kind: 'v3-upgrade', day: 3, refunds: [] })).toBe('');
  });
});
