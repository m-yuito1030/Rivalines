import { TrafficMeter } from './traffic';
import { LOCALES, isLangCode, type LangCode } from '../src/shared/i18n';
import { createServer, type IncomingMessage } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { WebSocketServer } from 'ws';
import { Simulation } from '../src/shared/sim/simulation';
import { calendarOf } from '../src/shared/sim/world/calendar';
import { makeWorldMap } from '../src/shared/world/bigTerrain';
import { applyLayers, decodeSave, encodeSave } from '../src/shared/save/serialize';
import { Accounts, normalizeEmail, type Account } from './accounts';
import { HistoryDb } from './history';
import { OPERATOR, SYSTEM, lockFolder } from './sqlite';
import { AI_ID_BASE } from '../src/shared/sim/economy/aiCompanies';
import { Usage } from './usage';
import { startUsageReport } from './usageReport';
import { Alerts, gathered } from './alerts';
import { dashboard } from './usageSummary';
import { Watchdog } from './watchdog';
import { createAdminConsole } from './adminConsole';
import { recordAdmin, type AdminSource } from './auditLog';
import { Reports } from './reports';
import { Chat, CHAT_DAYS } from './chat';
import { AiPlanner } from './ai';
import { startRecordsDrain } from './recordsDrain';
import { editions } from '../src/shared/releaseNews';
import { Announcements, shownIn, type NoticeOptions, type NoticeTarget } from './announcements';
import { execute } from './commands/index';
import { Replicator, type Client } from './replicate';
import { WatchHub } from './watch';
import type { ClientMsg } from '../src/shared/protocol';
import { captchaConfig, verifyCaptcha } from './captcha';
import { EmailVault } from './emailVault';
import { mailConfig } from './mail';
import { Recovery } from './recovery';
import { Governor, KeyedWindow, PasswordGuard, WindowLimiter, isHeavy, messageLimit, originAllowed, rateKey } from './limits';

const PORT = Number(process.env.PORT ?? 8091);
const DATA = process.env.DATA_DIR ?? './data';
const SIZE = Number(process.env.WORLD_SIZE ?? 65535);
const SEED = Number(process.env.WORLD_SEED ?? 20260401);
/** Max concurrent connections (there is no cap on the number of accounts). The old name MAX_USERS is also accepted */
const MAX_ONLINE = Number(process.env.MAX_ONLINE ?? process.env.MAX_USERS ?? 100);
/** Server-wide cap on new registrations per hour (a safety valve against bots mass-registering) */
const REGISTER_PER_HOUR = Number(process.env.REGISTER_PER_HOUR ?? 300);
const SAVE_FILE = `${DATA}/world.sav`;
/** Compare keys (a length mismatch means no match. The content is compared in constant time so it cannot be guessed from timing differences) */
const sameCode = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Name of this world: live = production / next = next version (for testing; its data may be wiped). Shown in the world picker.
 * With ACCOUNTS_FROM, accounts are read (read-only) from that directory (the live world's data directory).
 * The same name and password work in both worlds; each world keeps its own company data.
 */
const ENV_NAME = process.env.ENV_NAME ?? 'live';
const preview = ENV_NAME === 'next';
const latestRelease = editions(preview)[0].id;
const ENV_LABEL = process.env.ENV_LABEL ?? (ENV_NAME === 'live' ? 'メインワールド' : 'テストワールド');
const APP_VERSION = process.env.APP_VERSION ?? 'dev';
/** Game version (package.json). Sent to the client on every connect so a stale open page can prompt a reload */
const GAME_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
/** Follower (the next world): the directory with the live side's public export (accounts.public.json, announcements.json). It never has the live signing key or password hashes */
const ACCOUNTS_FROM = process.env.ACCOUNTS_FROM || undefined;
/** Live side: where to write that public export (a volume shared read-only with the next world; not the live data directory) */
const SHARED_EXPORT_DIR = process.env.SHARED_EXPORT_DIR || undefined;

mkdirSync(DATA, { recursive: true });
/** Held for as long as this process lives: a second server on the same data stops here */
const folderLock = lockFolder(DATA);
/** The operator's usage record (daily totals; per account the last time connected and time played). Only the live world records */
const usage = new Usage(`${DATA}/usage.json`, !ACCOUNTS_FROM);
/** Once a day, the totals go to the operator's Discord as CSV files (off unless USAGE_WEBHOOK_URL is set) */
startUsageReport(usage, process.env.USAGE_WEBHOOK_URL, `${DATA}/usage-report-sent`);
/** Problem notices to the same Discord channel. Only the live world sends them (the next-version world is for trying things) */
const alerts = usage.enabled ? Alerts.fromUrl(process.env.USAGE_WEBHOOK_URL) : new Alerts(null);
/** Encrypts the players' addresses. The key is kept out of the data folder (see emailVault.ts) */
const vault = process.env.EMAIL_KEY && !ACCOUNTS_FROM ? new EmailVault(process.env.EMAIL_KEY) : undefined;
const accounts = new Accounts(`${DATA}/accounts.json`, { followFrom: ACCOUNTS_FROM, exportTo: SHARED_EXPORT_DIR, exportDelayMs: 1000, vault });
const reports = new Reports(`${DATA}/reports.json`);
/** Told to the operator as they happen (counts only: no names, no reasons) */
const tellSignup = gathered((n) => alerts.notice(`新しい登録が${n > 1 ? `${n}人` : ''}ありました(今日の登録は${usage.daily().at(-1)?.signups ?? n}人)。`));
const tellReport = gathered((n) => alerts.notice(`通報が${n > 1 ? `${n}件` : ''}届きました。未対応の通報は${reports.all().length}件です。管理画面で確認してください。`));
const chat = new Chat(`${DATA}/chat.db`);
/** Announcements. The next-version world shows the live world's announcements (read-only) */
const news = new Announcements(`${ACCOUNTS_FROM ?? DATA}/announcements.json`, !!ACCOUNTS_FROM, SHARED_EXPORT_DIR ? `${SHARED_EXPORT_DIR}/announcements.json` : undefined);
/** Operator key (without it the admin API is disabled). The public nginx never forwards /api/admin */
const ADMIN_KEY = process.env.ADMIN_KEY ?? '';

/** Build the world (huge map). Resumes from the save file if there is one */
async function loadWorld(): Promise<Simulation> {
  const map = makeWorldMap(SIZE, SEED);
  if (existsSync(SAVE_FILE)) {
    let d: Awaited<ReturnType<typeof decodeSave>>;
    try {
      d = await decodeSave(new Uint8Array(readFileSync(SAVE_FILE)) as Uint8Array<ArrayBuffer>);
    } catch (e) {
      // Starting a new world here would overwrite the file at the next save, and every company with it
      throw new Error(`世界のデータ(${SAVE_FILE})を読めません。バックアップから戻すか、新しい世界で始めるならこのファイルを別の場所へ移してください: ${(e as Error).message}`);
    }
    if (d.header.size === SIZE && d.header.seed === SEED) {
      applyLayers(map, d);
      console.log(`[world] セーブから再開 tick=${d.header.sim.tick}`);
      return new Simulation(map, d.header.sim, { multi: true, industry: true });
    }
    renameSync(SAVE_FILE, `${SAVE_FILE}.before`); // another size or seed was asked for. The last such world is kept
  }
  console.log(`[world] 新規ワールド ${SIZE}² seed ${SEED}`);
  return new Simulation(map, undefined, { multi: true, industry: true });
}

const sim = await loadWorld();
// Events for the database (money entries, goals, town news). Until the database takes them (A4) they are drained and dropped
sim.records.enabled = true;
startRecordsDrain(sim);
/** Long-term records of companies, routes and rankings (null = the database cannot be used; the game runs without it) */
const history = HistoryDb.open(`${DATA}/history.db`);
history?.attach(sim, sim.tick === 0);
history?.sweep();
// Small worlds (e.g. the next version) generate every region's towns at startup instead of waiting for players to explore
if (process.env.WORLD_PREGEN === '1') {
  const t0 = performance.now();
  sim.discoverNear(SIZE / 2, SIZE / 2, Math.ceil(SIZE / 1024));
  console.log(`[world] 全区画の街を生成 ${sim.map.towns.length}か所 ${(performance.now() - t0).toFixed(0)}ms`);
}
// Game speed (1 = one game day per 30 real minutes). Default 0.5 (one day per 60 minutes). Override with the SPEED env var
sim.speed = Number(process.env.SPEED ?? 0.5);

async function saveWorld(): Promise<void> {
  const bytes = await encodeSave(sim.map, sim.state());
  writeFileSync(SAVE_FILE + '.tmp', bytes, { flush: true }); // on the disk before it takes the place of the good one
  renameSync(SAVE_FILE + '.tmp', SAVE_FILE);
  console.log(`[world] 保存 tick=${sim.tick} ${(bytes.length / 1024).toFixed(0)}KB`);
}

// ---- Connections ----
/** Server-wide spacing between heavy operations (the next one is refused for 3x the time the last took) */
const governor = new Governor();
const repl = new Replicator(sim, accounts);
const clients = new Set<Client>();
/** People watching without logging in (0 = the watch page is off). They do not make the world advance */
const watch = new WatchHub(sim, accounts, repl, Number(process.env.MAX_WATCH ?? 30));
/** The password stamp each connection logged in with (see Accounts.sessionStamp) */
const stamps = new WeakMap<Client, string>();
/** Computer-run companies (0 = none). They run whenever the world runs, so they count as always online. See server/ai.ts */
const ai = new AiPlanner(sim, Number(process.env.AI_COMPANIES ?? 0));
ai.init();
/** Reflect which companies are online (disconnected companies stop) */
const syncOnline = () => sim.setOnline([...[...clients].map((c) => c.id), ...ai.ids]);
// A company is created the first time its account connects (so merely registered accounts do not bloat the world data)
syncOnline();
const registrations = new WindowLimiter(REGISTER_PER_HOUR);
/** The human check at sign-up and login (null = off) */
const captcha = captchaConfig();
/** Accounts by mail: sign-up codes, "forgot", changing the address (off unless MAIL_SMTP or MAIL_API_KEY, and MAIL_FROM, PUBLIC_URL and EMAIL_KEY are all set) */
const recovery = new Recovery(accounts, vault ? mailConfig() : null);
/** An address is needed to sign up whenever mail works. With EMAIL_REQUIRED=1 (the public site) sign-up stays closed while mail is not set up, instead of letting people in without one */
const EMAIL_REQUIRED = process.env.EMAIL_REQUIRED === '1';
if (EMAIL_REQUIRED && !recovery.mailEnabled && !accounts.readOnly)
  console.error('[mail] メールの設定が足りないため、新規登録を止めています(MAIL_SMTP か MAIL_API_KEY・MAIL_FROM・PUBLIC_URL・EMAIL_KEY)');

const json = (res: import('node:http').ServerResponse, code: number, body: unknown) => {
  // Used from the same origin as the page, so CORS is not allowed (other sites cannot call it)
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const readBody = (req: IncomingMessage) =>
  new Promise<Record<string, unknown>>((res, rej) => {
    let s = '';
    req.on('data', (c) => {
      s += c;
      if (s.length > 4096) req.destroy();
    });
    req.on('end', () => {
      try {
        res(JSON.parse(s || '{}'));
      } catch (e) {
        rej(e);
      }
    });
  });

// Brute-force protection: authentication attempts are limited to 10 per minute per IP
const AUTH_RATE = Number(process.env.AUTH_RATE ?? 10);
/** Attempts per source. An IPv6 source is counted by its /64 prefix (see rateKey), so changing the address does not reset the count */
const attempts = new KeyedWindow(AUTH_RATE);
/** Wrong passwords, per name (NAME_FAILS = from all sources together in 15 minutes) */
const guard = new PasswordGuard(undefined, Number(process.env.NAME_FAILS ?? 50));
/** Changes of the company's name, profile and color, per account and minute (each one is a write to the disk) */
const profileTimes = new KeyedWindow(10);
/** New accounts per source per minute. The window is one minute like the others: the privacy policy says an address is held in memory for about a minute */
const registerPerSource = new KeyedWindow(Number(process.env.REGISTER_PER_IP_MINUTE ?? 3), 60_000);
/** The client's IP. Behind nginx (the proxy) every connection comes from the proxy, so use the X-Real-IP the proxy sets (the server is never exposed directly) */
const clientIp = (req: IncomingMessage): string => {
  const h = req.headers['x-real-ip'];
  const v = Array.isArray(h) ? h[0] : h;
  return v && v.length <= 64 ? v : (req.socket.remoteAddress ?? '');
};
const throttled = (ip: string) => {
  const key = ip.startsWith('admin:') ? `admin:${rateKey(ip.slice(6))}` : rateKey(ip);
  attempts.add(key);
  return attempts.count(key) > AUTH_RATE;
};
/** Every request that carries a name and a password goes through here: the owner's account, or the refusal to send back */
async function owner(ip: string, b: Record<string, unknown>, L: (typeof LOCALES)['ja']): Promise<{ account: Account } | { status: number; body: unknown }> {
  const who = String(b.name ?? '');
  const from = rateKey(ip);
  if (guard.locked(from, who)) return { status: 429, body: { ok: false, reason: L.tr('試行回数が多すぎます。少し待ってください') } };
  guard.wrong(from, who); // counted before the slow check, or many requests at the same moment would all get past the limit
  const account = await accounts.verify(who, String(b.password ?? ''));
  if (!account) return { status: 401, body: { ok: false, reason: L.tr('名前またはパスワードが違います') } };
  guard.right(from, who);
  // Also for leaving: deleting the account would clear the ban
  if (account.banned) return { status: 403, body: { ok: false, reason: L.tr('このアカウントは利用停止中です(理由: {reason})', { reason: account.banned.reason }) } };
  return { account };
}

/** Counting a page open is limited to a few per minute for one address, so a script cannot fill the totals */
const hitTimes = new KeyedWindow(6);
const hitAllowed = (ip: string): boolean => hitTimes.take(rateKey(ip));

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return void res.end();
  }
  const url = req.url ?? '';
  try {
    if (req.method === 'GET' && url === '/api/announcements') return json(res, 200, { ok: true, list: news.list().filter((a) => shownIn(a, ENV_NAME)) });
    if (req.method === 'GET' && url === '/api/status') return json(res, 200, status());
    if (req.method === 'POST' && url === '/api/hit') {
      // A page open or a register-screen open, counted as a daily total. Nobody is identified: the address is used only to limit how fast one place can add to the count
      const b = await readBody(req);
      if (!hitAllowed(clientIp(req))) return json(res, 429, { ok: false });
      if (b.kind === 'visit') usage.visit(b.src);
      else if (b.kind === 'register') usage.count('registerOpens');
      else return json(res, 400, { ok: false });
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && (url === '/api/register' || url === '/api/login')) {
      const b = await readBody(req);
      // The reasons are returned in the language the screen sends (lang). Unknown or missing means Japanese
      const L = LOCALES[isLangCode(b.lang) ? b.lang : 'ja'];
      if (throttled(clientIp(req))) return json(res, 429, { ok: false, reason: L.tr('試行回数が多すぎます。少し待ってください') });
      if (captcha) {
        // Checked before anything expensive (the password hash), once per attempt (a token works only once)
        const c = await verifyCaptcha(captcha, b.captcha);
        if (c === 'bad') return json(res, 400, { ok: false, reason: L.tr('認証に失敗しました。もう一度お試しください') });
        if (c === 'unavailable') console.warn('[captcha] 確認サービスに届きません。確認なしで通しました');
      }
      const name = String(b.name ?? '');
      const password = String(b.password ?? '');
      if (url === '/api/register') {
        if (accounts.readOnly) return json(res, 403, { ok: false, reason: L.tr('新規登録はメインワールドで行ってください(同じ名前とパスワードで、こちらでも遊べます)') });
        // Cheap checks first (bad name, short password, name taken), so requests that cannot succeed use up no allowance
        const bad = accounts.registerProblem(name, password);
        if (bad) return json(res, 400, { ok: false, reason: L.tr(bad) });
        if (EMAIL_REQUIRED && !recovery.mailEnabled) return json(res, 503, { ok: false, reason: L.tr('現在、新規登録を受け付けていません。時間をおいてもう一度お試しください') });
        if (recovery.mailEnabled && !normalizeEmail(b.email)) return json(res, 400, { ok: false, reason: L.tr('メールアドレスが正しくありません') });
        if (!registerPerSource.take(rateKey(clientIp(req))))
          return json(res, 429, { ok: false, reason: L.tr('このネットワークからの新規登録が多すぎます。しばらくしてからもう一度お試しください') });
        // With mail, only confirmed sign-ups count (below): asking for codes must not close sign-up for everyone
        if (recovery.mailEnabled ? registrations.full() : !registrations.tryTake())
          return json(res, 429, { ok: false, reason: L.tr('新規登録が混み合っています。しばらくしてからもう一度お試しください') });
        if (recovery.mailEnabled) {
          // The account is made only when the mailed code comes back (/api/register/confirm)
          const r = await recovery.startSignup(name, password, b.email, L);
          return json(res, r.status, r.body);
        }
        const r = await accounts.register(name, password);
        if (!r.ok) return json(res, 400, { ok: false, reason: L.tr(r.reason) });
        usage.signup(r.account.id);
        tellSignup();
        return json(res, 200, {
          ok: true,
          token: accounts.issueToken(r.account.id),
          nextToken: accounts.issueNextToken(r.account.id),
          name: r.account.name,
          recoveryCode: r.recoveryCode, // without mail, this one-time code (shown once on the screen) is the only way back in
        });
      }
      const o = await owner(clientIp(req), b, L);
      if (!('account' in o)) return json(res, o.status, o.body);
      const a = o.account;
      return json(res, 200, { ok: true, token: accounts.issueToken(a.id), nextToken: accounts.issueNextToken(a.id), name: a.name });
    }
    if (req.method === 'POST' && url === '/api/register/confirm') {
      const b = await readBody(req);
      const L = LOCALES[isLangCode(b.lang) ? b.lang : 'ja'];
      if (throttled(clientIp(req))) return json(res, 429, { ok: false, reason: L.tr('試行回数が多すぎます。少し待ってください') });
      if (registrations.full()) return json(res, 429, { ok: false, reason: L.tr('新規登録が混み合っています。しばらくしてからもう一度お試しください') });
      const r = recovery.finishSignup(b.pending, b.code, L);
      if (!r.account) return json(res, r.status, r.body);
      registrations.tryTake();
      usage.signup(r.account.id);
      tellSignup();
      return json(res, 200, { ok: true, token: accounts.issueToken(r.account.id), nextToken: accounts.issueNextToken(r.account.id), name: r.account.name });
    }
    if (req.method === 'POST' && (url === '/api/password' || url === '/api/leave')) {
      // The player proves they know the current password, then changes it or leaves (leaving deletes the company and its records)
      const b = await readBody(req);
      const L = LOCALES[isLangCode(b.lang) ? b.lang : 'ja'];
      if (throttled(clientIp(req))) return json(res, 429, { ok: false, reason: L.tr('試行回数が多すぎます。少し待ってください') });
      const o = await owner(clientIp(req), b, L);
      if (!('account' in o)) return json(res, o.status, o.body);
      const a = o.account;
      if (url === '/api/leave') {
        removeAccount(a.id);
        return json(res, 200, { ok: true });
      }
      const why = await accounts.setPassword(a.id, String(b.newPassword ?? ''));
      if (why) return json(res, 400, { ok: false, reason: L.tr(why) });
      json(res, 200, { ok: true, token: accounts.issueToken(a.id), nextToken: accounts.issueNextToken(a.id), name: a.name });
      // Everyone connected with the old password is cut at once (someone who stole it must not keep playing as this account)
      kick(a.id, 4006);
      return;
    }
    if (req.method === 'POST' && url.startsWith('/api/recover/')) {
      // Forgotten name or password: by mail to a confirmed address, by the mailed link, or by the name and the recovery code
      const b = await readBody(req);
      const L = LOCALES[isLangCode(b.lang) ? b.lang : 'ja'];
      if (throttled(clientIp(req))) return json(res, 429, { ok: false, reason: L.tr('試行回数が多すぎます。少し待ってください') });
      if (accounts.readOnly) return json(res, 403, { ok: false, reason: L.tr('パスワードの変更はメインワールドで行ってください') });
      if (captcha && (url === '/api/recover/mail' || url === '/api/recover/code')) {
        const c = await verifyCaptcha(captcha, b.captcha);
        if (c === 'bad') return json(res, 400, { ok: false, reason: L.tr('認証に失敗しました。もう一度お試しください') });
        if (c === 'unavailable') console.warn('[captcha] 確認サービスに届きません。確認なしで通しました');
      }
      if (url === '/api/recover/mail') {
        const r = await recovery.forgot(b.email, L);
        return json(res, r.status, r.body);
      }
      if (url === '/api/recover/reset' || url === '/api/recover/code') {
        const r = url === '/api/recover/reset' ? await recovery.reset(b.token, b.newPassword, L) : await recovery.byCode(b.name, b.code, b.newPassword, L);
        if (!r.account) return json(res, r.status, r.body);
        json(res, 200, { ...r.body, token: accounts.issueToken(r.account.id), nextToken: accounts.issueNextToken(r.account.id), name: r.account.name });
        kick(r.account.id, 4006); // whoever held the old password is cut at once
        return;
      }
      return json(res, 404, { ok: false });
    }
    if (req.method === 'POST' && url.startsWith('/api/recovery/')) {
      // The owner (name and password) manages the recovery settings: the address, and the recovery code
      const b = await readBody(req);
      const L = LOCALES[isLangCode(b.lang) ? b.lang : 'ja'];
      if (throttled(clientIp(req))) return json(res, 429, { ok: false, reason: L.tr('試行回数が多すぎます。少し待ってください') });
      const o = await owner(clientIp(req), b, L);
      if (!('account' in o)) return json(res, o.status, o.body);
      const a = o.account;
      const state = () => ({ ...accounts.recoveryState(a.id), mail: recovery.mailEnabled });
      if (url === '/api/recovery/state') return json(res, 200, { ok: true, ...state() });
      if (url === '/api/recovery/code') {
        const code = accounts.issueRecoveryCode(a.id);
        return code ? json(res, 200, { ok: true, code, ...state() }) : json(res, 403, { ok: false, reason: L.tr('パスワードの変更はメインワールドで行ってください') });
      }
      if (url === '/api/recovery/email') {
        const r = await recovery.startChange(a, b.email, L);
        return json(res, r.status, r.status === 200 ? { ...r.body, ...state() } : r.body);
      }
      if (url === '/api/recovery/email-confirm') {
        const r = await recovery.finishChange(a, b.pending, b.code, L);
        return json(res, r.status, r.status === 200 ? { ...r.body, ...state() } : r.body);
      }
      return json(res, 404, { ok: false });
    }
    if (req.method === 'POST' && url === '/api/admin') {
      // Operator API (needs the key; nginx never routes this path from outside)
      if (!ADMIN_KEY) return json(res, 404, { ok: false });
      const b = await readBody(req);
      const from: AdminSource = { via: 'api', ip: clientIp(req) };
      const limited = throttled(`admin:${from.ip}`);
      if (limited || !sameCode(String(req.headers['x-admin-key'] ?? ''), ADMIN_KEY)) {
        if (!limited) recordAdmin(ADMIN_LOG, from, String(b.action ?? ''), '', '', 'wrong-key');
        return json(res, 403, { ok: false, reason: '鍵が違います' });
      }
      return json(res, 200, await adminLogged(from, String(b.action ?? ''), String(b.who ?? ''), String(b.text ?? ''), noticeOpts(b)));
    }
    json(res, 404, { ok: false });
  } catch {
    json(res, 400, { ok: false, reason: '不正なリクエスト' });
  }
});

/**
 * Cut one connection. It stops counting (and its messages stop being handled) at once, without waiting for the other side:
 * a client that ignores the close request would otherwise keep a seat, and could keep acting
 */
/** An account's connection ended: stop counting its play time (once per connection, and not while it has another connection) */
const leftUsage = new WeakSet<Client>();
function usageLeave(c: Client): void {
  if (leftUsage.has(c)) return;
  leftUsage.add(c);
  if (![...clients].some((o) => o.id === c.id)) usage.logout(c.id);
}
function disconnect(c: Client, code: number, reason: string): void {
  if (!clients.delete(c)) return;
  usageLeave(c);
  c.ws.close(code, reason);
  setTimeout(() => c.ws.terminate(), 2000).unref();
}
/** Disconnect an account (close codes: 4001 = disconnected, 4005 = suspended or left, 4006 = password changed) */
function kick(id: number, code: number): boolean {
  let any = false;
  for (const c of [...clients])
    if (c.id === id) {
      any = true;
      disconnect(c, code, code === 4005 ? 'banned' : code === 4006 ? 'password changed' : 'kicked');
    }
  if (any) afterLeave();
  return any;
}
/** Bookkeeping after connections have gone */
function afterLeave(): void {
  syncOnline();
  accounts.flush();
  if (clients.size === 0) void saveWorld(); // when the last player leaves, save and idle
}
/** Delete an account and its company (facilities, routes, vehicles, pacts, ...) */
function removeAccount(id: number, by = id): void {
  accounts.remove(id, by); // first: if the server stops halfway, cleanGone() finishes the rest at the next start
  kick(id, 4005);
  forgetCompany(id, by);
  reports.dismiss({ target: id });
}
/** Delete what this world keeps about an account that is gone */
function forgetCompany(id: number, by = SYSTEM): void {
  usage.forget(id);
  history?.forget(id, by);
  sim.removePlayer(id);
  chat.hide(id, by);
  syncOnline();
}
/** Companies whose account was deleted while this world could not follow it: the server stopped halfway, or (the test world) it happened on the live side */
function cleanGone(): void {
  for (const id of [...sim.players.keys()]) if (id < AI_ID_BASE && accounts.wasDeleted(id)) forgetCompany(id);
  accounts.dropGoneProfiles();
}
cleanGone();
// The accounts may come from an older copy than the world: never give a new player the number of a company that is still there
accounts.reserveIds(Math.max(0, ...[...sim.players.keys()].filter((id) => id < AI_ID_BASE)));
if (accounts.readOnly) setInterval(cleanGone, 3_600_000).unref();
if (!chat.stored) alerts.notice('チャットのDBを開けません。発言は、再起動すると消えます');
if (!history) alerts.notice('長期の記録のDBを開けません。会社と路線の記録が残りません');
if (!accounts.readOnly && accounts.idsLeft < 5000) alerts.notice(`登録できる人数の残りが${accounts.idsLeft}人です`);
/** Whether a company has any stop or station */
const ownsStop = (id: number): boolean => {
  for (const s of sim.transit.stops.values()) if (s.owner === id) return true;
  return false;
};
/** Whether a company has any route */
const ownsRoute = (id: number): boolean => {
  for (const r of sim.transit.routes.values()) if (r.owner === id) return true;
  return false;
};
const ADMIN_LOG = `${DATA}/admin.jsonl`;
/** Run an operator action and put it on record */
/** Options for an announcement, from the admin request body (anything unknown is ignored) */
function noticeOpts(b: Record<string, unknown>): NoticeOptions {
  const o: NoticeOptions = {};
  if (typeof b.target === 'string') o.target = b.target as NoticeTarget;
  if (b.force === true) o.force = true;
  if (typeof b.titleEn === 'string' && b.titleEn) o.titleEn = b.titleEn;
  if (typeof b.bodyEn === 'string' && b.bodyEn) o.bodyEn = b.bodyEn;
  return o;
}

/**
 * Tell every connected player when a new announcement for this world has appeared (the client then fetches the list).
 * The next world only reads the live copy, so this also runs on a short timer to catch announcements written by the other side.
 */
let lastNoticeId = Math.max(0, ...news.list().map((a) => a.id));
function pushNotices(): void {
  const fresh = news.list().filter((a) => a.id > lastNoticeId);
  if (!fresh.length) return;
  lastNoticeId = Math.max(lastNoticeId, ...fresh.map((a) => a.id));
  if (!fresh.some((a) => shownIn(a, ENV_NAME))) return;
  const msg = JSON.stringify({ type: 'notice' });
  for (const c of clients) if (c.ws.readyState === 1) c.ws.send(msg);
}
setInterval(pushNotices, 3000).unref();

/** Every hour: delete chat that is past its time, and hide the messages of accounts that are gone or banned (the test world is not told when that happens on the live side) */
function sweepChat(): void {
  chat.purge();
  if (!accounts.count) return; // the account list could not be read: do not take everyone for gone
  for (const id of chat.authors()) {
    const a = accounts.byId(id);
    if (!a || a.banned) chat.hide(id);
  }
}
sweepChat();
setInterval(sweepChat, 3_600_000).unref();

async function adminLogged(from: AdminSource, action: string, who: string, text: string, opts: NoticeOptions = {}) {
  const r = await admin(action, who, text, opts);
  recordAdmin(ADMIN_LOG, from, action, who, text, r.ok ? 'ok' : 'failed');
  return r;
}
/** Every account with its play record and what its company has now */
function accountRows() {
  const online = new Set([...clients].map((c) => c.id));
  // What each company has now (one pass over the world, not one per account)
  const have = new Map<number, { stops: number; routes: number; vehicles: number }>();
  const mine = (id: number) => have.get(id) ?? have.set(id, { stops: 0, routes: 0, vehicles: 0 }).get(id)!;
  for (const st of sim.transit.stops.values()) if (st.owner) mine(st.owner).stops++;
  for (const r of sim.transit.routes.values()) if (r.owner) mine(r.owner).routes++;
  for (const v of sim.transit.fleet()) {
    const o = sim.transit.routes.get(v.routeId)?.owner;
    if (o) mine(o).vehicles++;
  }
  return accounts.all().map((x) => {
    const u = usage.player(x.id);
    const h = have.get(x.id);
    const co = sim.players.get(x.id);
    return {
      id: x.id,
      name: x.name,
      company: x.company ?? '',
      bio: x.bio ?? '',
      createdAt: x.createdAt,
      banned: x.banned?.reason ?? null,
      online: online.has(x.id),
      lastAt: u?.lastAt ?? null,
      playSec: u?.playSec ?? null,
      cash: co ? Math.round(co.cash) : null,
      stops: h?.stops ?? 0,
      routes: h?.routes ?? 0,
      vehicles: h?.vehicles ?? 0,
    };
  });
}
/** An operator action. `who` is a name or #ID */
async function admin(action: string, who: string, text: string, opts: NoticeOptions = {}): Promise<{ ok: boolean; msg: string; data?: unknown }> {
  if (action === 'reports') return { ok: true, msg: `${reports.all().length}件`, data: reports.all() };
  if (action === 'announcements') return { ok: true, msg: `${news.list().length}件`, data: news.list() };
  if (action === 'announce') {
    const r = news.add(who, text, Date.now(), opts);
    if (!r.ok) return { ok: false, msg: r.reason };
    pushNotices(); // Players connected now get it at once (the other world picks it up from the shared copy within a few seconds)
    return { ok: true, msg: `お知らせ #${r.item.id} を出しました(出す先: ${r.item.target}${r.item.force ? '・強制表示' : ''})` };
  }
  if (action === 'unannounce') return news.remove(Number(who)) ? { ok: true, msg: `お知らせ #${who} を消しました` } : { ok: false, msg: 'そのお知らせはありません' };
  if (action === 'chat') {
    if (!who && !text) return { ok: true, msg: `${chat.recentLog().length}件`, data: chat.recentLog() };
    // An account that was deleted has no name any more, but its number still finds its messages
    const id = who ? (accounts.find(who)?.id ?? (/^#\d+$/.test(who) ? Number(who.slice(1)) : undefined)) : null;
    if (id === undefined) return { ok: false, msg: `アカウントが見つかりません: ${who}` };
    const list = chat.search(id, Math.min(CHAT_DAYS, Math.max(1, Math.floor(Number(text)) || CHAT_DAYS)));
    return { ok: true, msg: `${list.length}件`, data: list };
  }
  if (action === 'dismiss') return { ok: true, msg: `${reports.dismiss({ id: Number(who) })}件を対応済みにしました` };
  if (action === 'traffic') {
    const total = trafficTotal.snapshot();
    const hour = trafficWindow.snapshot();
    return { ok: true, msg: `起動してから: ${trafficTotal.summary(total)}\n直近(1時間ごとに区切り): ${trafficWindow.summary(hour)}`, data: { total, hour } };
  }
  if (action === 'history') {
    if (!history) return { ok: false, msg: '履歴のDBを使えません(サーバーのログを確認してください)' };
    if (!who) return { ok: true, msg: '記録の件数', data: history.counts() };
    const a = accounts.find(who);
    if (!a) return { ok: false, msg: 'アカウントが見つかりません' };
    const days = history.company(a.id, Math.min(1000, Math.max(1, Math.floor(Number(text)) || 30)));
    return { ok: true, msg: `${a.name}: ${days.length}日分`, data: days };
  }
  if (action === 'overview') return { ok: true, msg: 'ok', data: { ...status(), reports: reports.all().length } };
  if (action === 'usage') {
    const days = usage.daily();
    const sum = days.reduce(
      (t, d) => ({
        visits: t.visits + d.visits,
        registerOpens: t.registerOpens + d.registerOpens,
        signups: t.signups + d.signups,
        firstStops: t.firstStops + d.firstStops,
        firstRoutes: t.firstRoutes + d.firstRoutes,
        returns: t.returns + d.returns,
      }),
      { visits: 0, registerOpens: 0, signups: 0, firstStops: 0, firstRoutes: 0, returns: 0 },
    );
    return { ok: true, msg: `${days.length}日分`, data: { days, sum } };
  }
  if (action === 'accounts') {
    const data = accountRows();
    return { ok: true, msg: `${data.length}人`, data };
  }
  if (action === 'dashboard') {
    const open = reports.all();
    const newest = accountRows()
      .sort((x, y) => y.createdAt - x.createdAt)
      .slice(0, 8);
    const data = {
      ...dashboard(usage.daily(), usage.signups(), Date.now()),
      online: clients.size,
      throttled: sim.throttled,
      reports: { count: open.length, oldestAt: open.length ? Math.min(...open.map((r) => r.at)) : null },
      newest,
    };
    return { ok: true, msg: 'ok', data };
  }
  if (action === 'players')
    return { ok: true, msg: `登録${accounts.count}人 / オンライン${clients.size}人`, data: [...clients].map((c) => ({ id: c.id, name: accounts.byId(c.id)?.name })) };
  const a = accounts.find(who);
  if (!a) return { ok: false, msg: `アカウントが見つかりません: ${who}` };
  const label = `${a.name}(#${a.id})`;
  switch (action) {
    case 'mute': {
      const min = text ? Number(text) : 60;
      if (!Number.isFinite(min) || min < 0 || min > 60 * 24 * 30) return { ok: false, msg: '分は 0〜43200 で指定してください(0 で解除)' };
      chat.mute(a.id, min);
      return { ok: true, msg: min > 0 ? `${label} のチャットを ${min} 分止めました(再起動で解けます)` : `${label} のチャットの停止を解きました` };
    }
    case 'kick':
      return { ok: true, msg: kick(a.id, 4001) ? `${label} を切断しました` : `${label} は接続していません` };
    case 'ban':
      accounts.setBan(a.id, text || '規約違反');
      chat.hide(a.id, OPERATOR);
      kick(a.id, 4005);
      reports.dismiss({ target: a.id });
      return { ok: true, msg: `${label} を利用停止にしました` };
    case 'unban':
      accounts.setBan(a.id, null);
      return { ok: true, msg: `${label} の利用停止を解除しました` };
    case 'clear':
      accounts.clearText(a.id);
      return { ok: true, msg: `${label} の会社名・プロフィールを消しました` };
    case 'resetpw': {
      // Issue a temporary password (existing logins become invalid). Pass it to the player through another channel
      const pw = randomBytes(9).toString('base64url');
      await accounts.setPassword(a.id, pw, OPERATOR);
      kick(a.id, 4001);
      return { ok: true, msg: `${label} の一時パスワード: ${pw}(ログイン後に変更してもらってください)` };
    }
    case 'delete':
      removeAccount(a.id, OPERATOR);
      return { ok: true, msg: `${label} を削除しました` };
    default:
      return { ok: false, msg: `不明な操作: ${action}` };
  }
}

// Traffic measurement (only totals and sizes per kind; no information that identifies individuals). Viewable with the admin `traffic` command and the hourly record
const trafficWindow = new TrafficMeter(); // split every hour
const trafficTotal = new TrafficMeter(256); // total since startup
const traffic = {
  sent: (d: string | Buffer) => (trafficWindow.sent(d), trafficTotal.sent(d)),
  received: (n: number) => (trafficWindow.received(n), trafficTotal.received(n)),
  presence: (p: number, dt: number) => (trafficWindow.presence(p, dt), trafficTotal.presence(p, dt)),
};
const TRAFFIC_LOG = `${DATA}/traffic.jsonl`;
setInterval(() => traffic.presence(clients.size, 1), 1000).unref();
setInterval(
  () => {
    const s = trafficWindow.snapshot();
    if (s.playerSeconds > 0) {
      console.log(`[traffic] ${trafficWindow.summary(s)}`);
      try {
        trafficWindow.append(TRAFFIC_LOG, s);
      } catch (e) {
        console.warn('[traffic] 記録に失敗:', (e as Error).message);
      }
    }
    trafficWindow.reset();
  },
  60 * 60 * 1000,
).unref();

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 64 * 1024,
  // Compress large messages (facilities, towns, structure, chunks). Small frames stay raw (threshold), and no context
  // is kept between messages so the memory per connection stays small.
  perMessageDeflate: {
    threshold: 1024,
    serverNoContextTakeover: true,
    clientNoContextTakeover: true,
    concurrencyLimit: 4,
    zlibDeflateOptions: { level: 3 },
  },
});
/** Extra sites allowed to open a connection (comma separated hosts, e.g. a second domain). The page's own host is always allowed */
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);
server.on('upgrade', (req, socket, head) => {
  const hdr = (k: string) => (Array.isArray(req.headers[k]) ? req.headers[k]![0] : (req.headers[k] as string | undefined));
  if (!originAllowed(hdr('origin'), hdr('host'), hdr('x-forwarded-host'), ALLOWED_ORIGINS)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    return socket.destroy();
  }
  let params: URLSearchParams;
  try {
    params = new URL(req.url ?? '', 'http://x').searchParams;
  } catch {
    // A request line that is not a valid address
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    return socket.destroy();
  }
  // Count everything sent on this connection (there are several places that send, so wrap send itself)
  const meter = (ws: import('ws').WebSocket) => {
    const rawSend = ws.send.bind(ws) as (...a: unknown[]) => void;
    ws.send = ((data: string | Buffer, ...rest: unknown[]) => {
      traffic.sent(data);
      return rawSend(data, ...rest);
    }) as typeof ws.send;
    (ws as typeof ws & { alive?: boolean }).alive = true;
    ws.on('pong', () => ((ws as typeof ws & { alive?: boolean }).alive = true));
  };
  if (params.get('watch') === '1' && watch.max > 0) {
    return wss.handleUpgrade(req, socket, head, (ws) => {
      meter(ws);
      watch.add(ws, { size: SIZE, seed: SEED }, GAME_VERSION, clients.size, params.get('stream') === '1');
    });
  }
  const a = accounts.fromToken(params.get('token') ?? '');
  const langParam = params.get('lang');
  const lang: LangCode = isLangCode(langParam) ? langParam : 'ja';
  if (!a) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    // Concurrent-connection cap (an account re-joining replaces its old connection, so it is not counted)
    const rejoin = [...clients].some((c) => c.id === a.id);
    if (!rejoin && clients.size >= MAX_ONLINE) return void ws.close(4003, 'full');
    // A second connection from the same account closes the older one (one account never holds more than one seat)
    for (const c of [...clients]) if (c.id === a.id) disconnect(c, 4000, 'other login');
    meter(ws);
    const c = repl.newClient(ws, a.id, a.name);
    clients.add(c);
    usage.login(a.id);
    // An account that already has a stop from before this record existed is not counted as a first stop
    if (!usage.hasFirstStop(a.id) && ownsStop(a.id)) usage.firstStop(a.id, Date.now(), true);
    if (!usage.hasFirstRoute(a.id) && ownsRoute(a.id)) usage.firstRoute(a.id, Date.now(), true);
    stamps.set(c, accounts.sessionStamp(a.id));
    // First visit to this world: leave the screen free for the beginner guide.
    const seen = accounts.releaseAtLogin(a.id, latestRelease, sim.players.has(a.id));
    sim.playerCompany(a.id);
    syncOnline();
    ws.send(
      JSON.stringify({
        type: 'init',
        releases: { seen, latest: latestRelease, preview },
        you: a.name,
        id: a.id,
        world: { size: SIZE, seed: SEED },
        tick: sim.tick,
        start: accounts.byId(a.id)?.last ?? null,
        version: GAME_VERSION,
        ...(sim.industry ? { industry: true } : {}),
      }),
    );
    ws.send(JSON.stringify({ type: 'chatlog', list: chat.recentLog() }));
    let tokens = 30;
    const refill = setInterval(() => (tokens = Math.min(30, tokens + 10)), 1000); // 10 actions per second (burst of 30)
    const limit = messageLimit();
    let viewTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingView: Extract<ClientMsg, { type: 'view' }> | null = null;
    let lastViewAt = 0;
    const applyView = (m: Extract<ClientMsg, { type: 'view' }>) => {
      if (![m.x0, m.y0, m.x1, m.y1].every((n) => Number.isFinite(n))) return;
      repl.setView(c, m.x0, m.y0, m.x1, m.y1);
      accounts.setLast(c.id, Math.round((m.x0 + m.x1) / 2), Math.round((m.y0 + m.y1) / 2));
    };
    ws.on('close', () => {
      clearInterval(refill);
      if (viewTimer) clearTimeout(viewTimer);
    });
    ws.on('message', (data) => {
      traffic.received((data as Buffer).byteLength ?? 0);
      // Every message type is capped per second (excess is dropped; far too many closes the connection)
      if (!clients.has(c) || !accounts.byId(c.id)) return; // drop actions that arrive after the account was deleted but before the socket closed (so the company is not recreated)
      const verdict = limit();
      if (verdict === 'drop') return;
      if (verdict === 'close') return void ws.terminate(); // a flood is cut at once, without waiting for the close handshake
      let m: ClientMsg;
      try {
        m = JSON.parse(String(data)) as ClientMsg;
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;
      if (m.type === 'readRelease') {
        if (m.id === latestRelease) accounts.markReleaseSeen(c.id, latestRelease);
        return;
      }
      if (m.type === 'view') {
        // View updates are limited to one per 0.1 s (stops an attack that keeps the server generating map data for ever-changing wide views). Throttled ones keep only the latest
        const wait = 100 - (Date.now() - lastViewAt);
        if (wait <= 0) {
          lastViewAt = Date.now();
          applyView(m);
        } else {
          pendingView = m;
          viewTimer ??= setTimeout(() => {
            viewTimer = null;
            if (!pendingView) return;
            lastViewAt = Date.now();
            applyView(pendingView);
            pendingView = null;
          }, wait);
        }
      } else if (m.type === 'profile') {
        if (tokens <= 0) return void ws.send(JSON.stringify({ type: 'res', req: m.req, res: { ok: false, msg: LOCALES[lang].tr('操作が多すぎます。少し待ってください') } }));
        tokens -= 5; // saving writes to disk, so it counts for more
        if (!profileTimes.take(String(c.id)))
          return void ws.send(JSON.stringify({ type: 'res', req: m.req, res: { ok: false, msg: LOCALES[lang].tr('操作が多すぎます。少し待ってください') } }));
        const why = accounts.setProfile(c.id, m);
        ws.send(
          JSON.stringify({ type: 'res', req: m.req, res: why ? { ok: false, msg: LOCALES[lang].tr(why) } : { ok: true, msg: LOCALES[lang].tr('会社の情報を保存しました') } }),
        );
      } else if (m.type === 'chat') {
        if (tokens <= 0) return void ws.send(JSON.stringify({ type: 'res', req: m.req, res: { ok: false, msg: LOCALES[lang].tr('操作が多すぎます。少し待ってください') } }));
        tokens--;
        const acc = accounts.byId(c.id);
        const r = chat.post({ id: c.id, name: acc?.company || a.name }, m.text);
        if (r.ok) {
          const out = JSON.stringify({ type: 'chat', msg: r.msg });
          for (const o of clients) if (o.ws.readyState === 1) o.ws.send(out);
        }
        ws.send(JSON.stringify({ type: 'res', req: m.req, res: r.ok ? { ok: true } : { ok: false, msg: LOCALES[lang].tr(r.reason) } }));
      } else if (m.type === 'report') {
        if (tokens <= 0) return void ws.send(JSON.stringify({ type: 'res', req: m.req, res: { ok: false, msg: LOCALES[lang].tr('操作が多すぎます。少し待ってください') } }));
        tokens -= 5;
        const t = typeof m.target === 'number' ? accounts.byId(m.target) : undefined;
        const why = t ? reports.add({ id: c.id, name: a.name }, { id: t.id, name: t.name }, m.reason) : '相手が見つかりません';
        if (!why) tellReport();
        ws.send(
          JSON.stringify({
            type: 'res',
            req: m.req,
            res: why ? { ok: false, msg: LOCALES[lang].tr(why) } : { ok: true, msg: LOCALES[lang].tr('通報を受け付けました。運営が内容を確認します。') },
          }),
        );
      } else if (m.type === 'cmd') {
        if (tokens <= 0) return void ws.send(JSON.stringify({ type: 'res', req: m.req, res: { ok: false, msg: LOCALES[lang].tr('操作が多すぎます。少し待ってください') } }));
        tokens--;
        let res;
        try {
          // Heavy operations (e.g. long auto-laying) are spaced out server-wide (so nobody's screen freezes)
          const heavy = isHeavy(m.cmd);
          const busy = heavy && governor.busy();
          if (busy) res = { ok: false, msg: LOCALES[lang].tr('重い操作が混み合っています。数秒おいて、もう一度お試しください') };
          else {
            const t0 = performance.now();
            res = execute(sim, c.id, m.cmd, lang);
            if (res.ok && (m.cmd.t === 'place' || m.cmd.t === 'ensureStop') && !usage.hasFirstStop(c.id) && ownsStop(c.id)) usage.firstStop(c.id);
            if (res.ok && m.cmd.t === 'routeCreate' && !usage.hasFirstRoute(c.id) && ownsRoute(c.id)) usage.firstRoute(c.id);
            if (heavy) governor.used(performance.now() - t0);
          }
        } catch (e) {
          console.warn('[cmd]', (e as Error).message);
          res = { ok: false, msg: LOCALES[lang].tr('サーバーでエラーが起きました。少し待って、もう一度お試しください') };
        }
        ws.send(JSON.stringify({ type: 'res', req: m.req, res }));
      }
    });
    const drop = () => {
      const was = clients.delete(c);
      usageLeave(c);
      if (was) afterLeave();
    };
    ws.on('close', drop);
    ws.on('error', drop);
  });
});

function status() {
  const d = calendarOf(Math.floor((sim.tick + 18000 / 4) / 18000));
  return {
    captcha: captcha ? { provider: 'turnstile', siteKey: captcha.siteKey } : null,
    mail: recovery.mailEnabled,
    env: { gameVersion: GAME_VERSION, latestRelease, name: ENV_NAME, label: ENV_LABEL, version: APP_VERSION, accountsFollowed: accounts.readOnly },
    tick: sim.tick,
    date: `${d.year}/${d.month}/${d.day}`,
    world: { size: SIZE, seed: SEED },
    towns: sim.map.towns.length,
    pop: Math.floor(sim.map.towns.reduce((s, t) => s + t.pop, 0)),
    vehicles: sim.transit.vehicles.length,
    accounts: accounts.count,
    online: clients.size, // the count only (no names)
    maxOnline: MAX_ONLINE,
    watch: watch.max > 0,
    perf: {
      simMs: +perf.sim.toFixed(1),
      replMs: +perf.repl.toFixed(1),
      loopMs: +perf.loop.toFixed(1),
      throttled: sim.throttled,
      facMsgs: repl.facStats.msgs,
      facKB: Math.round(repl.facStats.bytes / 1024),
    },
  };
}

// ---- Simulation loop ----
let last = performance.now();
let frameN = 0;
const perf = { sim: 0, repl: 0, loop: 0 };
let loopErrors = 0;
setInterval(() => {
  try {
    tickLoop();
  } catch (e) {
    // One failure must not take the whole server down (everyone would be disconnected and rolled back to the last autosave)
    if (++loopErrors <= 20 || loopErrors % 600 === 0) console.error(`[loop] エラー(${loopErrors}回目):`, (e as Error).stack ?? e);
  }
}, 100);
/** Time per loop (100 ms) for making the towns of places nobody had looked at before */
const DISCOVER_MS = 15;
function tickLoop() {
  const now = performance.now();
  // The world stands still while nobody is logged in or watching. With only watchers it runs for the computer companies
  // (players' companies are offline, so they stay frozen)
  if (clients.size === 0 && watch.count === 0) {
    last = now;
    return;
  }
  const tick0 = sim.tick;
  sim.advance((now - last) / 1000, 60);
  ai.step();
  sim.discoverStep(DISCOVER_MS);
  last = now;
  // When the world did not advance by even one tick, send nothing. Sending the same state makes the client alternate between
  // "stalled" and "jumped" stretches, so vehicles look jerky (with game speed 0.5, every other 100 ms loop does not advance)
  if (sim.tick === tick0) return;
  const t1 = performance.now();
  ++frameN;
  broadcast([...clients, ...watch.clients()], frameN % 5 === 0, frameN % 10 === 0);
  const t2 = performance.now();
  perf.sim = perf.sim * 0.9 + (t1 - now) * 0.1;
  perf.repl = perf.repl * 0.9 + (t2 - t1) * 0.1;
  perf.loop = perf.loop * 0.9 + (t2 - now) * 0.1;
}
/** Send one frame to players and watchers; every so often also the structure, and once a second the figures */
function broadcast(all: Client[], structure: boolean, second: boolean): void {
  watch.aim();
  repl.frame(all);
  if (structure) repl.structure(all);
  if (second) repl.misc(clients);
  if (second) watch.report(undefined, clients.size);
}
// The most people connected / watching at once, for the day and the hour (checked every 20 s)
setInterval(() => usage.observe(clients.size, watch.count), 20_000).unref();
// Watch for trouble every 30 s and tell the operator (only when a webhook is set)
if (alerts.enabled) {
  const dog = new Watchdog(alerts, undefined, `${DATA}/stream-seen`);
  setInterval(
    () => dog.tick({ throttled: sim.throttled, loopMs: perf.loop, errors: loopErrors, rssMB: process.memoryUsage().rss / 1048576, streamers: watch.streamers }),
    30_000,
  ).unref();
  alerts.notice(`サーバーが起動しました(${GAME_VERSION})`);
}
setInterval(() => void saveWorld().catch((e) => console.error('[world] 保存に失敗:', (e as Error).message)), 5 * 60 * 1000);
// Unexpected exceptions and unhandled rejections must not kill the server (log and continue). On SIGTERM, save before exiting
process.on('uncaughtException', (e) => console.error('[fatal?] 未処理の例外:', e.stack ?? e));
process.on('unhandledRejection', (e) => console.error('[fatal?] 未処理の失敗:', e));
// A ban made on the live side must also reach players already connected to this world (the next version reads the live accounts, so it never sees the kick).
// Check every 10 s and disconnect anyone whose account is now suspended (only the explicit ban flag counts, never a missing account)
// The same for a password changed on the live side
setInterval(() => {
  for (const c of [...clients]) {
    if (accounts.byId(c.id)?.banned) kick(c.id, 4005);
    else if (accounts.byId(c.id) && accounts.sessionStamp(c.id) !== stamps.get(c)) kick(c.id, 4006);
  }
}, 10_000).unref();
// Detect dead connections (clean up sockets that went silent, e.g. after a phone switched networks)
setInterval(() => {
  for (const ws of wss.clients) {
    const w = ws as typeof ws & { alive?: boolean };
    if (w.alive === false) {
      ws.terminate();
      continue;
    }
    w.alive = false;
    ws.ping();
  }
}, 30000);
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    usage.flush();
    accounts.exportNow();
    void saveWorld()
      .catch((e) => console.error('[world] 保存に失敗:', (e as Error).message))
      .finally(() => {
        chat.close();
        history?.close();
        folderLock.close();
        process.exit(0);
      });
  });

/** The operator's screen in a browser, on its own port (off unless ADMIN_UI_PORT and ADMIN_KEY are set). It listens only on this machine unless ADMIN_UI_HOST says otherwise */
const ADMIN_UI_PORT = Number(process.env.ADMIN_UI_PORT ?? 0);
if (ADMIN_UI_PORT && ADMIN_KEY) {
  const ui = createAdminConsole(
    ADMIN_KEY,
    (action, who, text, ip = '') => adminLogged({ via: 'ui', ip }, action, who, text),
    (ip) => recordAdmin(ADMIN_LOG, { via: 'ui', ip }, 'login', '', '', 'wrong-key'),
  );
  ui.on('error', (e) => console.error('[admin] 管理画面を開けません:', e.message));
  ui.listen(ADMIN_UI_PORT, process.env.ADMIN_UI_HOST ?? '127.0.0.1', () => console.log(`[admin] 管理画面 :${ADMIN_UI_PORT}`));
}

server.listen(PORT, () =>
  console.log(`[server] ${ENV_LABEL}(${ENV_NAME}) ${APP_VERSION} http/ws :${PORT} (同時接続の上限 ${MAX_ONLINE}人${accounts.readOnly ? '・アカウントは本稼働側を使用' : ''})`),
);
