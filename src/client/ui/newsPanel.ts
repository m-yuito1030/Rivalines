import { BASE } from '../connection/net';
import { $, esc } from '../app/dom';
import { lang, tr } from '../i18n';
import type { Sheet } from '../app/sheet';

// v2's own keys: v1 (same domain) numbers its announcements separately, and its marks would hide ours
const SEEN_KEY = 'rivalines-v2-news-seen';
const FORCED_SEEN_KEY = 'rivalines-v2-news-forced-seen';
const REFRESH_MS = 10 * 60 * 1000;
/** A forced announcement older than this is not popped up (a player who has never seen it should not get an old notice, e.g. last week's maintenance) */
const FORCED_MAX_AGE_MS = 24 * 3600 * 1000;

interface Item {
  id: number;
  at: number;
  title: string;
  body: string;
  titleEn?: string;
  bodyEn?: string;
  force?: boolean;
}

/** Japanese players read the Japanese text; everyone else reads the English text when the operators wrote one */
const shown = (i: Item): { title: string; body: string } => (lang() !== 'ja' && i.titleEn && i.bodyEn ? { title: i.titleEn, body: i.bodyEn } : { title: i.title, body: i.body });

/** The news window's "Announcements". Lists what the operators have posted. If there is one not yet seen, a red dot appears on the menu button and on its news entry */
export class NewsPanel {
  private items: Item[] = [];

  constructor(private readonly sheet: Sheet) {
    $('newsTitle').textContent = tr('📢 お知らせ');
    sheet.onOpen(() => {
      this.render();
      this.markSeen();
      void this.refresh();
    });
    void this.refresh();
    window.setInterval(() => void this.refresh(), REFRESH_MS);
    // The server says a new announcement was posted: fetch it now (this is what makes a forced announcement appear in real time)
    document.addEventListener('rivalines:notice', () => void this.refresh());
  }

  get hasUnread(): boolean {
    const seen = Number(localStorage.getItem(SEEN_KEY) ?? 0);
    return this.items.some((i) => i.id > seen);
  }

  async refresh(): Promise<void> {
    try {
      const r = await fetch(`${BASE}api/announcements`, { cache: 'no-store' });
      const j = (await r.json()) as { ok?: boolean; list?: Item[] };
      if (!j.list) return;
      this.items = j.list;
      this.render();
      if (this.sheet.isOpen) this.markSeen();
      document.dispatchEvent(new CustomEvent('rivalines:unread'));
      this.showForced();
    } catch {
      /* failing to fetch does not affect the game */
    }
  }

  /** Pop up the forced announcements this browser has not closed yet. A modal that is already open is redrawn with the newest list */
  private showForced(): void {
    const seen = Number(localStorage.getItem(FORCED_SEEN_KEY) ?? 0);
    const now = Date.now();
    const unseen = this.items.filter((i) => i.force && i.id > seen && now - i.at < FORCED_MAX_AGE_MS);
    const old = document.getElementById('forced-notice');
    if (!unseen.length) return void old?.remove();
    const root = old ?? document.createElement('div');
    root.id = 'forced-notice';
    root.setAttribute('role', 'alertdialog');
    root.setAttribute('aria-modal', 'true');
    root.innerHTML = `<div class="box"><h2>${esc(tr('📢 お知らせ'))}</h2>${unseen
      .map((i) => {
        const s = shown(i);
        return `<div class="nitem"><b>${esc(s.title)}</b><small>${new Date(i.at).toLocaleString()}</small><div>${esc(s.body)}</div></div>`;
      })
      .join('')}<button type="button" id="forcedClose">${esc(tr('閉じる'))}</button></div>`;
    root.querySelector('#forcedClose')!.addEventListener('click', () => {
      localStorage.setItem(FORCED_SEEN_KEY, String(Math.max(...unseen.map((i) => i.id))));
      root.remove();
    });
    if (!old) document.body.appendChild(root);
  }

  private markSeen(): void {
    const top = Math.max(0, ...this.items.map((i) => i.id));
    localStorage.setItem(SEEN_KEY, String(top));
    document.dispatchEvent(new CustomEvent('rivalines:unread'));
  }

  private render(): void {
    $('newsList').innerHTML = this.items.length
      ? this.items
          .map((i) => {
            const s = shown(i);
            return `<div class="nitem"><b>${esc(s.title)}</b><small>${new Date(i.at).toLocaleDateString()}</small><div>${esc(s.body)}</div></div>`;
          })
          .join('')
      : `<div class="empty">${esc(tr('お知らせはありません'))}</div>`;
  }
}
