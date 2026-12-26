import { tr } from '../i18n';
import { net } from '../connection/net';
import { confirmDialog } from './confirm';
import type { ServicePlan } from '../../shared/protocol';
import type { Route, Transit } from '../../shared/sim/network/transit';
import { type Service, MAX_INTERVAL, MAX_SERVICE_VEHICLES, MIN_TICKS, clearInterval, runsTight, trainsMeet, tripMinutes, vehiclesNeeded } from '../../shared/sim/network/service';
import { yen } from '../../shared/sim/economy/economy';

const esc = (s: string) => s.replace(/[&<>"'`]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' })[c]!);
const two = (n: number) => String(n).padStart(2, '0');
const clock = (min: number) => `${Math.floor(Math.round(min) / 60) % 24}:${two(Math.round(min) % 60)}`;
const field = (min: number) => `${two(Math.floor(min / 60) % 24)}:${two(min % 60)}`;
const minutes = (v: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * The simple timetable: interval, first and last departure. It shows what a setting takes (vehicles, price) and the timetable it gives before it is applied.
 */
export class SimpleTimetable {
  private routeId = 0;
  private plan: ServicePlan | null = null;
  private failed = '';
  /** The order whose timetable is shown */
  private order = -1;
  private busy = false;
  /** Why the shown setting makes trains block each other ('' if it does not) */
  private meets = '';
  /** Numbers the requests, so a late answer for another route is dropped */
  private asked = 0;
  private seen = '';
  /** The last setting used on each route, kept when it goes over to the other kind of timetable */
  private readonly used = new Map<number, Pick<Service, 'interval' | 'first' | 'last'>>();

  constructor(
    private readonly el: HTMLElement,
    private readonly transit: Transit,
    private readonly onMessage: (m: string) => void,
  ) {
    el.innerHTML = `
      <div class="st-card">
        <div class="st-set">
          <label><span>${tr('運行間隔')}</span><input data-s="interval" type="number" inputmode="numeric" min="1" max="${MAX_INTERVAL}" value="30"> ${tr('分')}</label>
          <label><span>${tr('始発')}</span><input data-s="first" type="time" value="05:00"></label>
          <label><span>${tr('最終')}</span><input data-s="last" type="time" value="00:00"></label>
          <label class="st-chk"><input data-s="all" type="checkbox"> ${tr('24時間運行する')}</label>
        </div>
        <div class="st-sum"><div data-s="sum" aria-live="polite"></div><button class="primary" data-s="go"></button></div>
      </div>
      <div data-s="table"></div>`;
    el.addEventListener('input', () => this.draw());
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (b?.dataset.s === 'go') void this.apply();
      else if (b?.dataset.order !== undefined) {
        this.order = Number(b.dataset.order);
        this.draw();
        this.el.querySelector<HTMLElement>(`[data-order="${this.order}"]`)?.focus();
      }
    });
  }

  private get<T extends HTMLElement = HTMLInputElement>(k: string): T {
    return this.el.querySelector<T>(`[data-s=${k}]`)!;
  }
  private get route(): Route | undefined {
    return this.transit.routes.get(this.routeId);
  }

  /** Show a route: its own setting if it has one */
  show(routeId: number): void {
    this.routeId = routeId;
    this.plan = null;
    this.failed = '';
    this.order = -1;
    this.el.hidden = !this.route;
    if (this.route?.svc) this.used.set(routeId, this.route.svc);
    const s = this.used.get(routeId);
    if (s) {
      this.get('interval').value = String(s.interval);
      this.get('first').value = field(s.first);
      if (s.last !== null) this.get('last').value = field(s.last);
    }
    // Trains run around the clock until the player decides otherwise
    this.get('all').checked = s ? s.last === null : true;
    this.draw();
    void this.ask();
  }

  /** Called once a second while the window is open: the fleet and the route may have changed */
  refresh(): void {
    const r = this.route;
    if (!r) return;
    if (r.svc) this.used.set(r.id, r.svc);
    const now = JSON.stringify([r.orders.map((o) => [o.stopId, o.pass, o.dwell]), r.modelId, r.cars, r.svc?.need, r.svc?.interval, r.svc?.first, r.svc?.last]);
    if (now === this.seen) return;
    const again = this.seen !== '';
    this.seen = now;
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
    this.draw();
  }

  /** The setting in the fields. null if something is missing */
  private read(): { interval: number; first: number; last: number | null } | null {
    const interval = Number(this.get('interval').value);
    const first = minutes(this.get('first').value);
    let last = this.get('all').checked ? null : minutes(this.get('last').value);
    if (!Number.isInteger(interval) || interval < 1 || interval > MAX_INTERVAL || first === null) return null;
    if (!this.get('all').checked) {
      if (last === null) return null;
      if (last < first) last += 1440; // after midnight
    }
    return { interval, first, last };
  }

  private running(s: { interval: number; first: number; last: number | null }): boolean {
    const now = this.route?.svc;
    return !!now && now.interval === s.interval && now.first === s.first && now.last === s.last;
  }

  private draw(): void {
    const r = this.route;
    if (!r) return;
    const sum = this.get<HTMLElement>('sum');
    const go = this.get<HTMLButtonElement>('go');
    this.get('last').disabled = this.get('all').checked;
    const s = this.read();
    const p = this.plan;
    const stop = (html: string) => {
      sum.innerHTML = html;
      go.textContent = tr('このダイヤで運行する');
      go.disabled = true;
      this.get<HTMLElement>('table').innerHTML = '';
    };
    if (this.failed) return stop(`<span class="neg">${esc(this.failed)}</span>`);
    if (!s) return stop(`<span class="neg">${tr('運行間隔は1〜{max}分、始発と最終は時刻で入力してください。', { max: MAX_INTERVAL })}</span>`);
    if (!p) return stop(`<span class="muted">${tr('計算しています…')}</span>`);
    const running = this.running(s);
    const lap = running ? { lap: r.svc!.lap, at: r.svc!.at } : runsTight(s, p.lap, p.tight.lap, p.have) ? p.tight : p;
    const need = running ? r.svc!.need : vehiclesNeeded(s, lap.lap);
    const short = Math.max(0, need - p.have);
    const buy = Math.max(0, short - p.stock);
    const trips = tripMinutes(s);
    const way = (i: number) => !!r.orders[i].pass || !!this.transit.stops.get(r.orders[i].stopId)?.waypoint;
    this.meets = '';
    if (trainsMeet(s, lap, need, r.orders, way, p.line)) {
      const n = clearInterval(s, lap, r.orders, way, p.line);
      const cut = p.line?.cut === undefined ? undefined : this.transit.stops.get(p.line.cut);
      // Fewer trains than the platforms allow, but no way for them to pass; or simply too many trains
      const many = n !== null && need > (p.line?.most ?? Infinity) && !p.line?.opposed.length;
      this.meets = many
        ? tr('駅の番線の数に対して電車が多いため、途中で遅れたり止まったりするおそれがあります。運行間隔を{n}分にすると、安定して運行できます。', { n })
        : [
            tr('この路線には電車どうしがすれ違えない区間があり、途中で止まるおそれがあります。'),
            n === null ? '' : tr('運行間隔を{n}分にすると、すれ違わずに運行できます。', { n }),
            cut
              ? tr('間隔を短くするには、{name}のすべての番線へ電車が行けるように線路をつないでください。電車は直角に曲がれません。', { name: cut.name })
              : tr('間隔を短くするには、駅の番線と駅の間の線路を2本にして、途中で2本を斜めの線路でつないでください。電車は直角に曲がれません。'),
          ]
            .filter(Boolean)
            .join('\n');
    }
    const lines = [
      `<b>${tr('{n}台必要です', { n: need })}</b> ${tr('(現在 {n}台)', { n: p.have })}`,
      `<span class="muted">${tr('1周{lap}分の路線を{interval}分間隔で運行します。1日{trips}本です。', { lap: Math.ceil(lap.lap / MIN_TICKS), interval: s.interval, trips: trips.length })}${
        s.last === null || r.freight ? '' : ` ${tr('最終の車両は、1周したあと車両基地に戻ります。待機中の運行費は半額です。')}`
      }</span>`,
    ];
    // The last departure falls on the interval, so it can be earlier than the time entered
    if (s.last !== null && trips[trips.length - 1] !== s.last)
      lines.push(tr('始発から{interval}分ごとに数えるため、最後の発車は{time}です。', { interval: s.interval, time: clock(trips[trips.length - 1]) }));
    // The other kind of timetable is in use: what is shown here is not what runs now
    if (!r.svc && r.orders.some((o) => o.kind === 'timed'))
      lines.unshift(tr('現在は、停留所ごとに発車時刻を決めた時刻表で運行しています。下のボタンを押すまで、この設定は使われません。'));
    if (this.meets) lines.push(`<span class="neg">${esc(this.meets).replace(/\n/g, '<br>')}</span>`);
    let bad = '';
    if (need > MAX_SERVICE_VEHICLES) bad = tr('車両が{need}台必要です。1つの路線は{max}台までなので、運行間隔を長くしてください', { need, max: MAX_SERVICE_VEHICLES });
    else if (buy > 0 && p.blocked) bad = p.blocked;
    else if (short > buy) lines.push(tr('車両基地に置いてある{n}台を使います。', { n: short - buy }));
    if (!bad && buy > 0) lines.push(tr('追加する{n}台の購入費：{price}', { n: buy, price: yen(buy * p.price) }));
    if (need < p.have) lines.push(tr('余る{n}台は、車両基地で待機します。', { n: p.have - need }));
    if (bad) lines.push(`<span class="neg">${esc(bad)}</span>`);
    sum.innerHTML = lines.join('<br>');
    go.textContent = running && !short ? tr('このダイヤで運行中') : buy > 0 ? tr('{n}台購入して運行する', { n: buy }) : tr('このダイヤで運行する');
    go.disabled = this.busy || !!bad || (running && !short);
    this.drawTable(r, s, trips, lap.at, running);
  }

  /** The stops with their first and last departure, and the departures of one of them hour by hour */
  private drawTable(r: Route, s: { last: number | null }, trips: number[], at: number[], running: boolean): void {
    const stops = r.orders.map((o, i) => ({ i, stop: this.transit.stops.get(o.stopId), way: !!o.pass })).filter((x) => x.stop && !x.way && !x.stop.waypoint);
    if (!stops.length) return;
    if (!stops.some((x) => x.i === this.order)) this.order = stops[0].i;
    const min = (i: number) => (at[i] ?? 0) / MIN_TICKS;
    const all = s.last === null;
    const rows = stops
      .map(({ i, stop }) => {
        const on = i === this.order;
        const times = all ? '<td>—</td><td>—</td>' : `<td>${clock(trips[0] + min(i))}</td><td>${clock(trips[trips.length - 1] + min(i))}</td>`;
        return `<tr class="${on ? 'on' : ''}"><td><button data-order="${i}" aria-pressed="${on}">${esc(stop!.name)}</button></td>${times}</tr>`;
      })
      .join('');
    // Hours in the order they come in the service day; around the clock they start at midnight
    const hours = new Map<number, number[]>();
    for (const t of trips) {
      const m = Math.round(t + min(this.order));
      const h = all ? Math.floor(m / 60) % 24 : Math.floor(m / 60);
      (hours.get(h) ?? hours.set(h, []).get(h)!).push(m % 60);
    }
    const table = [...hours]
      .sort((a, b) => a[0] - b[0])
      .map(
        ([h, ms]) =>
          `<tr><th scope="row">${tr('{h}時', { h: h % 24 })}</th><td>${ms
            .sort((a, b) => a - b)
            .map((m) => `<span>${two(m)}</span>`)
            .join('')}</td></tr>`,
      )
      .join('');
    const box = this.get<HTMLElement>('table');
    const top = box.querySelector('.st-hours')?.scrollTop ?? 0;
    box.innerHTML = `<h3>${running ? tr('停留所の時刻表') : tr('このダイヤにしたときの時刻表')}</h3><div class="st-tables">
      <div class="st-card st-stops"><table><thead><tr><th>${tr('停留所')}</th><th>${tr('始発')}</th><th>${tr('最終')}</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="st-card st-hours"><table><tbody>${table}</tbody></table></div></div>`;
    box.querySelector('.st-hours')!.scrollTop = top;
  }

  private async apply(): Promise<void> {
    const r = this.route;
    const s = this.read();
    if (!r || !s || this.busy) return;
    if (
      !r.svc &&
      r.orders.some((o) => o.kind === 'timed') &&
      !(await confirmDialog(tr('この路線の今の時刻表は、新しいダイヤに置き換わります。よろしいですか？'), tr('このダイヤで運行する')))
    )
      return;
    if (this.meets && !this.running(s) && !(await confirmDialog(`${this.meets}\n${tr('このまま運行しますか？')}`, tr('このダイヤで運行する')))) return;
    this.busy = true;
    this.draw();
    const res = await net.cmd({ t: 'routeService', routeId: r.id, ...s });
    this.busy = false;
    if (res.ok) this.used.set(r.id, s);
    if (res.msg) this.onMessage(res.msg);
    await this.ask();
  }
}
