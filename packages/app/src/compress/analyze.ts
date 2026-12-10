// Looking at what a picture is made of, so the encoder can pick a way to store it that suits it. Flat cartoons, line art and
// pixel art shrink best with lossless WebP or a palette PNG; smooth gradients with near-lossless WebP; photographs with
// lossy WebP. Nothing here is slow: it looks at a sample of at most about 100,000 pixels.

import type { Frame } from './frames';

export type ContentKind = 'pixel' | 'flat' | 'gradient' | 'photo';

export interface Content {
  kind: ContentKind;
  /** Different solid colours, counted exactly up to `COLOR_CAP`. */
  colors: number;
  /** Share of neighbouring pixels that are exactly the same colour. */
  flat: number;
  /** Share of neighbouring pixels that differ by at most 3 in every channel. */
  smooth: number;
  /** True when some pixels are partly see-through (soft edges). */
  soft: boolean;
  /** True when some pixels are fully see-through. */
  clear: boolean;
}

export const COLOR_CAP = 4096;

/** Looks at one picture. */
export function analyseContent(rgba: Uint8ClampedArray, width: number, height: number): Content {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 100_000)));
  const seen = new Set<number>();
  let pairs = 0;
  let same = 0;
  let near = 0;
  let soft = false;
  let clear = false;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      const a = rgba[i + 3];
      if (a === 0) {
        clear = true;
        continue;
      }
      if (a < 255) soft = true;
      if (seen.size <= COLOR_CAP) seen.add((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]);
      for (const j of [x + step < width ? i + step * 4 : -1, y + step < height ? i + step * width * 4 : -1]) {
        if (j < 0 || rgba[j + 3] === 0) continue;
        pairs++;
        const d = Math.max(Math.abs(rgba[i] - rgba[j]), Math.abs(rgba[i + 1] - rgba[j + 1]), Math.abs(rgba[i + 2] - rgba[j + 2]));
        if (d === 0) same++;
        if (d <= 3) near++;
      }
    }
  }
  const flat = pairs ? same / pairs : 1;
  const smooth = pairs ? near / pairs : 1;
  const colors = seen.size;
  let kind: ContentKind;
  if (colors <= 64 && flat >= 0.5 && Math.max(width, height) <= 256) kind = 'pixel';
  else if (colors <= 256 && flat >= 0.4) kind = 'flat';
  else if (flat >= 0.75) kind = 'flat';
  else if (smooth >= 0.9 && flat >= 0.3) kind = 'gradient';
  else kind = 'photo';
  return { kind, colors, flat, smooth, soft, clear };
}

const RANK: Record<ContentKind, number> = { pixel: 0, flat: 1, gradient: 2, photo: 3 };

/** A moving picture, judged from up to three frames (the busiest kind wins). */
export function analyseFrames(frames: Pick<Frame, 'rgba'>[], width: number, height: number): Content {
  const picks = [...new Set([0, Math.floor(frames.length / 2), frames.length - 1])].map((i) => frames[i]).filter(Boolean);
  const all = picks.map((f) => analyseContent(f.rgba, width, height));
  return all.reduce((worst, c) => (RANK[c.kind] > RANK[worst.kind] ? c : worst), all[0]);
}
