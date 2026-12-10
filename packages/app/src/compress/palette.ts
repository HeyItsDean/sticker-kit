/// <reference path="../gifenc.d.ts" />
// Turning full colour pictures into a small palette: the same idea as pngquant (pick the colours that matter, then map
// every pixel onto them) with optional dithering to hide the banding. Used for GIF, APNG and palette PNG.

import { quantize } from 'gifenc';
import type { Frame } from './frames';

export type Dither = 'none' | 'ordered' | 'diffuse';

/** Index 0 is always the "clear" entry. The real colours start at 1. */
export interface Palette {
  /** [r, g, b] for each entry, index 0 included (it is black and never drawn). */
  colors: number[][];
  lookup: Int16Array;
  /** Set when the picture has no more colours than the palette holds, so every pixel can map to its own colour exactly. */
  exact?: Map<number, number>;
  /** Pixels with less opacity than this (1 to 255) become see-through. */
  cutoff: number;
}

export const DEFAULT_CUTOFF = 128;

export const CLEAR = 0;

/** A palette of up to `size` real colours chosen from a sample of all the frames' solid pixels. */
export function buildPalette(frames: Pick<Frame, 'rgba'>[], size: number, cutoff = DEFAULT_CUTOFF): Palette {
  const total = frames.reduce((n, f) => n + f.rgba.length / 4, 0);
  const stride = Math.max(1, Math.floor(total / 300_000));
  const sample = new Uint8Array(Math.ceil(total / stride) * 4 + 4);
  let at = 0;
  let seen = 0;
  for (const { rgba } of frames) {
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] < cutoff) continue;
      if (seen++ % stride) continue;
      sample[at++] = rgba[i];
      sample[at++] = rgba[i + 1];
      sample[at++] = rgba[i + 2];
      sample[at++] = 255;
    }
  }
  // A picture with no more colours than the palette holds keeps every one of them exactly (flat artwork, pixel art).
  // Only a full look at the pixels can say so: the sample above may skip a rare colour.
  const exact = exactColors(frames, Math.max(2, Math.min(255, size)), cutoff);
  if (exact) {
    const colors = [[0, 0, 0], ...exact.map((c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255])];
    return { colors, lookup: new Int16Array(1 << 18).fill(-1), exact: new Map(exact.map((c, i) => [c, i + 1])), cutoff };
  }
  // Choosing colours gets slow when there are tens of thousands of different ones (photos, noise), so those are
  // grouped more coarsely first. Artwork with few colours keeps the finer grouping.
  const seenBins = new Uint8Array(1 << 16);
  let bins = 0;
  for (let i = 0; i < at; i += 4) {
    const bin = ((sample[i] >> 3) << 11) | ((sample[i + 1] >> 2) << 5) | (sample[i + 2] >> 3);
    if (!seenBins[bin]) {
      seenBins[bin] = 1;
      bins++;
    }
  }
  const real = at >= 4 ? quantize(sample.subarray(0, at), Math.max(2, Math.min(255, size)), { format: bins > 5000 ? 'rgb444' : 'rgb565' }).map((c) => [c[0], c[1], c[2]]) : [[0, 0, 0]];
  return { colors: [[0, 0, 0], ...real], lookup: new Int16Array(1 << 18).fill(-1), cutoff };
}

/** The distinct solid colours (as 0xRRGGBB), or null as soon as there are more than `limit`. */
export function exactColors(frames: Pick<Frame, 'rgba'>[], limit: number, cutoff = DEFAULT_CUTOFF): number[] | null {
  const seen = new Set<number>();
  for (const { rgba } of frames) {
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] < cutoff) continue;
      seen.add((rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]);
      if (seen.size > limit) return null;
    }
  }
  return [...seen];
}

function nearest(p: Palette, r: number, g: number, b: number): number {
  if (p.exact && r >= 0 && r <= 255 && g >= 0 && g <= 255 && b >= 0 && b <= 255) {
    const hit = p.exact.get((r << 16) | (g << 8) | b);
    if (hit !== undefined) return hit;
  }
  r = r < 0 ? 0 : r > 255 ? 255 : r;
  g = g < 0 ? 0 : g > 255 ? 255 : g;
  b = b < 0 ? 0 : b > 255 ? 255 : b;
  const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
  const hit = p.lookup[key];
  if (hit >= 0) return hit;
  let best = 1;
  let bestD = Infinity;
  for (let i = 1; i < p.colors.length; i++) {
    const c = p.colors[i];
    // Green counts for more because eyes are most sensitive to it.
    const d = (c[0] - r) ** 2 * 2 + (c[1] - g) ** 2 * 4 + (c[2] - b) ** 2 * 3;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  p.lookup[key] = best;
  return best;
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Every pixel as an index into the palette. Pixels that are mostly see-through become CLEAR. */
export function applyColors(rgba: Uint8ClampedArray, width: number, height: number, palette: Palette, dither: Dither): Uint8Array {
  const out = new Uint8Array(width * height);
  const n = palette.colors.length - 1;
  if (dither === 'diffuse') {
    let row = new Float32Array((width + 2) * 3);
    let next = new Float32Array((width + 2) * 3);
    for (let y = 0; y < height; y++) {
      next.fill(0);
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const e = (x + 1) * 3;
        if (rgba[i * 4 + 3] < palette.cutoff) {
          out[i] = CLEAR;
          continue;
        }
        const r = rgba[i * 4] + row[e];
        const g = rgba[i * 4 + 1] + row[e + 1];
        const b = rgba[i * 4 + 2] + row[e + 2];
        const k = nearest(palette, Math.round(r), Math.round(g), Math.round(b));
        out[i] = k;
        const c = palette.colors[k];
        const er = (r - c[0]) * 0.85;
        const eg = (g - c[1]) * 0.85;
        const eb = (b - c[2]) * 0.85;
        // Floyd–Steinberg: the error goes right (7/16) and to the three pixels below (3, 5, 1 sixteenths).
        row[e + 3] += (er * 7) / 16;
        row[e + 4] += (eg * 7) / 16;
        row[e + 5] += (eb * 7) / 16;
        next[e - 3] += (er * 3) / 16;
        next[e - 2] += (eg * 3) / 16;
        next[e - 1] += (eb * 3) / 16;
        next[e] += (er * 5) / 16;
        next[e + 1] += (eg * 5) / 16;
        next[e + 2] += (eb * 5) / 16;
        next[e + 3] += er / 16;
        next[e + 4] += eg / 16;
        next[e + 5] += eb / 16;
      }
      [row, next] = [next, row];
    }
    return out;
  }
  const spread = dither === 'ordered' ? 255 / Math.cbrt(Math.max(2, n)) / 2 : 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (rgba[i * 4 + 3] < palette.cutoff) {
        out[i] = CLEAR;
        continue;
      }
      const t = spread ? (BAYER[(y & 3) * 4 + (x & 3)] / 16 - 0.47) * spread : 0;
      out[i] = nearest(palette, rgba[i * 4] + t, rgba[i * 4 + 1] + t, rgba[i * 4 + 2] + t);
    }
  }
  return out;
}

/** The colours as a flat [r, g, b, …] table of exactly `2^bits` entries, as GIF and PNG want it. */
export const flatten = (palette: Palette): number[][] => palette.colors;
