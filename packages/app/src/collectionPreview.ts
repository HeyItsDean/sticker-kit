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
  /** Width (and height) of each sticker as a percentage of the folder's width, so they are all the same size. The folder is square. */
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
 * Where each of `count` stickers goes when scattered. Stickers sit in evenly spaced, nearly square rows (the last rows are
 * given as many as the first, so none is left bare), each a little off its centre and tilted, all the same size and big enough
 * to overlap a neighbour. Later stickers lie on top.
 */
export function scatterPlaces(count: number, seed: string): Place[] {
  if (count <= 0) return [];
  const random = seeded(seed);
  if (count === 1) return [{ x: 50, y: 50, size: 56, turn: 0 }];
  const rows = Math.max(1, Math.round(Math.sqrt(count)));
  // As even as possible: 5 over 2 rows is 3 + 2, 7 over 3 rows is 3 + 2 + 2.
  const perRow = Array.from({ length: rows }, (_, r) => Math.floor(count / rows) + (r < count % rows ? 1 : 0));
  // Which row gets the extra sticker changes with the seed, so a shuffle really moves things.
  for (let i = perRow.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [perRow[i], perRow[j]] = [perRow[j]!, perRow[i]!];
  }
  const widest = Math.max(...perRow);
  const size = Math.min(56, (100 / Math.max(widest, rows)) * 1.3);
  const half = size / 2;
  const places: Place[] = [];
  perRow.forEach((n, r) => {
    for (let i = 0; i < n; i++) {
      // Spread evenly across the full width; a short row is spaced out rather than bunched at one side.
      const jitter = () => (random() - 0.5) * 0.35;
      places.push({
        x: clamp(((i + 0.5 + jitter()) / n) * 100, half - 4, 100 - half + 4),
        y: clamp(((r + 0.5 + jitter()) / rows) * 100, half - 4, 100 - half + 4),
        size,
        turn: Math.round((random() - 0.5) * 36),
      });
    }
  });
  // Deal the stickers out to the spots in a random order.
  for (let i = places.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [places[i], places[j]] = [places[j]!, places[i]!];
  }
  return places;
}

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
