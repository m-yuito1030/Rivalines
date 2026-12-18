import { CONN } from '../../shared/world/directions';
import { PRICES, yen } from '../../shared/sim/economy/economy';
import { STOP_FORMS, STOP_FORM_NAMES, type StopForm, stopLayout } from '../../shared/sim/network/stopForm';
import { onLangChange, tr } from '../i18n';

const EW = CONN(1) | CONN(3);
/** A sample road for each form: a straight road, or a dead end that leads west */
const sampleBits = (f: StopForm) => (f === 'end' ? CONN(3) : EW);

const shade = (c: number, k: number) => {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((c >> 8) & 255) * k));
  const b = Math.min(255, Math.round((c & 255) * k));
  return `rgb(${r},${g},${b})`;
};

/** Draw one oriented box on a 2D canvas (same shape as the map's box, so the picture matches what gets built) */
function box(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  k: number,
  cu: number,
  cv: number,
  ax: number,
  ay: number,
  len: number,
  wid: number,
  h: number,
  color: number,
  z0: number,
): void {
  const bx = -ay;
  const by = ax;
  const X = (u: number, v: number) => ox + (u - v) * 32 * k;
  const Y = (u: number, v: number, z: number) => oy + ((u + v) * 16 - z) * k;
  const pts = [
    [cu + (ax * len) / 2 + (bx * wid) / 2, cv + (ay * len) / 2 + (by * wid) / 2],
    [cu + (ax * len) / 2 - (bx * wid) / 2, cv + (ay * len) / 2 - (by * wid) / 2],
    [cu - (ax * len) / 2 - (bx * wid) / 2, cv - (ay * len) / 2 - (by * wid) / 2],
    [cu - (ax * len) / 2 + (bx * wid) / 2, cv - (ay * len) / 2 + (by * wid) / 2],
  ];
  const poly = (p: number[][], fill: string) => {
    ctx.beginPath();
    p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };
  for (let i = 0; i < 4; i++) {
    const [u0, v0] = pts[i];
    const [u1, v1] = pts[(i + 1) % 4];
    const mu = (u0 + u1) / 2 - cu;
    const mv = (v0 + v1) / 2 - cv;
    if (mu + mv <= 0) continue;
    poly(
      [
        [X(u0, v0), Y(u0, v0, z0)],
        [X(u1, v1), Y(u1, v1, z0)],
        [X(u1, v1), Y(u1, v1, z0 + h)],
        [X(u0, v0), Y(u0, v0, z0 + h)],
      ],
      shade(color, mu > mv ? 0.8 : 0.6),
    );
  }
  poly(
    pts.map(([u, v]) => [X(u, v), Y(u, v, z0 + h)]),
    shade(color, 1),
  );
}

/** Draw a tile with a road and the stop on it; `tiles` > 1 shows neighbouring road tiles (for the connection picture) */
export function drawStopPicture(canvas: HTMLCanvasElement, form: StopForm, opts: { grass?: boolean; accent?: number } = {}): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const k = Math.min(w / 80, h / 62);
  const ox = w / 2;
  const oy = h / 2 - 22 * k;
  const bits = sampleBits(form);
  // Ground
  box(ctx, ox, oy, k, 0.5, 0.5, 1, 0, 1, 1, 1.5, opts.grass === false ? 0x586a50 : 0x6f9a5a, -1.5);
  // The road: from the middle to each connected edge
  const axis = bits === EW ? [1, 0] : [0, 1];
  if (bits === EW) box(ctx, ox, oy, k, 0.5, 0.5, axis[0], axis[1], 1, 0.5, 0.4, 0x45484d, 0);
  else box(ctx, ox, oy, k, 0.25, 0.5, 1, 0, 0.5, 0.5, 0.4, 0x45484d, 0);
  const lay = stopLayout(form, bits);
  if (!lay) return;
  const accent = opts.accent ?? 0xe0a030;
  for (const b of lay.boxes) box(ctx, ox, oy, k, b.cu, b.cv, b.ax, b.ay, b.len, b.wid, b.h, b.color === 'accent' ? accent : b.color, b.z);
}

const WHERE: Record<StopForm, string> = {
  left: 'まっすぐな道路',
  right: 'まっすぐな道路',
  through: 'まっすぐな道路',
  end: '行き止まりの道路の端',
};

/**
 * The "bus stop form" dialog. It opens when the bus stop tool is chosen; "決定" keeps the choice (and the player then clicks the map),
 * "キャンセル" closes it and calls onCancel. The choice stays for the following stops.
 */
export class BusStopPicker {
  form: StopForm = 'left';
  onlyValid = false;
  /** Called when the form or the "only placeable tiles" switch changes (also on decide), so the map preview can follow */
  onChange?: () => void;
  onCancel?: () => void;
  private wrap: HTMLDivElement | null = null;

  constructor() {
    onLangChange(() => {
      if (this.wrap) this.open();
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.wrap) {
          e.preventDefault();
          e.stopPropagation();
          this.cancel();
        }
      },
      true,
    );
  }

  get isOpen(): boolean {
    return !!this.wrap;
  }

  open(): void {
    this.wrap?.remove();
    const wrap = document.createElement('div');
    wrap.className = 'confirm-modal busstop-modal';
    const box = document.createElement('div');
    box.className = 'box busstop-box';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');

    const title = document.createElement('h3');
    title.textContent = tr('バス停の形式');
    box.append(title);

    const grid = document.createElement('div');
    grid.className = 'busstop-forms';
    const pictures: [HTMLCanvasElement, StopForm][] = [];
    for (const f of STOP_FORMS) {
      const label = document.createElement('label');
      label.className = 'busstop-form';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'busStopForm';
      input.value = f;
      input.checked = f === this.form;
      const cv = document.createElement('canvas');
      cv.className = 'busstop-pic';
      const name = document.createElement('span');
      name.textContent = tr(STOP_FORM_NAMES[f]);
      label.append(input, cv, name);
      input.addEventListener('change', () => {
        this.form = f;
        this.onChange?.();
        refresh();
      });
      grid.append(label);
      pictures.push([cv, f]);
    }
    box.append(grid);

    const conn = document.createElement('div');
    conn.className = 'busstop-conn';
    const connTitle = document.createElement('div');
    connTitle.className = 'busstop-sub';
    connTitle.textContent = tr('道路との接続');
    const connPic = document.createElement('canvas');
    connPic.className = 'busstop-pic big';
    const where = document.createElement('div');
    where.className = 'busstop-where';
    conn.append(connTitle, connPic, where);
    box.append(conn);

    const onlyLabel = document.createElement('label');
    onlyLabel.className = 'busstop-only';
    const only = document.createElement('input');
    only.type = 'checkbox';
    only.checked = this.onlyValid;
    only.addEventListener('change', () => {
      this.onlyValid = only.checked;
      this.onChange?.();
    });
    onlyLabel.append(only, document.createTextNode(tr('設置可能タイルのみ表示')));
    box.append(onlyLabel);

    const cost = document.createElement('div');
    cost.className = 'busstop-cost';
    cost.textContent = `${tr('建設費')}: ${yen(PRICES.stop)}`;
    box.append(cost);

    const row = document.createElement('div');
    row.className = 'row';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = tr('キャンセル');
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'primary';
    ok.textContent = tr('決定');
    row.append(cancel, ok);
    box.append(row);
    wrap.append(box);

    const refresh = () => {
      for (const [cv, f] of pictures) {
        cv.parentElement?.classList.toggle('on', f === this.form);
        drawStopPicture(cv, f);
      }
      drawStopPicture(connPic, this.form);
      where.textContent = tr('「{form}」は{where}にだけ置けます', { form: tr(STOP_FORM_NAMES[this.form]), where: tr(WHERE[this.form]) });
    };
    cancel.addEventListener('click', () => this.cancel());
    ok.addEventListener('click', () => this.close());
    wrap.addEventListener('pointerdown', (e) => e.target === wrap && this.cancel());
    this.wrap = wrap;
    document.body.append(wrap);
    refresh();
    ok.focus();
  }

  /** Close with the choice kept */
  close(): void {
    this.wrap?.remove();
    this.wrap = null;
    this.onChange?.();
  }

  private cancel(): void {
    this.close();
    this.onCancel?.();
  }
}
