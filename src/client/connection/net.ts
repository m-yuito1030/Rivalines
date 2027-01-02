import { lang, localizeMoney, tr } from '../i18n';
import type { ClientMsg, Cmd, CmdResult, ServerMsg } from '../../shared/protocol';
import type { HistoryRange } from '../../shared/protocol/history';

/** The key of the saved login. It has kept this name since v2, when v1 still ran on the same domain; v1 was retired in v3. Renaming it would log everyone out, so it stays */
const SESSION = 'rivalines-v2-session';

/** What login, sign-up and recovery answer. `recoveryCode` and `pending` come only with a sign-up */
export interface AuthReply {
  ok: boolean;
  reason?: string;
  token?: string;
  name?: string;
  recoveryCode?: string;
  /** A code was mailed: send it back with this ID (sign-up: confirmSignup) */
  pending?: string;
}

/**
 * Where this page is served from (e.g. / or /live/). The API and WebSocket are relative to it.
 */
export const BASE = location.pathname.replace(/[^/]*$/, '');

/**
 * Go back to the login screen. When this page is served below the entrance (/live/), that is the portal one level up (where you log in);
 * otherwise (a single-world setup, or the dev server) the page's own login form, by reloading.
 */
export function toLoginScreen(): void {
  if (BASE !== '/') location.href = new URL('../', location.href).href;
  else location.reload();
}

/** The connection to the server (login, sending commands, and delivering received messages) */
/** Where this visit came from: a link's `?src=` tag, else the kind of site that linked here. Never a full address */
function visitSource(): string {
  const tag = (new URLSearchParams(location.search).get('src') ?? '').toLowerCase();
  if (/^[a-z0-9_-]{1,16}$/.test(tag)) return tag;
  let host = '';
  try {
    host = new URL(document.referrer).hostname;
  } catch {
    // no referrer
  }
  if (!host || host === location.hostname) return 'direct';
  if (/(^|\.)(x|twitter)\.com$|^t\.co$/.test(host)) return 'x';
  if (/(^|\.)twitch\.tv$/.test(host)) return 'twitch';
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return 'youtube';
  if (/(^|\.)discord(app)?\.com$/.test(host)) return 'discord';
  if (/(^|\.)reddit\.com$/.test(host)) return 'reddit';
  if (/(^|\.)(google|bing|yahoo|duckduckgo)\./.test(host)) return 'search';
  return 'other';
}

export class Net {
  private ws: WebSocket | null = null;
  private req = 0;
  private pending = new Map<number, (r: CmdResult) => void>();
  onMessage: (m: ServerMsg) => void = () => {};
  onClose: (code: number) => void = () => {};
  /** Receiving chat. Messages that arrive before the screen is ready are held and handed over when the handler is set */
  private chatHandler: ((m: Extract<ServerMsg, { type: 'chat' | 'chatlog' }>) => void) | null = null;
  private chatBuf: Extract<ServerMsg, { type: 'chat' | 'chatlog' }>[] = [];
  setChatHandler(fn: (m: Extract<ServerMsg, { type: 'chat' | 'chatlog' }>) => void): void {
    this.chatHandler = fn;
    for (const m of this.chatBuf.splice(0)) fn(m);
  }
  you = '';
  id = 0;
  releases?: Extract<ServerMsg, { type: 'init' }>['releases'];
  readRelease(id: number) {
    this.send({ type: 'readRelease', id });
  }
  /** The steps of "Add to Home Screen" were closed, or are not needed (open as an app): the server does not send `installGuide` again */
  installGuideSeen(): void {
    this.send({ type: 'installGuideSeen' });
  }
  /** The player closed a kept notice (the server forgets it) */
  ackNotice(id: number): void {
    this.send({ type: 'notice-ack', id });
  }

  /** The saved session (to skip the login) */
  saved(): { token: string; name: string } | null {
    try {
      const s = JSON.parse(localStorage.getItem(SESSION) ?? 'null') as { token?: string; name: string } | null;
      return s?.token ? { token: s.token, name: s.name } : null;
    } catch {
      return null;
    }
  }

  logout(): void {
    localStorage.removeItem(SESSION);
    this.ws?.close(1000);
  }

  /**
   * Tell the server that the page was opened ('visit', once per browser tab session) or the register screen was opened ('register'). The server adds
   * it to a daily total; nothing that identifies the person is sent, and a failure is ignored
   */
  hit(kind: 'visit' | 'register'): void {
    if (kind === 'visit') {
      try {
        if (sessionStorage.getItem('rivalines-hit')) return;
        sessionStorage.setItem('rivalines-hit', '1');
      } catch {
        // storage blocked: count every open
      }
    }
    void fetch(`${BASE}api/hit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(kind === 'visit' ? { kind, src: visitSource() } : { kind }),
      keepalive: true,
    }).catch(() => {});
  }

  async auth(kind: 'login' | 'register', name: string, password: string, captcha = '', email = ''): Promise<AuthReply> {
    const r = await fetch(`${BASE}api/${kind}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, password, lang: lang(), ...(captcha ? { captcha } : {}), ...(email ? { email } : {}) }),
    });
    const j = (await r.json()) as AuthReply;
    // A sign-up that waits for the mailed code is not a login yet
    if (j.ok && j.token) localStorage.setItem(SESSION, JSON.stringify({ token: j.token, name: j.name }));
    return j;
  }

  /** The code from the sign-up mail: makes the account and logs in */
  confirmSignup(pending: string, code: string): Promise<AuthReply> {
    return this.recovery('register/confirm', { pending, code });
  }

  /**
   * Recovery calls: forgot (mail), the mailed link, the recovery code, and the recovery settings. A login that comes back (a new password was set)
   * is saved like a normal login.
   */
  async recovery(
    path: string,
    body: Record<string, unknown>,
  ): Promise<AuthReply & { hasEmail?: boolean; hasCode?: boolean; mail?: boolean; code?: string; email?: string | null }> {
    const r = await fetch(`${BASE}api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, lang: lang() }) });
    const j = (await r.json()) as AuthReply & { hasEmail?: boolean; hasCode?: boolean; mail?: boolean; code?: string; email?: string | null };
    if (j.ok && j.token) localStorage.setItem(SESSION, JSON.stringify({ token: j.token, name: j.name }));
    return j;
  }

  /** Connect and wait for the server's first message (init) */
  connect(token: string): Promise<Extract<ServerMsg, { type: 'init' }>> {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}${BASE}ws?token=${token}&lang=${lang()}`);
      this.ws = ws;
      let inited = false;
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data as string) as ServerMsg;
        if (m.type === 'res') {
          // The server writes amounts in yen; show them in the player's currency
          this.pending.get(m.req)?.(m.res.msg ? { ...m.res, msg: localizeMoney(m.res.msg) } : m.res);
          this.pending.delete(m.req);
          return;
        }
        if (m.type === 'notice') {
          document.dispatchEvent(new CustomEvent('rivalines:notice'));
          return;
        }
        if (m.type === 'chat' || m.type === 'chatlog') {
          if (this.chatHandler) this.chatHandler(m);
          else this.chatBuf.push(m);
          return;
        }
        if (m.type === 'init') {
          inited = true;
          this.you = m.you;
          this.id = m.id;
          this.releases = m.releases;
          resolve(m);
        }
        this.onMessage(m);
      };
      ws.onerror = () => {
        if (!inited) reject(new Error(tr('サーバーに接続できません')));
      };
      ws.onclose = (e) => {
        for (const f of this.pending.values()) f({ ok: false, msg: tr('接続が切れました') });
        this.pending.clear();
        if (!inited) {
          // Do not delete the session (the server may just be down for a moment). The caller decides whether it is invalid
          reject(
            new Error(
              e.code === 4003
                ? tr('満員です(同時に遊べる人数の上限に達しています)。しばらくしてからもう一度お試しください')
                : e.code === 1006
                  ? tr('ログインの有効期限が切れたか、サーバーに接続できません')
                  : tr('接続が切れました'),
            ),
          );
        } else this.onClose(e.code);
      };
    });
  }

  private send(m: ClientMsg): void {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  /** Send an action to the server and wait for the result */
  cmd(cmd: Cmd): Promise<CmdResult> {
    return new Promise((resolve) => {
      if (this.ws?.readyState !== 1) return resolve({ ok: false, msg: tr('接続が切れています') });
      const req = ++this.req;
      this.pending.set(req, resolve);
      this.send({ type: 'cmd', req, cmd });
      setTimeout(() => {
        if (this.pending.delete(req)) resolve({ ok: false, msg: tr('サーバーの応答がありません') });
      }, 15000);
    });
  }

  /** Save the company name, profile, and color */
  profile(company: string, bio: string, color: number): Promise<CmdResult> {
    return new Promise((resolve) => {
      if (this.ws?.readyState !== 1) return resolve({ ok: false, msg: tr('接続が切れています') });
      const req = ++this.req;
      this.pending.set(req, resolve);
      this.send({ type: 'profile', req, company, bio, color });
      setTimeout(() => {
        if (this.pending.delete(req)) resolve({ ok: false, msg: tr('サーバーの応答がありません') });
      }, 15000);
    });
  }

  /** Post to the public chat */
  chat(text: string): Promise<CmdResult> {
    return new Promise((resolve) => {
      if (this.ws?.readyState !== 1) return resolve({ ok: false, msg: tr('接続が切れています') });
      const req = ++this.req;
      this.pending.set(req, resolve);
      this.send({ type: 'chat', req, text });
      setTimeout(() => {
        if (this.pending.delete(req)) resolve({ ok: false, msg: tr('サーバーの応答がありません') });
      }, 15000);
    });
  }

  /** Report another player to the operators */
  report(target: number, reason: string): Promise<CmdResult> {
    return new Promise((resolve) => {
      if (this.ws?.readyState !== 1) return resolve({ ok: false, msg: tr('接続が切れています') });
      const req = ++this.req;
      this.pending.set(req, resolve);
      this.send({ type: 'report', req, target, reason });
      setTimeout(() => {
        if (this.pending.delete(req)) resolve({ ok: false, msg: tr('サーバーの応答がありません') });
      }, 15000);
    });
  }

  /** The company's fiscal reports older than period `before`, from the server's database (at most 10; protocol/history.ts) */
  fiscalHistory(before: number): Promise<CmdResult> {
    return this.ask((req) => ({ type: 'fiscalHistory', req, before }));
  }

  /** The company's days of the last `days` game days, from the server's database (protocol/history.ts) */
  companyHistory(days: HistoryRange): Promise<CmdResult> {
    return this.ask((req) => ({ type: 'companyHistory', req, days }));
  }

  /** The delays of one of the company's routes, per stop (protocol/delay.ts) */
  /** The map's delay display was switched on this device: only this connection then gets the company's vehicles' delays (I-crossing-passengers.md 5.5) */
  setDelayOverlay(on: boolean): void {
    this.send({ type: 'setDelayOverlay', on });
  }
  routeDelay(routeId: number): Promise<CmdResult> {
    return this.ask((req) => ({ type: 'routeDelay', req, routeId }));
  }

  /** Ask the server for records and wait for the answer `{ type: 'res', req }` */
  private ask(msg: (req: number) => ClientMsg): Promise<CmdResult> {
    return new Promise((resolve) => {
      if (this.ws?.readyState !== 1) return resolve({ ok: false, msg: tr('接続が切れています') });
      const req = ++this.req;
      this.pending.set(req, resolve);
      this.send(msg(req));
      setTimeout(() => {
        if (this.pending.delete(req)) resolve({ ok: false, msg: tr('サーバーの応答がありません') });
      }, 15000);
    });
  }

  /** While this screen is changing the password: resolves to whether it worked. The server cuts every connection then, this one included */
  changingPassword: Promise<boolean> | null = null;

  /** Change the password / leave (both are confirmed with the current password) */
  account(kind: 'password' | 'leave', name: string, password: string, newPassword = ''): Promise<{ ok: boolean; reason?: string }> {
    const done = this.sendAccount(kind, name, password, newPassword);
    if (kind === 'password')
      this.changingPassword = done.then(
        (r) => r.ok,
        () => false,
      );
    return done;
  }

  private async sendAccount(kind: 'password' | 'leave', name: string, password: string, newPassword: string): Promise<{ ok: boolean; reason?: string }> {
    const r = await fetch(`${BASE}api/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password, newPassword }) });
    const j = (await r.json()) as { ok: boolean; reason?: string; token?: string; name?: string };
    if (j.ok && kind === 'password') localStorage.setItem(SESSION, JSON.stringify({ token: j.token, name: j.name }));
    if (j.ok && kind === 'leave') localStorage.removeItem(SESSION);
    return j;
  }

  sendView(x0: number, y0: number, x1: number, y1: number): void {
    this.send({ type: 'view', x0, y0, x1, y1 });
  }
}

export const net = new Net();
