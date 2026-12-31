/** What the video stream shows on top of the map besides the train display: the tune now playing, and now and then a ranking */
import type { WatchCompany, WatchTown } from '../../shared/protocol';
import type { Locale } from '../../shared/i18n/locale';
import '../ui/icons.css';
import { startIcons } from '../ui/icons';
import { type Page, townLabel } from './stationNames';
import { companyLabel } from './telopNames';

export type Board = 'companies' | 'towns';
/** Rows of a ranking */
const ROWS = 5;

export const BOARD_TITLES: Record<Board, Record<Page, string>> = {
  companies: { ja: '車両数ランキング', kana: 'しゃりょうすう ランキング', en: 'Largest Fleets', 'zh-TW': '車輛數排行榜', ko: '차량 수 랭킹' },
  towns: { ja: '街の人口ランキング', kana: 'まちの じんこう ランキング', en: 'Largest Towns', 'zh-TW': '城市人口排行榜', ko: '도시 인구 랭킹' },
};

export interface Row {
  name: string;
  value: string;
  color: number | null;
}

/** The rows of a ranking on one page of the display. The figures are ones anybody can see on the map: no company's money is shown */
export function boardRows(board: Board, s: { companies: readonly WatchCompany[]; towns?: readonly WatchTown[] }, page: Page, l: Locale): Row[] {
  const n = (v: number) => v.toLocaleString('en-US');
  if (board === 'towns') return (s.towns ?? []).slice(0, ROWS).map((t) => ({ name: townLabel(t.name, page), value: n(t.pop), color: null }));
  return [...s.companies]
    .sort((a, b) => b.vehicles - a.vehicles)
    .slice(0, ROWS)
    .map((c) => ({ name: companyLabel(c.name, c.ai, l.code), value: n(c.vehicles), color: c.color }));
}

export class StreamExtras {
  private music = document.createElement('div');
  private box = document.createElement('section');
  private board: Board | null = null;
  /** The ranking shown last, so that they take turns */
  private last: Board = 'towns';
  private shown = '';

  constructor() {
    this.music.id = 'lcdMusic';
    this.box.id = 'lcdBoard';
    this.box.hidden = true;
    this.music.hidden = true;
    document.body.append(this.music, this.box);
    startIcons(this.music);
  }

  set tune(title: string) {
    this.music.hidden = false;
    this.music.textContent = `🎵 ${title}`;
  }

  /** A new shot: a look across a town comes with a ranking, a vehicle does not */
  shot(wide: boolean): void {
    this.board = wide ? (this.last === 'towns' ? 'companies' : 'towns') : null;
    if (this.board) this.last = this.board;
  }

  draw(s: { companies: readonly WatchCompany[]; towns?: readonly WatchTown[] }, at: { now: { page: Page; locale: Locale } }): void {
    const { page, locale } = at.now;
    const rows = this.board ? boardRows(this.board, s, page, locale) : [];
    const key = JSON.stringify([this.board, page, rows]);
    if (key === this.shown) return;
    this.shown = key;
    this.box.hidden = rows.length < 2; // one line is not a ranking
    if (this.box.hidden) return;
    this.box.lang = locale.tag;
    const title = document.createElement('h2');
    title.textContent = BOARD_TITLES[this.board!][page];
    this.box.replaceChildren(
      title,
      ...rows.map((r, i) => {
        const line = document.createElement('p');
        const no = document.createElement('b');
        no.textContent = String(i + 1);
        const dot = document.createElement('i');
        dot.hidden = r.color === null;
        if (r.color !== null) dot.style.background = `#${r.color.toString(16).padStart(6, '0')}`;
        const name = document.createElement('span');
        name.textContent = r.name;
        const value = document.createElement('em');
        value.textContent = r.value;
        line.append(no, dot, name, value);
        return line;
      }),
    );
  }
}
