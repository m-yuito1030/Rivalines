import { promptReload } from '../ui/releaseNews';
import { Simulation, type SimState } from '../../shared/sim/simulation';
import { makeWorldMap } from '../../shared/world/bigTerrain';
import { CLIENT_HEIGHT_CHUNKS } from '../../shared/world/constants';
import type { GameMap } from '../../shared/world/gameMap';
import { BASE, net, toLoginScreen } from '../connection/net';
import { Mirror } from '../connection/mirror';
import { $, sleep } from './dom';
import { tr } from '../i18n';
import { openRegisterModal } from './registerModal';
import { askMailCode, mailAvailable, openForgotModal, openResetModal, showRecoveryCode } from './recoveryModal';
import { type CaptchaHandle, captchaWaitMessage, mountCaptcha } from './captcha';
import { initVersionGuard } from './versionGuardPage';
import { installGuideOnEntry } from './installGuide';
import './resuming.css';

/** What to do after entering a world (starting the game screen). Passed in from main */
export type StartGame = (map: GameMap, sim: Simulation, mirror: Mirror, startAt: { x: number; y: number }, cam?: { x: number; y: number; zoom: number }) => Promise<void>;

/**
 * Login, registration, resuming with a saved login, and automatic reconnection when disconnected.
 * On a successful login, receive the world and call startGame.
 */
/** Translate a reason sent by the server. A suspension reason carries the operator's text, so translate only the fixed part around it */
const BAN_PREFIX = 'このアカウントは利用停止中です(理由: ';
const trReason = (reason: string): string =>
  reason.startsWith(BAN_PREFIX) && reason.endsWith(')') ? tr('このアカウントは利用停止中です(理由: {reason})', { reason: reason.slice(BAN_PREFIX.length, -1) }) : tr(reason);

export function initAuth(startGame: StartGame): void {
  const formNote = $('note');
  const errEl = $('err');
  const resumingEl = $('resuming');
  const resumeNote = $('resumeNote');
  const resumeOther = $<HTMLButtonElement>('resumeOther');
  /** Status text: shown under the login form, and on the "restoring your login" screen if that is what is showing */
  const note = {
    set textContent(v: string) {
      formNote.textContent = v;
      resumeNote.textContent = v;
    },
  };
  /** Show the login form (and hide the restoring screen) */
  const showForm = () => {
    resumingEl.hidden = true;
    $('startForm').hidden = false;
  };
  /** Show the restoring screen instead of the form, so a player with a saved login does not start typing */
  const showResuming = () => {
    $('startForm').hidden = true;
    resumingEl.hidden = false;
    resumeNote.textContent = tr('ログインを復元しています…');
    resumeOther.textContent = tr('別のアカウントでログインする');
  };
  /** An empty state for the client's "mirror" (the server advances the world) */
  const emptyState = (): SimState => ({
    tick: 0,
    speed: 1,
    rng: 1,
    towns: [],
    transit: { nextId: 1, delivered: 0, transfers: 0, stops: [], routes: [], vehicles: [] },
  });

  // Before login: a page older than the one being served reloads at once (K-app-shell.md 2.4)
  const guard = initVersionGuard(
    () => (note.textContent = tr('新しい版を読み込んでいます')),
    (version) => promptReload(version, true),
  );

  /** After login, enter the world */
  async function enterWorld(token: string, fresh = false): Promise<void> {
    // Someone who has just registered sees their own wording, not the same text as everyone who logs in
    note.textContent = fresh ? tr('アカウントを作成しました。ワールドに入っています…') : tr('サーバーに接続中…');
    const init = await net.connect(token);
    // The server's version differs from this page's: reload only when the page being served differs too (during an update the server may be the one behind)
    if (await guard.onServerVersion(init.version, __APP_VERSION__)) return;
    const map = makeWorldMap(init.world.size, init.world.seed);
    map.maxHeightChunks = CLIENT_HEIGHT_CHUNKS;
    const sim = new Simulation(map, emptyState(), { multi: true });
    const mirror = new Mirror(map, sim);
    mirror.industryOn = !!init.industry;
    net.onMessage = (m) => mirror.apply(m);
    const start = init.start ?? { x: map.size / 2, y: map.size / 2 };
    const R = 48;
    net.sendView(start.x - R, start.y - R, start.x + R, start.y + R);
    note.textContent = fresh ? tr('会社を準備しています…') : tr('ワールドを受信中…');
    await new Promise<void>((res) => {
      mirror.onFirst = res;
      setTimeout(res, 8000);
    });
    const first = !init.start ? map.towns[0] : null;
    const cam = init.start ? undefined : undefined;
    // A new account sees the steps of "Add to Home Screen" once, before the map (K-app-shell.md 3.1)
    if (init.installGuide) await installGuideOnEntry();
    await startGame(map, sim, mirror, first ? { x: first.x, y: first.y } : start, cam);
  }

  const authBusy = (b: boolean) => document.querySelectorAll<HTMLButtonElement>('#startForm button').forEach((x) => (x.disabled = b));
  /** A stale page left after a rebuild cannot read a distributed file that is gone: reload it, under the same limit as the version guard */
  const reloadOnStale = () => void guard.onStaleFiles();
  window.addEventListener('vite:preloadError', (e) => {
    e.preventDefault();
    reloadOnStale();
  });

  // The human check on the login form (when the server has it turned on)
  let loginCaptcha: CaptchaHandle | null = null;
  void mountCaptcha($('cfGame')).then((c) => (loginCaptcha = c));

  async function doAuth(kind: 'login' | 'register'): Promise<void> {
    errEl.textContent = '';
    if (loginCaptcha && !loginCaptcha.token()) return void (errEl.textContent = captchaWaitMessage());
    authBusy(true);
    try {
      const tok = loginCaptcha?.token() ?? '';
      loginCaptcha?.reset();
      const r = await net.auth(kind, $<HTMLInputElement>('uname').value, $<HTMLInputElement>('upw').value, tok);
      if (!r.ok) {
        errEl.textContent = r.reason ? trReason(r.reason) : tr('処理に失敗しました。もう一度お試しください');
        return authBusy(false);
      }
      await enterWorld(r.token!, kind === 'register');
    } catch (e) {
      const msg = (e as Error).message;
      if (/module script|dynamically imported module|Failed to fetch dynamically/i.test(msg)) return reloadOnStale();
      errEl.textContent = msg;
      authBusy(false);
    }
  }
  $('startForm').addEventListener('submit', (e) => {
    e.preventDefault();
    void doAuth('login');
  });
  /** The login field also takes an address: do not carry that over as a name */
  const nameOnly = (v: string) => (v.includes('@') ? '' : v);
  // Sign-up has its own window (its own fields, notes, and agreement), separate from the login form
  net.hit('visit');
  $('register').addEventListener('click', () => {
    errEl.textContent = '';
    net.hit('register');
    void mailAvailable().then((mailOn) =>
      openRegisterModal(
        nameOnly($<HTMLInputElement>('uname').value),
        async (name, password, captcha, email) => {
          const r = await net.auth('register', name, password, captcha, email);
          if (!r.ok) return { ok: false, reason: r.reason };
          let token = r.token;
          if (r.pending) {
            const done = await askMailCode(email, (code) => net.confirmSignup(r.pending!, code));
            if (!done) return { ok: false, reason: '' }; // closed: back to the form, to correct the address or try again
            token = done.token;
          }
          // Without mail the recovery code is shown, once: wait until the player has saved it, then go in
          if (r.recoveryCode) await showRecoveryCode(r.recoveryCode);
          authBusy(true);
          void enterWorld(token!, true).catch((e: Error) => {
            errEl.textContent = e.message;
            authBusy(false);
          });
          return { ok: true };
        },
        $<HTMLInputElement>('upw').value,
        mailOn,
      ),
    );
  });
  // "Forgot my name or password" under the login form. A saved login from recovery goes straight into the world
  const forgot = $('forgot');
  forgot.textContent = tr('名前やパスワードを忘れた方へ');
  const loginWith = (token: string) => {
    authBusy(true);
    void enterWorld(token).catch((e: Error) => {
      errEl.textContent = e.message;
      authBusy(false);
    });
  };
  forgot.addEventListener('click', (e) => {
    e.preventDefault();
    errEl.textContent = '';
    void mailAvailable().then((mailOn) => openForgotModal(mailOn, loginWith));
  });
  // The link in the recovery mail: ?reset=… (choose a new password)
  {
    const q = new URLSearchParams(location.search);
    const reset = q.get('reset');
    const wantsForgot = q.get('forgot') === '1';
    if (reset || wantsForgot) history.replaceState(null, '', location.pathname);
    // The entrance page's "forgot" link: show the login screen with the recovery window open
    if (wantsForgot && !reset) {
      net.logout();
      showForm();
      void mailAvailable().then((mailOn) => openForgotModal(mailOn, loginWith));
    }
    if (reset && /^r[0-9.a-f]+$/.test(reset)) {
      net.logout();
      showForm();
      openResetModal(reset, loginWith);
    }
  }
  void fetch(`${BASE}api/status`)
    .then((r) => r.json())
    .then((s: { world: { size: number }; accounts: number; maxOnline: number; online: number }) => {
      formNote.textContent = tr('サーバー稼働中: {size}² / 登録{accounts}人 / オンライン{online}/{max}人', {
        size: s.world.size,
        accounts: s.accounts,
        online: s.online,
        max: s.maxOnline,
      });
    })
    .catch(() => (formNote.textContent = tr('サーバーに接続できません')));
  const serverUp = () =>
    fetch(`${BASE}api/status`)
      .then((r) => r.ok)
      .catch(() => false);
  /** Re-enter with the saved login. While the server is down, wait and retry; go back to the login screen only when the token is invalid */
  async function resume(token: string): Promise<void> {
    for (let i = 0; i < 90; i++) {
      try {
        await enterWorld(token);
        return;
      } catch {
        if (await serverUp()) {
          net.logout(); // the server is up but we cannot get in = the token is invalid
          note.textContent = '';
          showForm();
          return;
        }
        resumeOther.hidden = false; // while waiting for the server, the player can still choose to log in again
        note.textContent = tr('サーバーに再接続しています…');
        await sleep(2000);
      }
    }
    resumeOther.hidden = false;
    note.textContent = tr('サーバーに接続できませんでした。少し待ってからページを再読み込みしてください。');
  }
  resumeOther.addEventListener('click', () => {
    net.logout();
    toLoginScreen();
  });
  {
    const saved = net.saved();
    if (saved) {
      showResuming();
      void resume(saved.token);
    } else showForm();
  }
  const inMaintenance = () =>
    fetch(`${BASE}api/status`, { cache: 'no-store' })
      .then((r) => r.status === 503 && r.headers.has('x-maintenance'))
      .catch(() => false);
  net.onClose = (code) => {
    if (code === 4006) {
      // This screen changed the password: the new login is already saved, so just come back in. Any other screen must log in again
      void (net.changingPassword ?? Promise.resolve(false)).then((mine) => {
        if (mine) return location.reload();
        alert(tr('パスワードが変更されたため、切断されました。新しいパスワードでログインしてください'));
        net.logout();
        toLoginScreen();
      });
      return;
    }
    if (code === 4000) {
      alert(tr('別の場所でログインされたため切断されました'));
      location.reload();
      return;
    }
    if (code === 4001 || code === 4005) {
      alert(tr(code === 4005 ? '利用停止または退会により、切断されました' : '運営により切断されました(パスワードの変更を含む)。もう一度ログインしてください'));
      net.logout();
      toLoginScreen();
      return;
    }
    // On a network switch, a phone going to the background, a server restart, and so on: wait until it is back and rejoin automatically (the login is saved, so it just resumes)
    const bar = document.createElement('div');
    bar.id = 'netBar';
    bar.setAttribute('role', 'alert');
    bar.dataset.title = tr('警告');
    bar.textContent = tr('接続が切れました。再接続しています…');
    document.body.appendChild(bar);
    void (async () => {
      // During maintenance, reload at once: the reload shows the maintenance page
      while (!(await serverUp()) && !(await inMaintenance())) await sleep(2000);
      // A newer page may be served by now: reload toward it (a signed address), otherwise just as before
      await guard.beforeReconnectReload(() => location.reload());
    })();
  };
}
