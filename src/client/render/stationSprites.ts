import { Container, Rectangle, Sprite, Texture } from 'pixi.js';
import kit from '../../shared/data/stationKit.json';
import { STATION_KIT_BASE, type StationInfo, stationTile } from '../../shared/world/stations';
import { LEVEL_PX } from '../../shared/world/constants';
import url00 from '../assets/station0_0.webp';
import url01 from '../assets/station0_1.webp';
import url10 from '../assets/station1_0.webp';
import url11 from '../assets/station1_1.webp';
import url20 from '../assets/station2_0.webp';
import url21 from '../assets/station2_1.webp';
import url30 from '../assets/station3_0.webp';
import url31 from '../assets/station3_1.webp';

/**
 * Station sprites (tools/station-3d: tiles rendered from 3D models, SC sheet pixels per game pixel). One atlas per variant (standard, other color, dark, snow) and axis.
 * Column = piece number*2 + layer (0 = ground, 1 = things above: roofs, shelters, footbridges), row = base style.
 * The ground and the upper parts are drawn separately so a train is sandwiched "above the ground, below the roof".
 */
/** Cell size in the sheets, sheet pixels per game pixel, and the cell size in game pixels */
const SRC = kit.tile;
const SC = kit.scale;
const TILE = SRC / SC;
const GROUND_TOP = kit.groundTop / SC;
const PIECE = new Map(kit.pieces.map((p, i) => [p, i]));
/** Index: variant * 2 + the kit's axis */
const images: (HTMLImageElement | null)[] = Array(8).fill(null);

const loadImage = (url: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null); // on failure, go back to the earlier drawing method
    img.src = url;
  });

export async function loadStationSprites(): Promise<void> {
  if (images[0]) return;
  const loaded = await Promise.all([url00, url01, url10, url11, url20, url21, url30, url31].map(loadImage));
  loaded.forEach((img, i) => (images[i] = img));
}

/** If the image is loaded, it can be drawn with the new design (sprites) */
export const stationSpritesReady = (): boolean => images.every((i) => i !== null);

/** The same atlas with the grass turned into bare concrete, for stations underground (made once per atlas) */
const concrete = new Map<HTMLImageElement, HTMLCanvasElement>();
function withoutGrass(img: HTMLImageElement): HTMLCanvasElement {
  let c = concrete.get(img);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    if (g <= r + 4 || g <= b + 8) continue; // not grass green
    const l = (r + g + b) / 3;
    px[i] = l * 0.95;
    px[i + 1] = l;
    px[i + 2] = l * 1.08;
  }
  ctx.putImageData(data, 0, 0);
  concrete.set(img, c);
  return c;
}

/** One tile's part of a station: the position i along the length and j across the width (platform track), and the piece name placed there */
export interface StationCell {
  i: number;
  j: number;
  piece: string;
  /** In-game tile coordinates */
  x: number;
  y: number;
}

/** From the station's shape (platform tracks and platform length), decide each tile's piece. The platform side alternates per track, so adjacent tracks form an island platform */
export function stationLayout(info: StationInfo): StationCell[] {
  const glass = (info.design - STATION_KIT_BASE) % 3 === 0; // some styles have a glass roof
  const out: StationCell[] = [];
  for (let j = 0; j < info.tracks; j++) {
    const side = j % 2 === 0 ? 'R' : 'L';
    for (let i = 0; i < info.len; i++) {
      let name = glass ? 'cang' : 'can';
      if (info.len >= 3 && i === Math.floor((info.len + 1) / 2)) name = 'shel';
      else if (info.len >= 3 && i === Math.max(1, info.len - 2)) name = 'brg';
      const [x, y] = stationTile(info, j, i);
      out.push({ i, j, piece: `${name}_${side}`, x, y });
    }
  }
  return out;
}

/** Where in the atlas the cell for (design, axis, piece, layer) is */
function cell(design: number, axis: 0 | 1, piece: string, layer: 0 | 1): { img: HTMLImageElement; sx: number; sy: number } | null {
  const d = design - STATION_KIT_BASE;
  // The game's axis 1 (east-west, long along +x) is the kit's axis 0 (x); the game's axis 0 (north-south) is the kit's axis 1 (y)
  const kitAxis = axis === 1 ? 0 : 1;
  const img = images[(d % 4) * 2 + kitAxis];
  const pi = PIECE.get(piece);
  if (!img || pi === undefined) return null;
  return { img, sx: (pi * 2 + layer) * SRC, sy: Math.floor(d / 4) * SRC };
}

/** The roof, shelter or footbridge over one tile of a station: its texture, the anchor (the top corner of the tile), and where it goes */
export interface UpperPart {
  tex: Texture;
  ax: number;
  ay: number;
  x: number;
  y: number;
  lvl: number;
  scale: number;
}

/** Arrange the in-game station sprites into two layers: the ground (under trains) and the upper parts (over trains) */
export class StationSprites {
  readonly ground = new Container();
  readonly objects = new Container();
  private pool: [Sprite[], Sprite[]] = [[], []];
  private used: [number, number] = [0, 0];
  private frames = new Map<string, Texture>();

  constructor() {
    this.ground.sortableChildren = true;
    this.objects.sortableChildren = true;
  }

  /** Call before redrawing */
  begin(): void {
    this.used = [0, 0];
  }

  /** Call when finished drawing (hides sprites that were not used) */
  end(): void {
    for (const l of [0, 1] as const) for (let i = this.used[l]; i < this.pool[l].length; i++) this.pool[l][i].visible = false;
  }

  clear(): void {
    this.begin();
    this.end();
  }

  private texture(c: { img: HTMLImageElement; sx: number; sy: number }, under: boolean): Texture {
    const key = `${c.img.src}|${c.sx}|${c.sy}|${under ? 'u' : ''}`;
    let t = this.frames.get(key);
    if (!t) {
      t = new Texture({ source: Texture.from(under ? withoutGrass(c.img) : c.img).source, frame: new Rectangle(c.sx, c.sy, SRC, SRC) });
      this.frames.set(key, t);
    }
    return t;
  }

  /**
   * Place the sprites for one station. lvl is the station's level; if selected, the ground is tinted orange. under: drawn without grass.
   * With `upper`, the upper parts are not placed but handed over, for the caller to draw them among the vehicles by depth.
   */
  add(info: StationInfo, lvl: number, selected: boolean, under = false, upper?: UpperPart[]): void {
    for (const c of stationLayout(info)) {
      for (const layer of [0, 1] as const) {
        const src = cell(info.design, info.axis, c.piece, layer);
        if (!src) continue;
        if (layer === 1 && upper) {
          upper.push({ tex: this.texture(src, under), ax: 0.5, ay: GROUND_TOP / TILE, x: c.x, y: c.y, lvl, scale: 1 / SC });
          continue;
        }
        const list = this.pool[layer];
        let sp = list[this.used[layer]];
        if (!sp) {
          sp = new Sprite();
          (layer === 0 ? this.ground : this.objects).addChild(sp);
          list.push(sp);
        }
        this.used[layer]++;
        sp.visible = true;
        sp.texture = this.texture(src, under);
        sp.scale.set(1 / SC);
        sp.position.set((c.x - c.y) * 32 - TILE / 2, (c.x + c.y) * 16 - lvl * LEVEL_PX - GROUND_TOP);
        sp.zIndex = c.x + c.y;
        sp.tint = selected && layer === 0 ? 0xffc890 : 0xffffff;
      }
    }
  }
}

/** Preview of the selected design: draw a station reflecting the number of tracks, platform length, and orientation, onto a canvas */
export function drawStationPreview(canvas: HTMLCanvasElement, info: StationInfo): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const cells = stationLayout({ ...info, x0: 0, y0: 0 });
  if (!cells.length) return;
  // Bounding rectangle of the whole (screen coordinates)
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of cells) {
    const px = (c.x - c.y) * 32 - TILE / 2;
    const py = (c.x + c.y) * 16 - GROUND_TOP;
    minX = Math.min(minX, px);
    maxX = Math.max(maxX, px + TILE);
    minY = Math.min(minY, py);
    maxY = Math.max(maxY, py + TILE);
  }
  const scale = Math.min(canvas.width / (maxX - minX + 8), canvas.height / (maxY - minY + 8), 3);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate((canvas.width - (maxX - minX) * scale) / 2 - minX * scale, (canvas.height - (maxY - minY) * scale) / 2 - minY * scale);
  ctx.scale(scale, scale);
  const order = [...cells].sort((a, b) => a.x + a.y - (b.x + b.y));
  for (const layer of [0, 1] as const) {
    for (const c of order) {
      const src = cell(info.design, info.axis, c.piece, layer);
      if (!src) continue;
      ctx.drawImage(src.img, src.sx, src.sy, SRC, SRC, Math.round((c.x - c.y) * 32 - TILE / 2), Math.round((c.x + c.y) * 16 - GROUND_TOP), TILE, TILE);
    }
  }
}
