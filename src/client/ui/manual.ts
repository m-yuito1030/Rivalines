import { lang, tr } from '../i18n';
import type { Translation } from '../../shared/releaseNews';
import './manual.css';

const back: Translation = {
  ja: 'ゲームに戻る',
  en: 'Back to game',
  de: 'Zurück zum Spiel',
  fr: 'Retour au jeu',
  es: 'Volver al juego',
  pt: 'Voltar ao jogo',
  'zh-TW': '返回遊戲',
  ko: '게임으로 돌아가기',
  th: 'กลับเข้าเกม',
};

export function initManual(closeSettings: () => void) {
  const link = document.querySelector<HTMLAnchorElement>('a[data-legal=manual]')!;
  const dialog = document.createElement('dialog');
  dialog.id = 'game-manual';
  dialog.innerHTML = '<header><button type="button" autofocus></button></header><div class="reader" tabindex="0"></div>';
  // The short help on the controls comes first (it used to be at the end of the old menu)
  const help = document.getElementById('help');
  if (help) {
    help.hidden = false;
    dialog.querySelector('header')!.after(help);
  }
  const button = dialog.querySelector('button')!;
  const reader = dialog.querySelector<HTMLElement>('.reader')!;
  // Isolate chapter IDs such as #start and the public page styles from the game HUD.
  const root = reader.attachShadow({ mode: 'open' });
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = './pages.css';
  const content = document.createElement('div');
  content.className = 'page';
  root.append(css, content);
  document.body.append(dialog);
  let request: AbortController | undefined;
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('close', () => request?.abort());
  button.onclick = () => dialog.close();

  async function load(url: string) {
    request?.abort();
    const { signal } = (request = new AbortController());
    content.textContent = '…';
    try {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error();
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const main = doc.querySelector('main');
      if (!main) throw new Error();
      if (signal.aborted) return;
      main.querySelectorAll('a.play').forEach((a) => a.remove());
      main.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
        const href = a.getAttribute('href')!;
        if (href.startsWith('#')) {
          a.onclick = (e) => {
            e.preventDefault();
            root.getElementById(href.slice(1))?.scrollIntoView();
          };
        } else if (href === './manual.html' || href === './manual.en.html') {
          a.onclick = (e) => {
            e.preventDefault();
            void load(href);
          };
        } else {
          a.target = '_blank';
          a.rel = 'noopener';
        }
      });
      content.lang = doc.documentElement.lang;
      content.replaceChildren(main);
      reader.scrollTop = 0;
    } catch {
      if (signal.aborted) return;
      const retry = document.createElement('button');
      retry.textContent = tr('再読み込み');
      retry.onclick = () => void load(url);
      content.replaceChildren(tr('ページを読み込めませんでした。') + ' ', retry);
    }
  }
  function open() {
    closeSettings();
    dialog.setAttribute('aria-label', tr('マニュアル'));
    button.textContent = '← ' + back[lang()];
    dialog.showModal();
    void load(link.href);
  }
  link.addEventListener('click', (e) => {
    e.preventDefault();
    open();
  });
  return open;
}
