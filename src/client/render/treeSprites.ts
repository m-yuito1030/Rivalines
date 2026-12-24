import sheetUrl from '../assets/trees.webp';
import cells from '../../shared/data/treeCells.json';

/**
 * The tree sheet: 10 kinds (rows) x 6 columns [sapling, small, medium, large A, large B, bare], each cell [x, y, w, h] in sheet pixels (treeCells.json).
 * Rows: 0 broadleaf, 1 conifer, 2 slim light-green, 3 cherry, 4 columnar, 5 orange, 6 conifer, 7 yellow slim, 8 red broadleaf, 9 yellow columnar.
 * The sheet is rendered from 3D models (tools/tree-sprites) at `scale` sheet pixels per game pixel; the winter half (right) is not used yet.
 */
const SHEET_W = cells.width;
const SC = cells.scale;
const CELLS = cells.cells as ([number, number, number, number] | null)[][];

/** Variants of the calmed sheet: [mirrored 0/1][brightness 0..2], so trees of one kind do not all share one silhouette and tone */
let variants: CanvasImageSource[] = [];
const TONES = [0.92, 1, 1.06];

/** Per-variant tone only: the rendered sheet already has natural colours (SAT/DIM stay 1) */
const SAT = 1;
const DIM = 1;
function calm(img: HTMLImageElement, tone: number, mirror: boolean): CanvasImageSource {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return img;
  if (mirror) {
    // Mirror each cell inside its own column band so that cell coordinates stay valid: the sheet is mirrored as a whole and cells are looked up mirrored
    g.translate(c.width, 0);
    g.scale(-1, 1);
  }
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height);
  const a = d.data;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] === 0) continue;
    const l = 0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2];
    for (let k = 0; k < 3; k++) a[i + k] = Math.round(Math.min(255, (l + (a[i + k] - l) * SAT) * DIM * tone));
  }
  g.putImageData(d, 0, 0);
  return c;
}

/** Load the tree sheet (call before the first terrain chunk is drawn) */
export function loadTreeSprites(): Promise<void> {
  if (variants.length) return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      for (const mirror of [false, true]) for (const t of TONES) variants.push(calm(img, t, mirror));
      resolve();
    };
    img.onerror = () => resolve(); // without the sheet no trees are drawn, the rest of the game still works
    img.src = sheetUrl;
  });
}

/**
 * Draw one tree with its trunk base at (x, y). `r` (0..1) is a stable per-tree random number that picks the kind and size.
 * Conifers are rows 1 and 6; the rest are broadleaf kinds, mostly green, now and then autumn colours or bare.
 */
export function drawSheetTree(ctx: CanvasRenderingContext2D, x: number, y: number, conifer: boolean, r: number): void {
  if (!variants.length) return;
  const pick = Math.floor(r * 9973);
  let row: number;
  let col = pick % 9 === 0 ? 4 : 3; // large A (green) mostly; large B is the dry, khaki variant
  if (conifer) row = pick % 5 === 0 ? 6 : 1;
  else if (r > 0.985)
    ((row = 0), (col = 5)); // bare
  else if (r > 0.94) row = [5, 7, 8][pick % 3];
  else if (r > 0.9)
    row = 3; // cherry
  else row = [0, 0, 0, 0, 2, 4][pick % 6];
  const s = (pick >> 3) % 10;
  if (s === 0) col = 1;
  else if (s <= 2) col = 2;
  const cell = CELLS[row][col];
  if (!cell) return;
  let [sx, sy, w, h] = cell;
  const v = (pick >> 7) % 6;
  const mirror = v >= 3;
  if (mirror) sx = SHEET_W - sx - w; // the mirrored sheet has every cell at the opposite x
  // The sheet is SC times larger than the game pixels: scale down smoothly
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const dw = w / SC;
  const dh = h / SC;
  ctx.drawImage(variants[v], sx, sy, w, h, x - dw / 2, y - dh, dw, dh);
}
