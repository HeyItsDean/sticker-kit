// How a collection's folder shows its stickers: a grid of a chosen size, or stickers scattered over the folder.
// Pure maths, so the same collection always lays out the same way until the person asks to shuffle.

export type PreviewMode = '1x1' | '2x2' | '2x3' | '3x3' | 'scatter';

export const PREVIEW_MODES: readonly PreviewMode[] = ['2x2', '1x1', '2x3', '3x3', 'scatter'];

export const PREVIEW_LABELS: Record<PreviewMode, string> = {
  '1x1': '1 × 1',
  '2x2': '2 × 2',
  '2x3': '2 × 3',
  '3x3': '3 × 3',
  scatter: 'Scatter',
};

interface Shape {
  /** Columns and rows of the grid; a "2 × 3" folder is two rows of three, which suits the folder's wide shape. */
  cols: number;
  rows: number;
}

const SHAPES: Record<Exclude<PreviewMode, 'scatter'>, Shape> = {
  '1x1': { cols: 1, rows: 1 },
  '2x2': { cols: 2, rows: 2 },
  '2x3': { cols: 3, rows: 2 },
  '3x3': { cols: 3, rows: 3 },
};

/** Most stickers a scattered folder shows. */
export const SCATTER_MAX = 12;

/** How many stickers a folder in this mode can show. */
export function previewCapacity(mode: PreviewMode): number {
  return mode === 'scatter' ? SCATTER_MAX : SHAPES[mode].cols * SHAPES[mode].rows;
}

/** The grid for this many stickers: no empty columns or rows when a collection has fewer than the grid holds. */
export function gridFor(mode: Exclude<PreviewMode, 'scatter'>, count: number): Shape {
  const full = SHAPES[mode];
  const shown = Math.max(1, Math.min(count, full.cols * full.rows));
  const cols = Math.min(full.cols, shown);
  return { cols, rows: Math.min(full.rows, Math.ceil(shown / cols)) };
}

export interface Place {
  /** Centre of the sticker, as a percentage of the folder's width and height. */
  x: number;
  y: number;
  /** Width (and height) of each sticker as a percentage of the folder's width, so they are all the same size. */
  size: number;
  /** Degrees. */
  turn: number;
}

function seeded(text: string): () => number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Where each of `count` stickers goes when scattered. Stickers sit on a loosely jittered grid that covers the whole folder,
 * big enough to overlap their neighbours and tilted, so the folder looks full. Later stickers lie on top.
 */
export function scatterPlaces(count: number, seed: string): Place[] {
  if (count <= 0) return [];
  const random = seeded(seed);
  if (count === 1) return [{ x: 50, y: 50, size: 50, turn: 0 }];
  // Wide folder, so more columns than rows.
  const cols = Math.max(2, Math.ceil(Math.sqrt(count * 1.33)));
  const rows = Math.max(1, Math.ceil(count / cols));
  const cells = Array.from({ length: cols * rows }, (_, i) => i);
  // Shuffle which cells are used, so a short collection does not leave one side bare.
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cells[i], cells[j]] = [cells[j]!, cells[i]!];
  }
  // The folder is wider than tall (4:3), so a row is 75 / rows of the width; stickers are about one and a half rows tall.
  const size = Math.min(42, Math.max(30, (75 / rows) * 1.3));
  // The picture area is about 1.45 times wider than tall, so a sticker's half height, as a share of the height, is 0.73 of its width share.
  const half = size * 0.73;
  return cells.slice(0, count).map((cell) => {
    const col = cell % cols;
    const row = Math.floor(cell / cols);
    const jitter = () => (random() - 0.5) * 0.7;
    return {
      x: clamp(((col + 0.5 + jitter()) / cols) * 100, size / 2, 100 - size / 2),
      y: clamp(((row + 0.5 + jitter()) / rows) * 100, half, 100 - half),
      size,
      turn: Math.round((random() - 0.5) * 44),
    };
  });
}

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
