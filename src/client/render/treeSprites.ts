import sheetUrl from '../assets/trees.webp';

/**
 * The tree sheet: 10 kinds (rows) x 6 columns [sapling, small, medium, large A, large B, bare], each cell [x, y, w, h] in the sheet.
 * Rows: 0 broadleaf, 1 conifer, 2 slim light-green, 3 cherry, 4 columnar, 5 orange, 6 conifer, 7 yellow slim, 8 red broadleaf, 9 brown columnar.
 */
const SHEET_W = 480; // trees.webp width (left half summer, right half the snow variant)
const CELLS: ([number, number, number, number] | null)[][] = [
  [
    [17, 46, 7, 6],
    [53, 35, 14, 17],
    [89, 25, 22, 27],
    [125, 16, 30, 36],
    [165, 16, 26, 36],
    [207, 19, 27, 33],
  ],
  [
    [18, 101, 5, 7],
    [56, 87, 8, 21],
    [92, 75, 15, 33],
    [131, 62, 18, 46],
    [170, 62, 21, 46],
    [213, 73, 15, 35],
  ],
  [
    [17, 158, 7, 6],
    [56, 143, 8, 21],
    [94, 132, 12, 32],
    [132, 121, 17, 43],
    [172, 121, 17, 43],
    [213, 129, 16, 35],
  ],
  [
    [17, 214, 7, 6],
    [52, 205, 16, 15],
    [87, 197, 26, 23],
    [122, 189, 36, 31],
    [164, 189, 35, 31],
    [206, 199, 29, 21],
  ],
  [
    [17, 270, 7, 6],
    [57, 253, 6, 23],
    [95, 240, 10, 36],
    [134, 227, 13, 49],
    [174, 227, 13, 49],
    [214, 237, 14, 39],
  ],
  [
    [17, 326, 7, 6],
    [53, 315, 14, 17],
    [89, 305, 22, 27],
    [125, 296, 30, 36],
    [165, 296, 26, 36],
    [207, 299, 27, 33],
  ],
  [
    [18, 381, 5, 7],
    [56, 367, 8, 21],
    [92, 355, 15, 33],
    [131, 342, 18, 46],
    [170, 342, 21, 46],
    [213, 353, 15, 35],
  ],
  [
    [17, 438, 7, 6],
    [56, 423, 8, 21],
    [94, 412, 12, 32],
    [132, 401, 17, 43],
    [172, 401, 17, 43],
    [213, 409, 16, 35],
  ],
  [
    [17, 494, 7, 6],
    [52, 485, 16, 15],
    [87, 477, 26, 23],
    [122, 469, 36, 31],
    [164, 469, 35, 31],
    [206, 479, 29, 21],
  ],
  [
    [17, 550, 7, 6],
    [57, 533, 6, 23],
    [95, 520, 10, 36],
    [134, 507, 13, 49],
    [174, 507, 13, 49],
    [214, 517, 14, 39],
  ],
];

/** Variants of the calmed sheet: [mirrored 0/1][brightness 0..2], so trees of one kind do not all share one silhouette and tone */
let variants: CanvasImageSource[] = [];
const TONES = [0.88, 1, 1.07];

/** Pull the sheet's colours toward grey and darken a little, so the greens read as natural rather than toy-bright */
const SAT = 0.68;
const DIM = 0.9;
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
  // When the chunk is drawn at 2x the sprite is enlarged: keep its pixels hard instead of blurring them
  ctx.imageSmoothingEnabled = ctx.getTransform().a < 1;
  ctx.drawImage(variants[v], sx, sy, w, h, Math.round(x - w / 2), Math.round(y - h), w, h);
  ctx.imageSmoothingEnabled = true;
}
