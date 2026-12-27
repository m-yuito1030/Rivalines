import { tr } from '../i18n';
import { net } from '../connection/net';
import { confirmDialog } from './confirm';
import type { ServicePlan } from '../../shared/protocol';
import type { Route, Transit } from '../../shared/sim/network/transit';
import {
  type Band,
  type Trip,
  MAX_BANDS,
  MAX_HOLD,
  MAX_INTERVAL,
  MAX_SERVICE_VEHICLES,
  MAX_TRIPS,
  orderKey,
  runsTight,
  settingOf,
  vehiclesNeeded,
} from '../../shared/sim/network/service';
import { type Crowd, type LineRoute, type Problem, type TripLine, crowded, problems, settle, tripLine, tripsFromBands, tripsFromSetting } from '../../shared/sim/network/tripPlan';
import { stationTrackCount } from '../../shared/world/stations';
import { clock, esc, field, fleetFor, minutes } from './timetableText';
import './detailTimetable.css';

const NS = 'http://www.w3.org/2000/svg';
function add(tag: string, attrs: Record<string, string | number>, parent: Element, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  if (text !== undefined) e.textContent = text;
  parent.append(e);
  return e;
}
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
const DAY = 1440;
/** Where a day is split into parts to begin with: the morning and the evening rush */
const SPLITS = [420, 570, 1020, 1200];
type Tab = 'dia' | 'list' | 'bands';
interface Draft {
  trips: Trip[];
  bands: Band[];
  undo: string[];
  /** The orders the extra stays belong to */
  key: string;
  /** What the route ran when the draft was begun */
  from: string;
}

/** Bring departures into one service day, in order, each at its own minute */
export function tidy(trips: Trip[]): Trip[] {
  const l = trips.map((t) => (t.dep < 0 ? { ...t, dep: t.dep + DAY } : t)).sort((a, b) => a.dep - b.dep);
  const by = l.length ? Math.floor(l[0].dep / DAY) * DAY : 0;
  const base = l.map((t) => (by ? { ...t, dep: t.dep - by } : t));
  const used = new Set<number>();
  const out: Trip[] = [];
  for (const t of base) {
    const dep = t.dep - base[0].dep >= DAY ? t.dep - DAY : t.dep;
    if (used.has(dep % DAY)) continue;
    used.add(dep % DAY);
    out.push(dep === t.dep ? t : { ...t, dep });
  }
  return out.sort((a, b) => a.dep - b.dep);
}

/** The parts of the day for departures that came from one interval: split at the rush hours, so that each can be given its own */
export function bandsFor(first: number, end: number, interval: number): Band[] {
  const cuts = [first, ...SPLITS.flatMap((x) => [x, x + DAY]).filter((x) => x > first && x < end), end].sort((a, b) => a - b);
  return cuts.slice(1).map((to, i): Band => [cuts[i], to, interval]);
}

/** The detailed timetable: every departure of the day, its time at each stop, and the interval of each part of the day */
export class DetailTimetable {
  private routeId = 0;
  private plan: ServicePlan | null = null;
  private failed = '';
  private asked = 0;
  private seen = '';
  private busy = false;
  private tab: Tab = 'dia';
  /** Unsaved changes by route, kept while the page is open */
  private readonly drafts = new Map<number, Draft>();
  private sel: number | null = null;
  private x0 = 420;
  private view = { left: 90, w: 600, span: 120 };
  private drag: { x: number; dep: number; from: string; moved: boolean } | null = null;
  private found: Problem[] = [];
  /** Parts of the day with too many trains for the platforms */
  private crowds: Crowd[] = [];
  /** What the vehicles to buy cost, as shown */
  private cost = 0;

  constructor(
    private readonly el: HTMLElement,
    private readonly transit: Transit,
    private readonly mine: () => Route[],
    private readonly onMessage: (m: string) => void,
  ) {
    el.classList.add('detail');
    el.innerHTML = `
      <div class="st-card st-sum"><div data-t="sum" aria-live="polite"></div><button class="primary" data-t="go"></button></div>
      <div class="dt-head"><div class="seg" role="tablist">
        <button role="tab" data-tab="dia">${tr('運行図表')}</button><button role="tab" data-tab="list">${tr('発車時刻の一覧')}</button><button role="tab" data-tab="bands">${tr('時間帯ごとの運行間隔')}</button>
      </div><button data-t="undo">${tr('元に戻す')}</button></div>
      <div class="dt-main"><div class="st-card">
        <section data-pane="dia">
          <div class="dt-bar"><button data-t="prev" aria-label="${tr('前の時間帯')}">◀</button><b data-t="range"></b><button data-t="next" aria-label="${tr('次の時間帯')}">▶</button></div>
          <div class="dt-plot"><svg data-t="svg" role="img" aria-label="${tr('運行図表')}"></svg></div>
          <div class="muted">${tr('線を左右にドラッグすると、発車時刻を変更できます。')}</div>
          <div class="muted dt-key" data-t="key" hidden></div>
        </section>
        <section data-pane="list"><div class="dt-list" data-t="list"></div></section>
        <section data-pane="bands"><div data-t="bands"></div></section>
        <ul class="dt-warns" data-t="warns"></ul>
      </div><aside class="st-card" data-t="edit"></aside></div>`;
    el.addEventListener('click', (e) => this.click(e));
    el.addEventListener('change', (e) => this.change(e));
    this.q('bands').addEventListener('input', () => this.drawWaiting());
    el.addEventListener('focusout', (e) => {
      // A button that is being pressed takes the typed time over itself (see click)
      if (!(e.relatedTarget as HTMLElement | null)?.closest?.('button')) this.commit();
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.commit();
    });
    const svg = this.svg;
    svg.addEventListener('pointerdown', (e) => {
      const i = (e.target as SVGElement).dataset?.trip;
      const d = this.draft;
      if (i === undefined || !d) return;
      this.sel = Number(i);
      this.drag = { x: e.clientX, dep: d.trips[this.sel].dep, from: this.state(d), moved: false };
      this.draw();
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener('pointermove', (e) => {
      const d = this.draft;
      if (!this.drag || !d || this.sel === null) return;
      const by = Math.round(((e.clientX - this.drag.x) / this.view.w) * this.view.span);
      if (!by && !this.drag.moved) return;
      this.drag.moved = true;
      // Shown at its new place; put in order when it is let go
      d.trips[this.sel] = { ...d.trips[this.sel], dep: this.drag.dep + by };
      this.drawDiagram();
      this.drawEditor();
    });
    const drop = () => {
      const g = this.drag;
      const d = this.draft;
      this.drag = null;
      if (!g?.moved || !d || this.sel === null) return;
      const to = d.trips[this.sel].dep;
      Object.assign(d, JSON.parse(g.from));
      this.move(to);
    };
    svg.addEventListener('pointerup', drop);
    svg.addEventListener('pointercancel', drop);
  }

  get dragging(): boolean {
    return !!this.drag;
  }

  private q<T extends HTMLElement>(k: string): T {
    return this.el.querySelector<T>(`[data-t=${k}]`)!;
  }
  private get svg(): SVGSVGElement {
    return this.el.querySelector<SVGSVGElement>('[data-t=svg]')!;
  }
  private get route(): Route | undefined {
    return this.transit.routes.get(this.routeId);
  }
  private get draft(): Draft | undefined {
    return this.drafts.get(this.routeId);
  }
  private readonly state = (d: Draft): string => JSON.stringify({ trips: d.trips, bands: d.bands });

  show(routeId: number): void {
    this.routeId = routeId;
    this.plan = null;
    this.failed = '';
    this.sel = null;
    this.drag = null;
    this.load();
    const first = this.draft?.trips[0]?.dep ?? 420;
    if (first > this.x0 || !this.draft?.trips.some((t) => (t.dep % DAY) - this.x0 >= 0 && (t.dep % DAY) - this.x0 < 60)) this.x0 = (Math.floor(first / 30) * 30) % DAY;
    this.draw();
    void this.ask();
  }

  /** Begin with what the route runs now, or a departure every 30 minutes. Changes that are not applied yet are kept */
  private load(): void {
    const r = this.route;
    if (!r) return;
    const key = orderKey(r.orders);
    const old = this.drafts.get(r.id);
    if (old?.undo.length && old.key === key) return;
    this.drafts.set(r.id, { ...this.fresh(r), undo: [], key, from: this.running(r) });
  }
  private fresh(r: Route): { trips: Trip[]; bands: Band[] } {
    const s = r.svc ?? { interval: 30, first: 300, last: 1440 };
    const end = s.last === null ? s.first + DAY : Math.max(s.last, s.first + 1);
    return { trips: tripsFromSetting(s), bands: r.svc?.bands ?? bandsFor(s.first, end, s.interval) };
  }
  private running(r: Route): string {
    return JSON.stringify([r.svc?.interval, r.svc?.first, r.svc?.last, r.svc?.trips]);
  }
  /** Whether the draft differs from what the route runs */
  private changed(r: Route, d: Draft): boolean {
    return JSON.stringify(d.trips) !== JSON.stringify(this.fresh(r).trips);
  }
  /** Whether changes that are not applied yet wait here for the player (not when the route was given another timetable since) */
  unfinished(routeId: number): boolean {
    const r = this.transit.routes.get(routeId);
    const d = this.drafts.get(routeId);
    return !!r && !!d && d.key === orderKey(r.orders) && d.from === this.running(r) && this.changed(r, d);
  }

  /** Called once a second while the window is open */
  refresh(): void {
    const r = this.route;
    if (!r || this.drag || this.typed) return;
    const now = JSON.stringify([orderKey(r.orders), r.modelId, r.cars, r.svc?.need, r.svc?.interval, r.svc?.first, r.svc?.last, r.svc?.trips]);
    if (now === this.seen) return;
    const again = this.seen !== '';
    this.seen = now;
    this.load();
    if (again) void this.ask();
    this.draw();
  }

  private async ask(): Promise<void> {
    if (!this.route) return;
    const n = ++this.asked;
    const r = await net.cmd({ t: 'servicePlan', routeId: this.routeId });
    if (n !== this.asked) return;
    this.plan = r.ok ? (r.data as ServicePlan) : null;
    this.failed = r.ok ? '' : (r.msg ?? '');
    if (!this.drag) this.draw();
  }

  // ---- What is worked out from the draft ----

  private isWay(r: Route, i: number): boolean {
    return !!r.orders[i].pass || !!this.transit.stops.get(r.orders[i].stopId)?.waypoint;
  }
  private lineRoute(r: Route): LineRoute | null {
    const p = this.plan;
    const d = this.draft;
    if (!p || !d?.trips.length || p.at.length !== r.orders.length) return null;
    // What runs now is shown with the times it runs by, not with the latest measurement
    if (r.svc?.trips && r.svc.at.length === r.orders.length && !this.changed(r, d)) return { id: r.id, orders: r.orders, isWay: (i) => this.isWay(r, i), plan: r.svc };
    const plan = runsTight(settingOf(d.trips), p.lap, p.tight.lap, p.have) ? p.tight : p;
    return { id: r.id, orders: r.orders, isWay: (i) => this.isWay(r, i), plan };
  }
  private readonly tracks = (id: number): number => {
    const s = this.transit.stops.get(id);
    return (s && stationTrackCount(s)) || 1;
  };
  /** The company's other rail routes over the same stops: their laps of the day before, the same day and the day after */
  private others(r: Route): TripLine[] {
    if (r.mode !== 'rail') return [];
    const ids = new Set(r.orders.map((o) => o.stopId));
    return this.mine()
      .filter(
        (x) => x.id !== r.id && x.svc && x.mode === 'rail' && x.svc.at.length === x.orders.length && new Set(x.orders.map((o) => o.stopId).filter((s) => ids.has(s))).size >= 2,
      )
      .flatMap((x) => {
        const l: LineRoute = { id: x.id, orders: x.orders, isWay: (i) => this.isWay(x, i), plan: x.svc! };
        return [-DAY, 0, DAY].flatMap((shift) => tripsFromSetting(x.svc!).map((t, i) => tripLine(l, t, i, shift)));
      });
  }

  // ---- Changing the draft ----

  private edit(f: (d: Draft) => void): void {
    const d = this.draft;
    if (!d) return;
    const was = this.state(d);
    f(d);
    if (this.state(d) === was) return this.draw();
    d.undo.push(was);
    if (d.undo.length > 50) d.undo.shift();
    this.draw();
  }

  /** Give the chosen departure another time. A minute that is taken already moves on to the next free one */
  private move(to: number): void {
    this.edit((d) => {
      const t = d.trips[this.sel!];
      const rest = d.trips.filter((x) => x !== t);
      const step = to < t.dep ? -1 : 1;
      while (rest.some((x) => (x.dep - to) % DAY === 0)) to += step;
      this.replace(d, rest, { ...t, dep: to });
    });
  }
  private replace(d: Draft, rest: Trip[], t: Trip): void {
    const min = ((t.dep % DAY) + DAY) % DAY;
    d.trips = tidy([...rest, t]);
    this.sel = d.trips.findIndex((x) => x.dep % DAY === min);
  }

  /** The time a stop is left was changed: the first stop moves the whole trip, another one makes it stay longer there */
  private leaveAt(k: number, value: string): void {
    const r = this.route;
    const d = this.draft;
    const l = r && this.lineRoute(r);
    const v = minutes(value);
    if (!l || !d || this.sel === null || v === null) return this.draw();
    const t = d.trips[this.sel];
    const p = tripLine(l, t, this.sel).points[k];
    const now = Math.round(p.dep);
    // The nearest time of day to the one it has now
    let to = Math.floor(now / DAY) * DAY + v;
    if (to - now > DAY / 2) to -= DAY;
    else if (now - to > DAY / 2) to += DAY;
    if (k === 0) return this.move(to);
    const hold = Math.max(0, Math.min(MAX_HOLD, (t.hold?.[p.order] ?? 0) + to - now));
    if (hold - (t.hold?.[p.order] ?? 0) > to - now) this.onMessage(tr('これより早くは発車できません。前の停留所からの走行時間と停車時間が必要です'));
    this.edit((x) => {
      const all = { ...t.hold };
      if (hold) all[p.order] = hold;
      else delete all[p.order];
      x.trips[this.sel!] = { dep: t.dep, ...(Object.keys(all).length ? { hold: all } : {}) };
    });
  }

  private readBands(): Band[] | null {
    const out: Band[] = [];
    for (const row of this.el.querySelectorAll<HTMLElement>('[data-band]')) {
      const get = (k: string) => row.querySelector<HTMLInputElement>(`[data-b=${k}]`)!.value;
      const every = Number(get('every'));
      let from = minutes(get('from'));
      let to = minutes(get('to'));
      if (from === null || to === null || !Number.isInteger(every) || every < 0 || every > MAX_INTERVAL) return null;
      const before = out[out.length - 1];
      if (before) while (from < before[1]) from += DAY;
      while (to <= from) to += DAY;
      out.push([from, to, every]);
    }
    if (!out.length || out[out.length - 1][1] - out[0][0] > DAY) return null;
    return out;
  }

  /** Whether the intervals on the screen are not the ones the departures were made from */
  private get waiting(): boolean {
    return !!this.draft && this.q('bands').childElementCount > 0 && JSON.stringify(this.readBands()) !== JSON.stringify(this.draft.bands);
  }
  /** Whether departures were changed one by one since they were made from the intervals */
  private byHand(r: Route, d: Draft): boolean {
    const same = (t: Trip[]) => JSON.stringify(t) === JSON.stringify(d.trips);
    if (!r.svc?.trips && !this.changed(r, d)) return false;
    const plain = tripsFromBands(d.bands);
    const l = this.lineRoute(r);
    return !same(plain) && !(l && plain.length && same(settle(l, plain, this.plan?.line, this.others(r), this.tracks)));
  }

  private async rebuild(): Promise<void> {
    const r = this.route;
    const d = this.draft;
    if (!r || !d) return;
    const bands = this.readBands();
    if (!bands) return this.onMessage(tr('時間帯は、早い順に重ならないように、合計24時間以内で入力してください。運行間隔は0〜{max}分です', { max: MAX_INTERVAL }));
    const plain = tripsFromBands(bands);
    if (!plain.length) return this.onMessage(tr('1つ以上の時間帯に、運行間隔を入力してください'));
    if (plain.length > MAX_TRIPS) return this.onMessage(tr('1日に設定できるのは{max}本までです。運行間隔を長くしてください', { max: MAX_TRIPS }));
    if (
      this.byHand(r, d) &&
      !(await confirmDialog(tr('時間帯ごとの運行間隔から、発車時刻を作り直します。1本ごとに変更した内容は消えます。よろしいですか？'), tr('発車時刻を作り直す')))
    )
      return;
    this.edit((x) => {
      x.bands = bands;
      x.trips = plain;
      const l = this.lineRoute(r);
      if (l) x.trips = settle(l, plain, this.plan?.line, this.others(r), this.tracks);
      this.sel = null;
    });
    this.x0 = Math.floor((d.trips[0].dep % DAY) / 30) * 30;
    this.tab = 'dia';
    this.draw();
  }

  private click(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    const d = this.draft;
    if (!b || !d) return;
    const act = b.dataset.t;
    // The typed time first: it can change the order of the departures
    const picked = d.trips[Number(b.dataset.pick)];
    if (this.commit()) {
      if (b.dataset.fix !== undefined || b.dataset.see !== undefined) return;
      if (picked)
        b.dataset.pick = String(
          Math.max(
            0,
            d.trips.findIndex((t) => t.dep === picked.dep),
          ),
        );
    }
    if (b.dataset.tab) {
      this.tab = b.dataset.tab as Tab;
      this.draw();
    } else if (b.dataset.pick !== undefined) {
      this.sel = Number(b.dataset.pick);
      this.x0 = Math.floor((((d.trips[this.sel].dep % DAY) - 15 + DAY) % DAY) / 30) * 30;
      this.draw();
      if (matchMedia('(max-width: 820px)').matches) this.q('edit').scrollIntoView({ block: 'nearest' });
    } else if (b.dataset.fix !== undefined) {
      const p = this.found[Number(b.dataset.fix)];
      if (!p?.fix) return;
      const { order, minutes: more } = p.fix;
      this.edit((x) => {
        const t = x.trips[p.a.trip];
        x.trips[p.a.trip] = { dep: t.dep, hold: { ...t.hold, [order]: Math.min(MAX_HOLD, (t.hold?.[order] ?? 0) + more) } };
        this.sel = p.a.trip;
      });
    } else if (b.dataset.see !== undefined) {
      const p = this.found[Number(b.dataset.see)];
      this.sel = p.a.route === this.routeId ? p.a.trip : p.b.trip;
      this.x0 = Math.floor((((p.time % DAY) - this.view.span / 2 + DAY) % DAY) / 10) * 10;
      this.tab = 'dia';
      this.draw();
    } else if (b.dataset.bdel !== undefined) {
      b.closest('[data-band]')?.remove();
      this.drawWaiting();
    } else if (act === 'prev' || act === 'next') {
      this.x0 = (this.x0 + (act === 'next' ? 1 : -1) * (this.view.span / 2) + DAY) % DAY;
      this.drawDiagram();
    } else if (act === 'undo') {
      const was = d.undo.pop();
      if (was) Object.assign(d, JSON.parse(was));
      this.sel = null;
      this.draw();
    } else if (act === 'drop') {
      const r = this.route;
      this.sel = null;
      if (r) this.edit((x) => Object.assign(x, this.fresh(r)));
    } else if (b.dataset.crowd !== undefined) {
      const c = this.crowds[Number(b.dataset.crowd)];
      this.x0 = Math.floor((((c.from % DAY) - 10 + DAY) % DAY) / 10) * 10;
      this.tab = 'dia';
      this.draw();
    } else if (act === 'go') void this.apply();
    else if (act === 'badd') {
      this.addBand();
      this.drawWaiting();
    } else if (act === 'make') void this.rebuild();
    else if (this.sel !== null && act === 'early') this.move(d.trips[this.sel].dep - 1);
    else if (this.sel !== null && act === 'late') this.move(d.trips[this.sel].dep + 1);
    else if (this.sel !== null && act === 'more') {
      if (d.trips.length >= MAX_TRIPS) return this.onMessage(tr('1日に設定できるのは{max}本までです。運行間隔を長くしてください', { max: MAX_TRIPS }));
      this.edit((x) => {
        const t = x.trips[this.sel!];
        let dep = t.dep + 10;
        while (x.trips.some((o) => (o.dep - dep) % DAY === 0)) dep++;
        this.replace(x, x.trips, { ...t, dep });
      });
    } else if (this.sel !== null && act === 'del') {
      if (d.trips.length < 2) return this.onMessage(tr('すべての発車時刻を削除することはできません。1本以上残してください'));
      this.edit((x) => {
        x.trips = x.trips.filter((_, i) => i !== this.sel);
        this.sel = null;
      });
    }
  }

  private change(e: Event): void {
    const i = e.target as HTMLInputElement;
    if (i.dataset.k === undefined) return;
    this.typed = i;
    // With a keyboard, every digit is a change: wait until the field is left. A picker on a phone gives the whole time at once
    if (matchMedia('(pointer: coarse)').matches) this.commit();
  }

  /** The time field whose new value is not in the draft yet */
  private typed: HTMLInputElement | null = null;
  private commit(): boolean {
    const i = this.typed;
    this.typed = null;
    if (!i?.isConnected) return false;
    this.leaveAt(Number(i.dataset.k), i.value);
    return true;
  }

  private async apply(): Promise<void> {
    const r = this.route;
    const d = this.draft;
    if (!r || !d || this.busy) return;
    const go = tr('このダイヤで運行する');
    if (!r.svc && r.orders.some((o) => o.kind === 'timed') && !(await confirmDialog(tr('この路線の今の時刻表は、新しいダイヤに置き換わります。よろしいですか？'), go))) return;
    if (this.waiting && !(await confirmDialog(`${tr('時間帯ごとの運行間隔に、まだ反映していない変更があります。')}\n${tr('このまま運行しますか？')}`, go))) return;
    if (this.found.length || this.crowds.length) {
      const why = tr('電車が遅れたり、途中で止まったりするおそれのある箇所が残っています。');
      if (!(await confirmDialog(`${why}\n${tr('このまま運行しますか？')}`, go))) return;
    }
    this.busy = true;
    this.draw();
    const res = await net.cmd({ t: 'routeTrips', routeId: r.id, trips: d.trips, bands: d.bands, cost: this.cost });
    this.busy = false;
    if (res.ok) d.undo = [];
    if (res.msg) this.onMessage(res.msg);
    await this.ask();
  }

  // ---- Drawing ----

  private draw(): void {
    const r = this.route;
    const d = this.draft;
    if (!r || !d || this.el.hidden) return;
    if (this.sel !== null && !d.trips[this.sel]) this.sel = null;
    this.el.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === this.tab)));
    this.el.querySelectorAll<HTMLElement>('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== this.tab));
    this.q<HTMLButtonElement>('undo').disabled = !d.undo.length;
    const l = this.lineRoute(r);
    this.found = l && r.mode === 'rail' ? problems(l, d.trips, this.plan?.line, this.others(r), this.tracks) : [];
    this.drawSummary(r, d, l);
    this.drawDiagram();
    this.drawWarnings();
    this.drawList(l, d);
    this.drawBands(d);
    this.drawEditor();
    this.drawWaiting();
  }

  private drawWaiting(): void {
    const note = this.el.querySelector<HTMLElement>('[data-t=wait]');
    if (note) note.hidden = !this.waiting;
  }

  private drawSummary(r: Route, d: Draft, l: LineRoute | null): void {
    const sum = this.q('sum');
    const go = this.q<HTMLButtonElement>('go');
    go.textContent = tr('このダイヤで運行する');
    this.crowds = [];
    this.cost = 0;
    const p = this.plan;
    if (this.failed || !p || !l) {
      sum.innerHTML = this.failed ? `<span class="neg">${esc(this.failed)}</span>` : `<span class="muted">${tr('計算しています…')}</span>`;
      go.disabled = true;
      return;
    }
    const changed = this.changed(r, d);
    const running = !!r.svc?.trips && !changed;
    const need = running ? r.svc!.need : vehiclesNeeded(settingOf(d.trips), l.plan.lap);
    const f = fleetFor(p, need);
    this.cost = f.buy * p.price;
    const lines = [`<b>${tr('{n}台必要です', { n: need })}</b> ${tr('(現在 {n}台)', { n: p.have })} <span class="muted">${tr('1日{n}本', { n: d.trips.length })}</span>`];
    if (!r.svc && r.orders.some((o) => o.kind === 'timed'))
      lines.unshift(tr('現在は、停留所ごとに発車時刻を決めた時刻表で運行しています。下のボタンを押すまで、この設定は使われません。'));
    if (changed) lines.push(`${tr('変更した内容は、まだ運行に反映されていません。')} <button data-t="drop">${tr('変更をすべて取り消す')}</button>`);
    if (this.found.length)
      lines.push(`<span class="neg"><span class="dt-badge">!</span>${tr('電車どうしがすれ違えない箇所や、追いつく箇所が{n}件あります。', { n: this.found.length })}</span>`);
    if (p.line?.most !== undefined) this.crowds = crowded(d.trips, l.plan.lap, p.line.most);
    if (p.line?.most === 0)
      lines.push(
        `<span class="neg"><span class="dt-badge">!</span>${tr('同じ線路を走るほかの路線の電車が多いため、途中で遅れたり止まったりするおそれがあります。ほかの路線の本数を減らすか、駅の番線を増やしてください。')}</span>`,
      );
    else if (this.crowds.length)
      lines.push(
        `<span class="neg"><span class="dt-badge">!</span>${tr('電車が多すぎる時間帯が{n}件あります。途中で遅れたり止まったりするおそれがあります。', { n: this.crowds.length })}</span>`,
      );
    let bad = f.bad;
    if (need > MAX_SERVICE_VEHICLES) bad = tr('車両が{need}台必要です。1つの路線は{max}台までなので、運行間隔を長くしてください', { need, max: MAX_SERVICE_VEHICLES });
    if (!bad) lines.push(...f.lines);
    else lines.push(`<span class="neg">${esc(bad)}</span>`);
    sum.innerHTML = lines.join('<br>');
    go.textContent = running && !f.short ? tr('このダイヤで運行中') : f.buy > 0 ? tr('{n}台購入して運行する', { n: f.buy }) : tr('このダイヤで運行する');
    go.disabled = this.busy || !!bad || (running && !f.short);
  }

  private stopName(id: number): string {
    return this.transit.stops.get(id)?.name ?? '?';
  }

  private drawDiagram(): void {
    const r = this.route;
    const d = this.draft;
    const svg = this.svg;
    if (!r || !d || this.tab !== 'dia') return;
    svg.replaceChildren();
    const W = svg.clientWidth || 640;
    const small = W < 520;
    const span = small ? 60 : 120;
    const left = small ? 78 : 112;
    const w = W - left - 14;
    this.view = { left, w, span };
    this.q('range').textContent = `${clock(this.x0)}〜${clock(this.x0 + span)}`;
    const l = this.lineRoute(r);
    const others = [...new Set(l ? this.others(r).map((x) => x.route) : [])].flatMap((id) => this.transit.routes.get(id) ?? []);
    this.q('key').hidden = !others.length;
    this.q('key').innerHTML =
      `${tr('点線は、同じ駅を通るほかの路線です。')} ${others.map((x) => `<span><i style="border-color:${hex(x.color)}"></i>${esc(x.name)}</span>`).join(' ')}`;
    if (!l) return;
    const lap = tripLine(l, { dep: 0 }, 0).points;
    // One row for each stop, spaced by the travel time to it
    const rows = new Map<number, number>();
    let at = 0;
    lap.forEach((p, i) => {
      if (rows.has(p.stopId)) return;
      if (i) at += Math.max(1, p.arr - lap[i - 1].dep);
      rows.set(p.stopId, at);
    });
    const H = Math.max(230, Math.min(420, rows.size * 44 + 50));
    const top = 26;
    const h = H - top - 14;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.style.height = `${H}px`;
    const X = (t: number) => left + ((t - this.x0) / span) * w;
    const Y = (id: number) => top + (at ? rows.get(id)! / at : 0) * h;
    const clip = add('clipPath', { id: 'dt-clip' }, add('defs', {}, svg));
    add('rect', { x: left, y: top - 8, width: w, height: h + 16 }, clip);
    for (let t = Math.ceil(this.x0 / 10) * 10; t <= this.x0 + span; t += 10) {
      const main = t % 30 === 0;
      add('line', { x1: X(t), x2: X(t), y1: top, y2: top + h, stroke: main ? '#a9c1dd' : '#dde8f5' }, svg);
      if (main) add('text', { x: X(t), y: 15, 'text-anchor': 'middle', 'font-size': 12, fill: '#4b617c' }, svg, clock(t));
    }
    for (const c of this.crowds)
      for (const shift of [-DAY, 0, DAY]) {
        const [a, b] = [Math.max(c.from + shift, this.x0), Math.min(c.to + shift, this.x0 + span)];
        if (a < b) add('rect', { x: X(a), y: top, width: X(b) - X(a), height: h, fill: '#b3261e', opacity: 0.1 }, svg);
      }
    const max = small ? 6 : 9;
    for (const id of rows.keys()) {
      const wide = this.tracks(id) >= 2;
      add('line', { x1: left, x2: left + w, y1: Y(id), y2: Y(id), stroke: '#c3d5ea', 'stroke-width': wide ? 2 : 1 }, svg);
      const name = this.stopName(id);
      const label = add(
        'text',
        { x: left - 8, y: Y(id) + 4, 'text-anchor': 'end', 'font-size': 12, 'font-weight': wide ? 600 : 400, fill: '#12263f' },
        svg,
        name.length > max ? `${name.slice(0, max - 1)}…` : name,
      );
      add('title', {}, label, name);
    }
    const g = add('g', { 'clip-path': 'url(#dt-clip)' }, svg);
    const seen = (x: TripLine) => x.points[x.points.length - 1].arr >= this.x0 && x.points[0].dep <= this.x0 + span;
    const path = (x: TripLine) =>
      x.points
        .filter((p) => rows.has(p.stopId))
        .map((p, i) => `${i ? 'L' : 'M'}${X(i ? p.arr : p.dep).toFixed(1)} ${Y(p.stopId).toFixed(1)}L${X(p.dep).toFixed(1)} ${Y(p.stopId).toFixed(1)}`)
        .join('');
    for (const x of this.others(r)) {
      if (!seen(x)) continue;
      const c = hex(this.transit.routes.get(x.route)?.color ?? 0);
      const line = add('path', { d: path(x), fill: 'none', stroke: c, 'stroke-width': 1.5, 'stroke-dasharray': '6 4', opacity: 0.7 }, g);
      add('title', {}, line, this.transit.routes.get(x.route)?.name ?? '');
    }
    const own = d.trips.flatMap((t, i) => [-DAY, 0, DAY].map((shift) => tripLine(l, t, i, shift))).filter(seen);
    for (const x of own.sort((a, b) => Number(a.trip === this.sel) - Number(b.trip === this.sel))) {
      const on = x.trip === this.sel;
      const p = path(x);
      if (on) add('path', { d: p, fill: 'none', stroke: '#cfe1f6', 'stroke-width': 11, 'stroke-linejoin': 'round' }, g);
      add('path', { d: p, fill: 'none', stroke: '#1467c8', 'stroke-width': on ? 3 : 2, 'stroke-linejoin': 'round' }, g);
      if (on) for (const q of x.points) add('circle', { cx: X(q.dep), cy: Y(q.stopId), r: 4, fill: '#1467c8', stroke: '#f8fbff', 'stroke-width': 2 }, g);
      const hit = add('path', { d: p, fill: 'none', stroke: 'transparent', 'stroke-width': 14, 'data-trip': x.trip }, g);
      add('title', {}, hit, tr('{time}発', { time: clock(x.points[0].dep) }));
    }
    for (const p of this.found)
      for (const shift of [-DAY, 0, DAY]) {
        const t = p.time + shift;
        if (t < this.x0 || t > this.x0 + span) continue;
        const [u, v] = [p.a.points[p.k], p.a.points[p.at ? p.k : p.k + 1]];
        if (!rows.has(u.stopId) || !rows.has(v.stopId)) continue;
        const y = (Y(u.stopId) + Y(v.stopId)) / 2;
        add('circle', { cx: X(t), cy: y, r: 10, fill: '#b3261e', stroke: '#f8fbff', 'stroke-width': 2, 'pointer-events': 'none' }, g);
        add('text', { x: X(t), y: y + 5, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700, fill: '#fff', 'pointer-events': 'none' }, g, '!');
      }
  }

  private lineName(x: TripLine): string {
    const time = tr('{time}発', { time: clock(x.points[0].dep) });
    return x.route === this.routeId ? time : tr('{route}の{time}', { route: this.transit.routes.get(x.route)?.name ?? '', time });
  }

  private drawWarnings(): void {
    const text = (p: Problem) => {
      const names = { a: this.lineName(p.a), b: this.lineName(p.b), from: this.stopName(p.a.points[p.k].stopId), to: this.stopName(p.a.points[p.at ? p.k : p.k + 1].stopId) };
      if (p.at) return tr('{from}は番線が1つのため、{b}が{a}を追い越せません。', names);
      return p.kind === 'meet' ? tr('{from}と{to}の間で、{a}と{b}がすれ違えません。', names) : tr('{from}と{to}の間で、{a}に{b}が追いつきます。', names);
    };
    const shown = this.found.slice(0, 20);
    const many = (this.plan?.line?.most ? this.crowds : []).map((c, i) => {
      const say = tr('{from}〜{to}は、同時に走る電車が{n}台になります。この路線で安定して走れるのは{most}台までです。この時間帯の本数を減らすか、駅の番線を増やしてください。', {
        from: clock(c.from),
        to: clock(c.to),
        n: c.n,
        most: this.plan!.line!.most!,
      });
      return `<li><span class="dt-badge">!</span>${esc(say)} <button data-crowd="${i}">${tr('運行図表で見る')}</button></li>`;
    });
    const list = shown.map((p, i) => {
      const own = p.a.route === this.routeId;
      const stop = p.fix && this.route?.orders[p.fix.order]?.stopId;
      const how =
        own && p.fix && stop !== undefined
          ? `<button data-fix="${i}">${esc(tr('{name}で{n}分長く停車させる', { name: this.stopName(stop), n: p.fix.minutes }))}</button>`
          : `${tr('発車時刻を変更してください。')} <button data-see="${i}">${tr('運行図表で見る')}</button>`;
      return `<li><span class="dt-badge">!</span>${esc(text(p))} ${how}</li>`;
    });
    this.q('warns').innerHTML = [...many, ...list].join('');
  }

  private drawList(l: LineRoute | null, d: Draft): void {
    if (this.tab !== 'list') return;
    const box = this.q('list');
    const bad = new Set(this.found.flatMap((p) => [p.a, p.b]).flatMap((x) => (x.route === this.routeId ? [x.trip] : [])));
    const rows = d.trips.map((t, i) => {
      const p = l && tripLine(l, t, i).points;
      return `<tr class="${i === this.sel ? 'on' : ''}"><td><button data-pick="${i}" aria-pressed="${i === this.sel}">${clock(t.dep)}</button>${bad.has(i) ? ' <span class="dt-badge">!</span>' : ''}</td><td>${p?.length ? clock(p[p.length - 1].arr) : ''}</td></tr>`;
    });
    box.innerHTML = `<table><thead><tr><th>${tr('最初の停留所の発車')}</th><th>${tr('1周して戻る時刻')}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  }

  private bandRow(b: Band): string {
    return `<tr data-band><td><input data-b="from" type="time" value="${field(b[0])}" aria-label="${tr('開始')}">〜<input data-b="to" type="time" value="${field(b[1])}" aria-label="${tr('終了')}"></td><td><input data-b="every" type="number" inputmode="numeric" min="0" max="${MAX_INTERVAL}" value="${b[2]}" aria-label="${tr('運行間隔')}"> ${tr('分')}</td><td><button data-bdel>${tr('削除')}</button></td></tr>`;
  }
  private drawn = '';
  private drawBands(d: Draft): void {
    // What is being typed stays: the table is written again only when the saved parts change
    const key = `${this.routeId}${JSON.stringify(d.bands)}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.q('bands').innerHTML =
      `<table><thead><tr><th>${tr('時間帯')}</th><th>${tr('運行間隔')}</th><th></th></tr></thead><tbody>${d.bands.map((b) => this.bandRow(b)).join('')}</tbody></table>
      <p class="muted">${tr('0分にすると、その時間帯は運行しません。')}</p>
      <div class="dt-bar"><button data-t="badd">${tr('時間帯を追加')}</button><button class="primary" data-t="make">${tr('発車時刻を作り直す')}</button></div>
      <p class="dt-note" data-t="wait" hidden>${tr('入力した時間帯と運行間隔は、「発車時刻を作り直す」を押すと反映されます。')}</p>`;
  }
  private addBand(): void {
    const body = this.q('bands').querySelector('tbody')!;
    if (body.children.length >= MAX_BANDS) return this.onMessage(tr('時間帯は{max}個まで設定できます', { max: MAX_BANDS }));
    const last = body.lastElementChild?.querySelector<HTMLInputElement>('[data-b=to]');
    const from = (last && minutes(last.value)) ?? 300;
    body.insertAdjacentHTML('beforeend', this.bandRow([from, from + 60, 30]));
  }

  private drawEditor(): void {
    const r = this.route;
    const d = this.draft;
    const box = this.q('edit');
    const l = r && this.lineRoute(r);
    box.hidden = this.tab === 'bands';
    if (this.typed?.isConnected) return;
    if (!l || !d) return void (box.innerHTML = '');
    if (this.sel === null) {
      box.innerHTML = `<div class="muted">${tr('運行図表の線か、一覧の発車時刻を選ぶと、停留所ごとの時刻を変更できます。')}</div>`;
      return;
    }
    const t = d.trips[this.sel];
    const pts = tripLine(l, t, this.sel).points;
    const rows = pts.map((p, k) => {
      const end = k === pts.length - 1;
      const name = esc(this.stopName(p.stopId));
      const held = k && !end ? (t.hold?.[p.order] ?? 0) : 0;
      return `<tr><td>${name}${held ? `<div class="muted">${tr('{n}分長く停車', { n: held })}</div>` : ''}</td><td>${k ? clock(p.arr) : ''}</td><td>${
        end ? '' : `<input type="time" data-k="${k}" value="${field(Math.round(p.dep) % DAY)}" aria-label="${esc(tr('{name}の発車時刻', { name: this.stopName(p.stopId) }))}">`
      }</td></tr>`;
    });
    // Do not take away the field that is being typed in
    const active = document.activeElement as HTMLElement | null;
    const k = active && box.contains(active) ? active.dataset.k : undefined;
    box.innerHTML = `<h3>${tr('{time}発', { time: clock(t.dep) })}</h3>
      <div class="dt-bar"><button data-t="early">${tr('1分早める')}</button><button data-t="late">${tr('1分遅らせる')}</button></div>
      <table class="dt-edit"><thead><tr><th>${tr('停留所')}</th><th>${tr('到着')}</th><th>${tr('発車')}</th></tr></thead><tbody>${rows.join('')}</tbody></table>
      <div class="dt-bar dt-edit"><button data-t="more">${tr('10分後に1本追加')}</button><button data-t="del">${tr('削除')}</button></div>`;
    if (k !== undefined) box.querySelector<HTMLElement>(`[data-k="${k}"]`)?.focus();
  }
}
