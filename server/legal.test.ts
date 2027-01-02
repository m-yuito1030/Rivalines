import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ADMIN_ACTION_DAYS } from './auditLog';
import { REPORT_DAYS } from './reports';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const terms = read('public/terms.html');
const privacy = read('public/privacy.html');
const index = read('index.html');
const termsEn = read('public/terms.en.html');
const privacyEn = read('public/privacy.en.html');

describe('利用規約・プライバシーポリシー', () => {
  it('ログイン画面とメニューから、どちらも開ける。同意の文言がある', () => {
    for (const page of ['terms.html', 'privacy.html']) {
      // ログイン画面(#start)とメニュー(#menu)の両方にリンクがある
      expect(index.split(`./${page}`).length - 1, page).toBeGreaterThanOrEqual(2);
    }
    // Agreement is given in the sign-up window (a checkbox that must be ticked), which links to both pages
    const reg = read('src/client/app/registerModal.ts');
    expect(reg).toContain('次に同意します');
    expect(reg).toContain('terms${ext}');
    expect(reg).toContain('privacy${ext}');
  });

  it('規約に、決めた方針が書かれている(1人1アカウント・複数アカウント禁止・不適切な文字・運営者の対応・退会)', () => {
    expect(terms).toContain('アカウントは、1人につき1つ');
    expect(terms).toContain('複数のアカウントを作成・利用すること');
    expect(terms).toContain('会社名・プロフィール・路線名');
    expect(terms).toMatch(/利用停止/);
    expect(terms).toContain('通報');
    expect(terms).toContain('退会');
    expect(terms).toContain('放置されたアカウントは、運営者が整理することはありません');
  });

  it('プライバシーポリシーの説明が、実際の設定と食い違わない(IP を保存しない・アクセスログなし・メール等を取らない)', () => {
    expect(privacy).toContain('メールアドレス');
    expect(privacy).toContain('ファイルやログには保存しません');
    expect(privacy).toContain('アクセスログは、無効');
    // 実際に nginx のアクセスログが無効になっている
    expect(read('nginx.conf')).toMatch(/^\s*access_log off;/m);
    // サーバーは、IP を永続化しない(試行回数の制限は、メモリ上の1分の窓だけ)
    const server = read('server/index.ts');
    expect(server).toContain('const attempts = new KeyedWindow(AUTH_RATE);');
    expect(server).toContain('new KeyedWindow(Number(process.env.REGISTER_PER_IP_MINUTE ?? 3), 60_000)');
    expect(server).not.toMatch(/writeFileSync\([^)]*(ip|addr)/i);
    // 画面が外部のサービスに接続しない(CSP の default-src が自分自身だけ)
    expect(read('security-headers.conf')).toContain("default-src 'self'");
    // The address is stored only encrypted (`sealed`) and as a keyed matching value (`eh`); the policy says so. IP addresses are never stored
    const saved = /export interface Account \{[\s\S]*?\n\}/.exec(read('server/accounts.ts'))![0];
    expect(saved).toMatch(/\bsealed\?:/);
    expect(saved).not.toMatch(/\b(email|mail|ip)\??:/i);
    expect(privacy).toContain('暗号化して保存');
    expect(privacyEn).toContain('stored encrypted');
  });

  it('通報・運営者の操作の記録・遊んだ記録の保存期間が、実際の設定と同じ(A-db.md 3.3)', () => {
    expect(REPORT_DAYS).toBe(365);
    expect(ADMIN_ACTION_DAYS).toBe(365);
    expect(privacy).toContain('通報の記録は、1年で消えます。');
    expect(privacy).toContain('通報の記録と運営者の操作の記録は1年間です');
    expect(privacy).toContain('通報に残っていたその人の名前も消えます');
    expect(privacy).toContain('アカウントがある間は保存し');
    expect(privacyEn).toContain('Reports are deleted after one year.');
    expect(privacyEn).toContain("reports and the record of the Operator's actions: one year");
  });

  it('連絡先は公開の場所(GitHub Issues)で、個人情報を書かないよう注意している', () => {
    for (const page of [terms, privacy]) {
      expect(page).toContain('github.com/m-yuito1030/rivalines/issues');
      expect(page).toContain('個人情報');
    }
    expect(`${terms}${privacy}`).not.toMatch(/@gmail\.com|@[a-z0-9-]+\.(com|jp)/i);
  });

  it('英語版がある。日本語ページから英語へ、英語ページから日本語へ行ける。日本語版が優先と書いてある', () => {
    expect(terms).toContain('terms.en.html');
    expect(privacy).toContain('privacy.en.html');
    expect(termsEn).toContain('./terms.html');
    expect(privacyEn).toContain('./privacy.html');
    for (const page of [termsEn, privacyEn]) {
      expect(page).toContain('the Japanese version prevails');
      expect(page).toContain('github.com/m-yuito1030/rivalines/issues');
      expect(page).toContain('personal information');
      expect(page).not.toMatch(/@gmail\.com|@[a-z0-9-]+\.(com|jp)/i);
    }
  });

  it('英語版にも、決めた方針と実際の設定が書かれている(1人1アカウント・複数アカウント禁止・退会・IP を保存しない・メール等を取らない)', () => {
    expect(termsEn).toContain('One account per person');
    expect(termsEn).toContain('Creating or using more than one account');
    expect(termsEn).toMatch(/suspending an account/);
    expect(termsEn).toContain('Report');
    expect(termsEn).toContain('does not clean up inactive accounts');
    expect(privacyEn).toContain('email address');
    expect(privacyEn).toContain('not saved to files or logs');
    expect(privacyEn).toContain('access log');
    expect(privacyEn).toContain('valid for 14 days');
  });

  it('規約・ポリシーの日本語版と英語版は、最終更新の日付が同じ', () => {
    const d = (s: string) =>
      s
        .match(/最終更新: (\d+)年(\d+)月(\d+)日/)!
        .slice(1)
        .map(Number);
    const e = (s: string) => {
      const m = s.match(/Last updated: ([A-Za-z]+) (\d+), (\d+)/)!;
      return [
        Number(m[3]),
        ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].indexOf(m[1]) + 1,
        Number(m[2]),
      ];
    };
    expect(e(termsEn)).toEqual(d(terms));
    expect(e(privacyEn)).toEqual(d(privacy));
  });

  it('画面のリンクは、言語に合わせて切り替わる(data-legal)', () => {
    expect(index.split('data-legal="terms"').length - 1).toBeGreaterThanOrEqual(2);
    expect(index.split('data-legal="privacy"').length - 1).toBeGreaterThanOrEqual(2);
    expect(read('src/client/i18n.ts')).toContain('.en.html');
  });

  it('チャットの扱い(120日で消える・画面に出るのは直近100件)が、実装と食い違わずに書かれている', () => {
    expect(privacy).toContain('直近の100件');
    expect(privacy).toContain('120日間保存します');
    const chat = read('server/chat.ts');
    expect(chat).toContain('export const CHAT_DAYS = 120');
    expect(chat).toContain('export const CHAT_KEEP = 100');
    expect(terms).toContain('チャットの発言');
    expect(privacyEn).toContain('most recent 100 messages');
    expect(privacyEn).toContain('kept for 120 days');
    expect(read('server/history.ts')).toContain('export const HISTORY_DAYS = 180');
    expect(privacy).toContain('記録は180日間');
    expect(privacyEn).toContain('records: 180 days');
    // Backups are thrown away after two weeks, as the policy says
    expect(read('scripts/backup.sh')).toMatch(/-mtime \+14 .*-delete/);
    expect(termsEn).toContain('chat messages');
  });
});
