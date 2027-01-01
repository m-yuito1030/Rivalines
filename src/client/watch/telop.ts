/**
 * The telop of the video stream, made like the display above the doors of a train in Japan: the next station in large letters with its number,
 * the line with its stations below, and the texts changing from language to language. Everything is drawn here with CSS; it copies no railway's design.
 */
import type { WatchCompany, WatchShot, WatchTown } from '../../shared/protocol';
import { LANG_CODES } from '../../shared/i18n/meta';
import type { LangCode, Locale } from '../../shared/i18n/locale';
import type { Route, Stop, Vehicle } from '../../shared/sim/network/types';
import { SHOT_MS } from '../../shared/watch';
import { loadLocale } from '../i18n';
import { type Phase, lineMap } from './lineMap';
import { type Page, stationLabel, townLabel } from './stationNames';
import { companyLabel, routeLabel } from './telopNames';

export const PAGES: readonly Page[] = ['ja', 'kana', 'en', 'zh-TW', 'ko'];
/** One round of the pages fills exactly one shot of the camera */
export const PAGE_MS = SHOT_MS / PAGES.length;

/** What stands in front of the station's name */
export const PHASES: Record<Phase | 'back', Record<Page, string>> = {
  next: { ja: '次は', kana: 'つぎは', en: 'Next', 'zh-TW': '下一站', ko: '다음은' },
  arriving: { ja: 'まもなく', kana: 'まもなく', en: 'Arriving at', 'zh-TW': '即將抵達', ko: '곧 도착' },
  stopped: { ja: 'ただいま', kana: 'ただいま', en: 'Now at', 'zh-TW': '現在停靠', ko: '정차 중' },
  back: { ja: '回送', kana: 'かいそう', en: 'Not in Service', 'zh-TW': '回送', ko: '회송' },
};

/** How many people are playing now, at the top right: the words before and after the number */
export const ONLINE: Record<Page, [string, string]> = {
  ja: ['オンライン', '人'],
  kana: ['オンライン', 'にん'],
  en: ['Online', ''],
  'zh-TW': ['線上', '人'],
  ko: ['접속 중', '명'],
};

/** In front of the population of the town shown */
export const POPULATION: Record<Page, string> = { ja: '人口', kana: 'じんこう', en: 'Population', 'zh-TW': '人口', ko: '인구' };

export interface TelopState {
  shot: WatchShot;
  towns?: readonly WatchTown[];
  companies: readonly WatchCompany[];
  players: number;
  vehicle?: Vehicle;
  route?: Route;
  stopOf: (id: number) => Stop | undefined;
}

export interface TelopView {
  company: string;
  route: string;
  phase: string;
  name: string;
  no: string;
  /** The population of the town shown ('' = a vehicle is shown) */
  pop: string;
  /** How many people are playing now */
  players: number;
  status: string;
  /** The stations of the line map, and whether the vehicle is between the first two (instead of at the first) */
  stops: { id: number; name: string; no: string }[];
  between: boolean;
  progress: number;
}

const langOf = (p: Page): LangCode => (p === 'kana' ? 'ja' : p);
/** A town's population as shown (it can be fractional while the town rises a tier) */
const townPop = (pop: number | undefined): string | undefined => (pop === undefined ? undefined : Math.round(pop).toLocaleString('en-US'));

/** Everything the display says on one page */
export function telopView(s: TelopState, page: Page, l: Locale): TelopView {
  const company = s.companies.find((c) => c.id === s.shot.company);
  const v = s.vehicle;
  const back = !!v?.back;
  const map = v && s.route && !back ? lineMap(v, s.route.orders, s.stopOf) : null;
  const at = map ? stationLabel(map.target.name, page) : null;
  return {
    company: company ? companyLabel(company.name, company.ai, l.code) : '',
    route: s.shot.route ? routeLabel(s.shot.route, l) : '',
    phase: back ? '' : map ? PHASES[map.phase][page] : '',
    name: back ? PHASES.back[page] : (at?.name ?? (s.shot.town ? townLabel(s.shot.town, page) : '')),
    no: at?.no ?? '',
    pop: s.shot.vehicle === null ? (townPop(s.towns?.find((t) => t.name === s.shot.town)?.pop) ?? '') : '',
    players: s.players,
    status: s.players > 0 ? '' : l.tr('いまはコンピューターの会社が動いています'),
    stops: map ? map.stops.map((x) => ({ id: x.id, ...stationLabel(x.name, page) })) : [],
    between: !!map && map.phase !== 'stopped',
    progress: map?.progress ?? 0,
  };
}

const css = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/** A name too long for its place is squeezed sideways to fit, as train displays do */
function squeeze(e: HTMLElement, room: number): void {
  e.style.transform = '';
  if (e.offsetWidth > room) e.style.transform = `scaleX(${room / e.offsetWidth})`;
}

export class Telop {
  private state: TelopState | null = null;
  private page = 0;
  private invite = 0;
  private timer = 0;
  private shown = '';
  private root = document.createElement('section');
  private online = document.createElement('div');
  private el: Record<'company' | 'route' | 'phase' | 'name' | 'no' | 'clock' | 'line' | 'invite' | 'status', HTMLElement>;

  private constructor(
    private locales: ReadonlyMap<LangCode, Locale>,
    private url: string,
  ) {
    this.root.id = 'lcd';
    // A fixed frame: no text from the world goes in here
    this.root.innerHTML =
      '<div class="lcd-head"><div class="lcd-train"><b data-k="company"></b><span data-k="route"></span></div>' +
      '<div class="lcd-next"><small data-k="phase"></small><i data-k="no"></i><strong data-k="name"></strong></div><time data-k="clock"></time></div>' +
      '<div class="lcd-line" data-k="line"></div><div class="lcd-foot"><span data-k="invite"></span><span data-k="status"></span></div>';
    const get = (k: string) => this.root.querySelector<HTMLElement>(`[data-k="${k}"]`)!;
    this.el = {
      company: get('company'),
      route: get('route'),
      phase: get('phase'),
      name: get('name'),
      no: get('no'),
      clock: get('clock'),
      line: get('line'),
      invite: get('invite'),
      status: get('status'),
    };
    this.online.id = 'lcdOnline';
    this.online.innerHTML = '<span></span><b></b><span></span>';
    document.body.append(this.root, this.online);
    this.restart();
  }

  static async create(url: string): Promise<Telop> {
    const locales = new Map<LangCode, Locale>();
    await Promise.all(LANG_CODES.map(async (c) => locales.set(c, await loadLocale(c))));
    return new Telop(locales, url);
  }

  /** How much of the bottom of the screen it covers (px) */
  get height(): number {
    return this.root.offsetHeight;
  }

  set clock(text: string) {
    this.el.clock.textContent = text;
  }

  /** The language shown now */
  get now(): { page: Page; locale: Locale } {
    const page = PAGES[this.page];
    return { page, locale: this.locales.get(langOf(page))! };
  }

  /** Take the newest state. A new shot (`cut`) starts again from Japanese */
  show(s: TelopState, cut: boolean): void {
    this.state = s;
    if (cut) this.restart();
    this.draw();
  }

  private restart(): void {
    this.page = 0;
    clearInterval(this.timer);
    this.timer = window.setInterval(() => {
      this.page = (this.page + 1) % PAGES.length;
      this.invite = (this.invite + 1) % LANG_CODES.length;
      this.draw();
    }, PAGE_MS);
  }

  private draw(): void {
    if (!this.state) return;
    const page = PAGES[this.page];
    const l = this.locales.get(langOf(page))!;
    const { progress, ...v } = telopView(this.state, page, l);
    // The arrow moves along with the vehicle (it stays clear of the two dots)
    this.el.line.style.setProperty('--go', `${Math.round((0.16 + 0.68 * progress) * 1000) / 10}%`);
    const color = css(this.state.route?.color ?? this.state.companies.find((c) => c.id === this.state!.shot.company)?.color ?? 0x1467c8);
    const invite = this.locales.get(LANG_CODES[this.invite])!;
    // Redraw only what changed, so that the blinking arrow does not start over every second
    const key = JSON.stringify([page, v, color, this.invite]);
    if (key === this.shown) return;
    this.shown = key;
    const { el, root } = this;
    root.style.setProperty('--line-color', color);
    root.dataset.page = page;
    root.lang = l.tag; // picks the right shapes for Chinese characters
    for (const k of ['company', 'route', 'phase', 'no', 'status'] as const) el[k].textContent = v[k];
    this.online.hidden = v.players === 0; // "0 online" all night would only look lonely
    this.online.lang = l.tag;
    const [before, after] = ONLINE[page];
    [before, String(v.players), after].forEach((text, i) => (this.online.children[i].textContent = text));
    el.name.textContent = v.name;
    squeeze(el.name, el.name.parentElement!.clientWidth - el.name.offsetLeft);
    el.invite.lang = invite.tag;
    el.invite.textContent = invite.tr('Rivalines はブラウザで無料で遊べます → {url}', { url: this.url });
    el.line.classList.toggle('between', v.between);
    el.line.replaceChildren(
      ...v.stops.map((s) => {
        const d = document.createElement('div');
        const name = document.createElement('span');
        name.textContent = s.name;
        const dot = document.createElement('i');
        dot.textContent = s.no;
        d.append(name, dot);
        return d;
      }),
    );
    el.line.classList.toggle('town', !!v.pop);
    if (v.pop) {
      const label = document.createElement('small');
      label.textContent = POPULATION[page];
      const n = document.createElement('b');
      n.textContent = v.pop;
      return el.line.replaceChildren(label, n);
    }
    for (const d of el.line.children) squeeze(d.firstElementChild as HTMLElement, d.clientWidth - 10);
  }
}
