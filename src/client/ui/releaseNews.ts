import './releaseNews.css';
import { editions } from '../../shared/releaseNews';
import { $, esc } from '../app/dom';
import { BASE, net } from '../connection/net';
import { lang, onLangChange, tr } from '../i18n';

const labels = {
  ja: ['Rivalines ニュース', '更新履歴', 'テスト版', '未読'],
  en: ['Rivalines News', 'Update history', 'Preview', 'Unread'],
  de: ['Rivalines Nachrichten', 'Versionsverlauf', 'Vorschau', 'Ungelesen'],
  fr: ['Actualités Rivalines', 'Historique', 'Aperçu', 'Non lu'],
  es: ['Noticias de Rivalines', 'Historial', 'Prueba', 'Sin leer'],
  pt: ['Notícias do Rivalines', 'Histórico', 'Prévia', 'Não lido'],
  'zh-TW': ['Rivalines 新聞', '更新紀錄', '測試版', '未讀'],
  ko: ['Rivalines 뉴스', '업데이트 내역', '테스트 버전', '읽지 않음'],
  th: ['ข่าว Rivalines', 'ประวัติการอัปเดต', 'เวอร์ชันทดสอบ', 'ยังไม่ได้อ่าน'],
};

export function promptReload(version: string) {
  $('updateText').textContent = tr('新しい版({version})が出ました。画面を再読み込みしてください。', { version });
  const button = $<HTMLButtonElement>('updateReload');
  button.textContent = tr('再読み込み');
  button.onclick = () => location.reload();
  $('updateBar').hidden = false;
}

export function initReleaseNews() {
  const state = net.releases;
  if (!state || !$('updateBar').hidden) return;
  const notes = editions(state.preview);
  // A cached client must never acknowledge an issue it cannot display.
  if (notes[0].id !== state.latest) {
    promptReload(__APP_VERSION__ + ' #' + state.latest);
    return;
  }
  const opener = $('releaseBtn');
  const dialog = document.createElement('dialog');
  dialog.id = 'release-news';
  dialog.setAttribute('aria-labelledby', 'release-heading');
  document.body.appendChild(dialog);
  const render = () => {
    const [title, history, preview, unread] = labels[lang()];
    opener.textContent = '🗞️ ' + title;
    opener.hidden = false;
    opener.classList.toggle('unread', state.seen < state.latest);
    const rows = notes.map(
      (note) =>
        `<article><small>${note.version ? 'v' + note.version : preview} · #${note.id} ${note.id > state.seen ? '<b>' + unread + '</b>' : ''}</small><div><span aria-hidden="true">${note.icon}</span><p>${esc(note.text[lang()])}</p></div></article>`,
    );
    const count = Math.max(1, notes.filter((n) => n.id > state.seen).length);
    dialog.innerHTML = `<h2 id="release-heading">🗞️ ${title}</h2><section>${rows.slice(0, count).join('')}${count < rows.length ? '<details><summary>' + history + '</summary>' + rows.slice(count).join('') + '</details>' : ''}</section>
  <footer><a href="${lang() === 'ja' ? './whatsnew.html' : './whatsnew.en.html'}" target="_blank" rel="noopener">${history} ↗</a><form method="dialog"><button autofocus>${esc(tr('閉じる'))}</button></form></footer>`;
  };
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.addEventListener('close', () => {
    if (state.seen >= state.latest) return;
    net.readRelease(state.latest);
    state.seen = state.latest;
    opener.classList.remove('unread');
    document.dispatchEvent(new CustomEvent('rivalines:unread'));
  });
  const open = () => {
    render();
    dialog.showModal();
    dialog.querySelector('section')!.scrollTop = 0;
  };
  opener.addEventListener('click', open);
  onLangChange(render);
  render();
  if (state.seen < state.latest) open();
  // The socket may survive a deployment. Keep the game running until the player reloads.
  window.setInterval(async () => {
    if (document.hidden) return;
    try {
      const response = await fetch(BASE + 'api/status', { cache: 'no-store' });
      if (!response.ok) return;
      const { env } = await response.json();
      if (env?.gameVersion && (env.gameVersion !== __APP_VERSION__ || env.latestRelease > state.latest))
        promptReload(env.gameVersion === __APP_VERSION__ ? env.gameVersion + ' #' + env.latestRelease : env.gameVersion);
    } catch {
      /* A temporary outage is handled by the connection screen. */
    }
  }, 300000);
}
