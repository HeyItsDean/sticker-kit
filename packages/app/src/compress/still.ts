// Still pictures: the same choices as moving ones (format, quality, palette) plus a search for the gentlest settings that
// fit under a size. PNG and WebP are written here; JPEG uses the browser's own encoder, because JPEG is the one format
// every browser can write well.

import { resize } from '../gifedit';
import { sides } from './encode';
import { encodePng } from './png';
import type { Dither } from './palette';
import { encodeWebpStill } from './webpout';
import { breathe } from './frames';

export type StillFormat = 'png' | 'webp' | 'jpeg';

export interface StillOut {
  format: 'keep' | StillFormat;
  lossless: boolean;
  /** WebP and JPEG, 1 to 100. */
  quality: number;
  /** PNG: 0 keeps every colour, otherwise a palette of this many. */
  colors: number;
  dither: Dither;
  targetBytes: number | null;
}

export const NEUTRAL_STILL: StillOut = { format: 'keep', lossless: false, quality: 85, colors: 0, dither: 'none', targetBytes: null };

export const STILL_PRESETS: { id: string; label: string; note: string; set: Partial<StillOut> }[] = [
  { id: 'original', label: 'Original', note: 'Nothing extra.', set: { lossless: false, quality: 85, colors: 0, dither: 'none' } },
  { id: 'balanced', label: 'Balanced', note: 'Looks the same, much smaller.', set: { lossless: false, quality: 80, colors: 256, dither: 'diffuse' } },
  { id: 'small', label: 'Small', note: 'Fine for chat.', set: { lossless: false, quality: 60, colors: 96, dither: 'ordered' } },
  { id: 'tiny', label: 'Tiny', note: 'Smallest. Softer.', set: { lossless: false, quality: 40, colors: 32, dither: 'ordered' } },
];

export interface Pixels {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface StillResult {
  bytes: Uint8Array;
  format: StillFormat;
  mime: 'image/png' | 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  detail: string;
}

const MIME = { png: 'image/png', webp: 'image/webp', jpeg: 'image/jpeg' } as const;
export const hasAlpha = (rgba: Uint8ClampedArray) => {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 250) return true;
  return false;
};

async function jpeg(p: Pixels, quality: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(p.width, p.height);
  const ctx = canvas.getContext('2d')!;
  // JPEG has no see-through, so the picture goes on white.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, p.width, p.height);
  const layer = new OffscreenCanvas(p.width, p.height);
  layer.getContext('2d')!.putImageData(new ImageData(p.rgba as Uint8ClampedArray<ArrayBuffer>, p.width, p.height), 0, 0);
  ctx.drawImage(layer, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: quality / 100 });
  return new Uint8Array(await blob.arrayBuffer());
}

/** One try, with exactly these settings. */
export async function encodeStill(p: Pixels, o: StillOut, format: StillFormat, effort: 'search' | 'final' = 'final'): Promise<StillResult> {
  const { width, height } = p;
  let bytes: Uint8Array;
  let detail: string;
  if (format === 'png') {
    bytes = encodePng([{ rgba: p.rgba, delay: 0 }], width, height, { colors: o.colors, dither: o.dither, smoothing: 0, repeats: 0 });
    detail = o.colors ? `PNG ${o.colors} colours` : 'PNG';
  } else if (format === 'webp') {
    bytes = await encodeWebpStill(p.rgba, width, height, { lossless: o.lossless, quality: o.quality, nearLossless: 100, effort: effort === 'final' ? 6 : 3, repeats: 0 });
    detail = o.lossless ? 'WebP lossless' : `WebP ${o.quality}%`;
  } else {
    bytes = await jpeg(p, o.quality);
    detail = `JPEG ${o.quality}%`;
  }
  return { bytes, format, mime: MIME[format], width, height, detail: `${detail}, ${width} × ${height} px` };
}

export const scaleStill = (p: Pixels, side: number, square: boolean, grow = false): Pixels => {
  const longest = Math.max(p.width, p.height);
  const scale = square || grow ? side / longest : Math.min(1, side / longest);
  const w = Math.max(1, Math.round(p.width * scale));
  const h = Math.max(1, Math.round(p.height * scale));
  const canvas: [number, number] = square ? [side, side] : [w, h];
  if (w === p.width && h === p.height && !square) return p;
  const small = resize(p.rgba, p.width, p.height, w, h);
  if (canvas[0] === w && canvas[1] === h) return { rgba: small, width: w, height: h };
  const out = new Uint8ClampedArray(canvas[0] * canvas[1] * 4);
  const x0 = Math.floor((canvas[0] - w) / 2);
  const y0 = Math.floor((canvas[1] - h) / 2);
  for (let y = 0; y < h; y++) out.set(small.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * canvas[0] + x0) * 4);
  return { rgba: out, width: canvas[0], height: canvas[1] };
};

export interface StillFit {
  maxBytes: number;
  maxSide: number | null;
  square: boolean;
  /** A picture smaller than maxSide is made bigger to reach it. */
  grow?: boolean;
  formats: StillFormat[];
  floor?: number;
}

/**
 * The gentlest way to get under a size. At each picture size the formats are tried from the least loss to the most:
 * lossless PNG and WebP, then palette PNG, then lossy WebP and JPEG at the best quality that fits. Then the picture shrinks.
 */
export async function fitStill(p: Pixels, o: StillOut, fit: StillFit, stopped?: () => boolean): Promise<{ result: StillResult; fits: boolean } | null> {
  const alpha = hasAlpha(p.rgba);
  const formats = fit.formats.filter((f) => f !== 'jpeg' || !alpha);
  if (!formats.length) return null;
  const longest = Math.max(p.width, p.height);
  const start = fit.maxSide ? (fit.square || fit.grow ? fit.maxSide : Math.min(longest, fit.maxSide)) : longest;
  let smallest: StillResult | null = null;
  const note = (r: StillResult) => {
    if (!smallest || r.bytes.length < smallest.bytes.length) smallest = r;
    return r.bytes.length <= fit.maxBytes;
  };
  for (const side of sides(start, fit.floor ?? 48)) {
    await breathe();
    if (stopped?.()) throw new Error('Stopped');
    const q = scaleStill(p, side, fit.square, fit.grow);
    if (formats.includes('png')) {
      const full = await encodeStill(q, { ...o, colors: 0 }, 'png', 'search');
      if (note(full)) return { result: full, fits: true };
    }
    if (formats.includes('webp')) {
      const lossless = await encodeStill(q, { ...o, lossless: true }, 'webp', 'search');
      if (note(lossless)) return { result: lossless, fits: true };
    }
    if (formats.includes('png')) {
      for (const colors of [256, 128, 64, 32]) {
        const r = await encodeStill(q, { ...o, colors, dither: o.dither === 'none' ? 'ordered' : o.dither }, 'png', 'search');
        if (note(r)) return { result: r, fits: true };
      }
    }
    for (const format of ['webp', 'jpeg'] as const) {
      if (!formats.includes(format)) continue;
      const lowest = await encodeStill(q, { ...o, lossless: false, quality: 40 }, format, 'search');
      note(lowest);
      if (lowest.bytes.length > fit.maxBytes) continue;
      // It fits at the lowest quality, so look for the best quality that still does.
      let best = lowest;
      let lo = 40;
      let hi = 96;
      for (let i = 0; i < 5; i++) {
        const mid = Math.round((lo + hi) / 2);
        const r = await encodeStill(q, { ...o, lossless: false, quality: mid }, format, 'search');
        if (r.bytes.length <= fit.maxBytes) {
          best = r;
          lo = mid;
        } else hi = mid;
      }
      return { result: best, fits: true };
    }
  }
  return smallest ? { result: smallest, fits: false } : null;
}
