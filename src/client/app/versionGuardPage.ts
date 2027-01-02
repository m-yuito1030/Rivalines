import { BASE } from '../connection/net';
import { tr } from '../i18n';
import { COUNTDOWN_S, createGuard, fetchBuild, longAway, PERIOD_MS, type Guard } from './versionGuard';

/** The game page's version guard (K-app-shell.md 2.4). Created once, before login */
let guard: Guard | null = null;

/** While playing: "updating to the new version" with a short countdown (mock 6 of the v3 screens) */
function countdown(done: () => void): void {
  const box = document.createElement('div');
  box.id = 'versionSwitch';
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-live', 'assertive');
  document.body.appendChild(box);
  let n = COUNTDOWN_S;
  const draw = () => {
    box.innerHTML = '';
    const card = document.createElement('div');
    const h = document.createElement('b');
    h.textContent = tr('新しい版に更新します');
    const count = document.createElement('p');
    count.textContent = tr('{n}秒後に画面を再読み込みします。', { n });
    const note = document.createElement('small');
    note.textContent = tr('完了した操作はサーバーに保存されています。線路を引いている途中など、完了していない操作は取り消されます。');
    card.append(h, count, note);
    box.appendChild(card);
  };
  draw();
  const timer = setInterval(() => {
    n--;
    if (n > 0) return draw();
    clearInterval(timer);
    box.remove();
    done();
  }, 1000);
}

/**
 * Start the checks of the game page: on opening (before login), on coming back after 5 minutes or more, and when a stored page is shown again.
 * `loading` shows "loading the new version" on the login screen; `stuck` shows the reload bar when the limit is reached.
 */
export function initVersionGuard(loading: () => void, stuck: (version: string) => void): Guard {
  guard = createGuard(
    {
      current: __BUILD_ID__,
      served: () => fetchBuild(BASE + 'build.json'),
      storage: sessionStorage,
      href: () => location.href,
      replace: (url) => location.replace(url),
    },
    { loading, countdown, stuck },
  );
  void guard.check('open');
  let hiddenAt: number | null = document.hidden ? Date.now() : null;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return void (hiddenAt = Date.now());
    const away = longAway(hiddenAt, Date.now());
    hiddenAt = null;
    if (away) void guard!.check('resume');
  });
  window.addEventListener('pageshow', (e) => e.persisted && void guard!.check('resume'));
  return guard;
}

/**
 * While playing: every 5 minutes (only while the page is in front), compare and count down to a reload.
 * `then` runs after a check that did not reload (the release news uses it for its own check).
 */
export function startPlayingChecks(then: () => void): void {
  window.setInterval(async () => {
    if (document.hidden || !guard) return;
    if (!(await guard.check('playing'))) then();
  }, PERIOD_MS);
}
