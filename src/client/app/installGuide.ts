/**
 * The steps of "Add to Home Screen" (design v3 K-app-shell.md 3, R-52). Shown once after signing up, before the world opens, and at any time from
 * "More". The steps are those of the device the page is open in; the others are under "Steps for other devices".
 */
import './install.css';
import { net } from '../connection/net';
import { tr } from '../i18n';
import { PICTURES, type PictureId } from '../ui/install/pictures';
import { esc } from './dom';
import { PLATFORMS_WITH_STEPS, installPlatform, isStandalone, type InstallPlatform } from './installPlatform';

/** The browser's own install prompt (Chrome and Edge). Not in the DOM types yet */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let promptEvent: InstallPromptEvent | null = null;
/** The browser sends its install prompt soon after the page opens: call this first thing, and keep it for the button */
export function keepInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    promptEvent = e as InstallPromptEvent;
  });
  window.addEventListener('appinstalled', () => (promptEvent = null));
}

type Kind = 'home' | 'pc' | 'dock';
interface Steps {
  name: () => string;
  kind: Kind;
  steps: [() => string, PictureId][];
  note?: () => string;
}
const addLast = () => tr('「追加」をタップします。ホーム画面のアイコンから開くと、全画面で遊べます。');
const homeMenu = () => tr('メニューを下にスクロールし、「ホーム画面に追加」をタップします。');
const STEPS: Record<Exclude<InstallPlatform, 'other'>, Steps> = {
  iphone: {
    name: () => tr('iPhone(Safari)'),
    kind: 'home',
    steps: [
      [() => tr('画面の下にある共有ボタンをタップします。見当たらないときは、ページメニューボタン(…)をタップしてから「共有」をタップします。'), 'phoneShareBottom'],
      [homeMenu, 'phoneMenu'],
      [addLast, 'phoneHome'],
    ],
  },
  ipad: {
    name: () => tr('iPad(Safari)'),
    kind: 'home',
    steps: [
      [() => tr('画面の上(アドレスバーの右)にある共有ボタンをタップします。見当たらないときは、ページメニューボタン(…)をタップしてから「共有」をタップします。'), 'tabletShareTop'],
      [homeMenu, 'phoneMenu'],
      [addLast, 'phoneHome'],
    ],
  },
  iosOther: {
    name: () => tr('iPhone・iPad(Chrome・Edge・Firefox)'),
    kind: 'home',
    steps: [
      [() => tr('アドレスバーにある共有ボタンをタップします。'), 'phoneShareBar'],
      [homeMenu, 'phoneMenu'],
      [addLast, 'phoneHome'],
    ],
    note: () => tr('iOS 16.4 より前の iPhone・iPad では、Safari 以外のブラウザからは追加できません。Safari で開き直してから追加してください。'),
  },
  androidChrome: {
    name: () => tr('Android(Chrome・Edge)'),
    kind: 'home',
    steps: [
      [() => tr('アドレスバーの右にあるその他アイコン(︙)をタップします。'), 'phoneDots'],
      [() => tr('「ホーム画面に追加」または「インストールしてショートカットを作成」をタップします。'), 'phoneMenu'],
      [() => tr('確認画面で「インストール」または「追加」をタップします。ホーム画面のアイコンから開くと、全画面で遊べます。'), 'phoneDialog'],
    ],
  },
  androidFirefox: {
    name: () => tr('Android(Firefox)'),
    kind: 'home',
    steps: [
      [() => tr('画面の右上または右下にあるメニューボタン(︙)をタップします。'), 'phoneDots'],
      [() => tr('「インストール」または「ホーム画面に追加」をタップします。'), 'phoneMenu'],
      [() => tr('確認画面で「追加」をタップします。ホーム画面のアイコンから開くと、全画面で遊べます。'), 'phoneDialog'],
    ],
  },
  desktopChromium: {
    name: () => tr('パソコン(Chrome・Edge)'),
    kind: 'pc',
    steps: [
      [() => tr('アドレスバーの右にあるインストール アイコンをクリックします。'), 'pcInstall'],
      [() => tr('確認画面で「インストール」をクリックします。'), 'pcDialog'],
      [() => tr('Rivalines が別のウィンドウで開きます。次からは、スタートメニューやデスクトップのアイコンから開けます。'), 'pcWindow'],
    ],
  },
  macSafari: {
    name: () => tr('Mac(Safari)'),
    kind: 'dock',
    steps: [
      [() => tr('メニューバーの「ファイル」から「Dockに追加」を選びます。'), 'macMenu'],
      [() => tr('名前を確かめて、「追加」をクリックします。'), 'pcDialog'],
      [() => tr('Dock のアイコンから開くと、Rivalines が別のウィンドウで開きます。'), 'macDock'],
    ],
  },
};
const TITLE: Record<Kind, () => string> = {
  home: () => tr('ホーム画面に追加する'),
  pc: () => tr('パソコンにインストールする'),
  dock: () => tr('Dockに追加する'),
};
const LEAD: Record<Kind, () => string> = {
  home: () => tr('ホーム画面に追加すると、Rivalines をアプリのように全画面で使えます。'),
  pc: () => tr('パソコンにインストールすると、Rivalines をアプリのように別のウィンドウで使えます。'),
  dock: () => tr('Dockに追加すると、Rivalines をアプリのように別のウィンドウで使えます。'),
};

/**
 * Open the steps. entering: shown once right after signing up, before the world opens ("Close and enter the world");
 * otherwise from "More" ("Close"). Resolves when the window is closed.
 */
export function openInstallGuide(entering = false): Promise<void> {
  const mine = installPlatform(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  let shown: InstallPlatform = mine;
  const prev = document.activeElement as HTMLElement | null;
  const wrap = document.createElement('div');
  wrap.className = 'register-modal install-guide';
  const box = document.createElement('div');
  box.className = 'box';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  wrap.append(box);

  const render = () => {
    const s = shown === 'other' ? null : STEPS[shown];
    const kind: Kind = s?.kind ?? 'home';
    box.setAttribute('aria-label', TITLE[kind]());
    // The browser's own button, when it offers one, for the device the page is open in
    const canPrompt = promptEvent && shown === mine && (mine === 'androidChrome' || mine === 'desktopChromium');
    const others = PLATFORMS_WITH_STEPS.filter((p) => p !== shown);
    box.innerHTML = `<h2>${esc(TITLE[kind]())}</h2>
      <p>${esc(LEAD[kind]())}${s ? ` <span class="ig-muted">${esc(tr('{device}の手順です。', { device: s.name() }))}</span>` : ''}</p>
      ${
        canPrompt
          ? `<div class="ig-prompt"><p>${esc(kind === 'pc' ? tr('このブラウザでは、このボタンからもインストールできます。押すと、ブラウザの確認画面が表示されます。') : tr('このブラウザでは、このボタンからも追加できます。押すと、ブラウザの確認画面が表示されます。'))}</p><button type="button" class="primary" data-ig="prompt">${esc(kind === 'pc' ? tr('インストール') : tr('ホーム画面に追加'))}</button></div>`
          : ''
      }
      ${
        s
          ? `<ol class="ig-steps">${s.steps.map(([text, pic]) => `<li><div class="ig-pic">${PICTURES[pic]}</div><p>${esc(text())}</p></li>`).join('')}</ol>${s.note ? `<p class="ig-muted">${esc(s.note())}</p>` : ''}`
          : `<p>${esc(tr('このブラウザでは追加の手順を案内できません。'))}</p>`
      }
      <details class="ig-others"${shown !== mine ? ' open' : ''}><summary>${esc(tr('ほかの端末の手順'))}</summary><ul>${others
        .map((p) => `<li><button type="button" class="ig-link" data-ig-show="${p}">${esc(STEPS[p].name())}</button></li>`)
        .join('')}</ul></details>
      <p class="ig-muted">${esc(
        entering
          ? tr('この案内が自動で表示されるのは今回だけです。あとで見るときは、「その他」の「ホーム画面に追加」を開いてください。')
          : tr('この案内は、「その他」の「ホーム画面に追加」からいつでも開けます。'),
      )}</p>
      <div class="row"><button type="button" class="primary" data-ig="close">${esc(entering ? tr('閉じてワールドに入る') : tr('閉じる'))}</button></div>`;
  };

  return new Promise<void>((resolve) => {
    const close = () => {
      window.removeEventListener('keydown', onKey, true);
      wrap.remove();
      prev?.focus?.();
      resolve();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    box.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-ig], [data-ig-show]');
      if (!t) return;
      if (t.dataset.igShow) {
        shown = t.dataset.igShow as InstallPlatform;
        render();
        box.scrollTop = 0;
      } else if (t.dataset.ig === 'close') close();
      else if (t.dataset.ig === 'prompt' && promptEvent) {
        const ev = promptEvent;
        promptEvent = null; // the browser's prompt can be shown only once
        void ev
          .prompt()
          .then(() => ev.userChoice)
          .catch(() => undefined)
          .finally(render);
      }
    });
    window.addEventListener('keydown', onKey, true);
    render();
    document.body.append(wrap);
    // Start at the top (focusing the button at the bottom would scroll there)
    box.tabIndex = -1;
    box.focus({ preventScroll: true });
  });
}

/** Right after signing up, before the world opens: show the steps once, unless the page is already open as an app. Either way the server is told */
export async function installGuideOnEntry(): Promise<void> {
  if (!isStandalone(window)) await openInstallGuide(true);
  net.installGuideSeen();
}
