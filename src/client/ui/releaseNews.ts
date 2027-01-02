import './releaseNews.css';
import { editions } from '../../shared/releaseNews';
import { $, esc } from '../app/dom';
import { BASE, net } from '../connection/net';
import { startPlayingChecks } from '../app/versionGuardPage';
import { lang, onLangChange, tr } from '../i18n';

const labels = {
  ja: ['Rivalines ニュース', '更新履歴', '未読'],
  en: ['Rivalines News', 'Update history', 'Unread'],
  de: ['Rivalines Nachrichten', 'Versionsverlauf', 'Ungelesen'],
  fr: ['Actualités Rivalines', 'Historique', 'Non lu'],
  es: ['Noticias de Rivalines', 'Historial', 'Sin leer'],
  pt: ['Notícias do Rivalines', 'Histórico', 'Não lido'],
  'zh-TW': ['Rivalines 新聞', '更新紀錄', '未讀'],
  ko: ['Rivalines 뉴스', '업데이트 내역', '읽지 않음'],
  th: ['ข่าว Rivalines', 'ประวัติการอัปเดต', 'ยังไม่ได้อ่าน'],
};

/** stuck: reloading by itself did not bring the new version (the version guard gave up), so also say what else to try */
export function promptReload(version: string, stuck = false) {
  const text = $('updateText');
  text.textContent = tr('新しい版({version})が出ました。画面を再読み込みしてください。', { version });
  if (stuck) {
    const more = document.createElement('small');
    more.textContent = tr('再読み込みしても更新されないときは、アプリまたはブラウザを一度閉じてから、開き直してください。');
    text.append(more);
  }
  const button = $<HTMLButtonElement>('updateReload');
  button.textContent = tr('再読み込み');
  button.onclick = () => location.reload();
  $('updateBar').hidden = false;
}

export function initReleaseNews() {
  const state = net.releases;
  if (!state || !$('updateBar').hidden) return;
  const notes = editions();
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
    const [title, history, unread] = labels[lang()];
    opener.textContent = '📣 ' + title;
    opener.hidden = false;
    opener.classList.toggle('unread', state.seen < state.latest);
    const rows = notes.map(
      (note) =>
        `<article><small>v${note.version} · #${note.id} ${note.id > state.seen ? '<b>' + unread + '</b>' : ''}</small><div><span aria-hidden="true">${note.icon}</span><p>${esc(note.text[lang()])}</p></div></article>`,
    );
    const count = Math.max(1, notes.filter((n) => n.id > state.seen).length);
    dialog.innerHTML = `<h2 id="release-heading">📣 ${title}</h2><section>${rows.slice(0, count).join('')}${count < rows.length ? '<details><summary>' + history + '</summary>' + rows.slice(count).join('') + '</details>' : ''}</section>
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
  // The socket may survive a deployment. The version guard compares the build every 5 minutes (and reloads by itself when it differs);
  // after a check that did not reload, a release issue this page does not know (news added without a new version) still shows the bar
  startPlayingChecks(async () => {
    try {
      const response = await fetch(BASE + 'api/status', { cache: 'no-store' });
      if (!response.ok) return;
      const { env } = await response.json();
      if (env?.latestRelease > state.latest) promptReload(__APP_VERSION__ + ' #' + env.latestRelease);
    } catch {
      /* A temporary outage is handled by the connection screen. */
    }
  });
}
