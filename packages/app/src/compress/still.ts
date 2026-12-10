// Still pictures: the same choices as moving ones (format, quality, palette) plus a search for the gentlest settings that
// fit under a size. PNG and WebP are written here; JPEG uses the browser's own encoder, because JPEG is the one format
// every browser can write well.

import { resize } from '../gifedit';
import { analyseContent, type Content } from './analyze';
import { avif } from './avifCodec';
import { sides } from './encode';
import { compare, type Quality } from './measure';
import { encodePng } from './png';
import { optimisePng } from './pngOptimize';
import type { Dither } from './palette';
import { encodeWebpStill, type WebpSettings } from './webpout';
import { breathe } from './frames';
import { webp } from './webpCodec';

export type StillFormat = 'png' | 'webp' | 'jpeg';

export interface StillOut {
  format: 'keep' | StillFormat;
  lossless: boolean;
  /** WebP and JPEG, 1 to 100. */
  quality: number;
  /** Lossless WebP only: 100 keeps every pixel, lower allows tiny changes for a smaller file. */
  nearLossless: number;
  /** PNG: 0 keeps every colour, otherwise a palette of this many. */
  colors: number;
  dither: Dither;
  targetBytes: number | null;
}

export const NEUTRAL_STILL: StillOut = { format: 'keep', lossless: false, quality: 85, nearLossless: 100, colors: 0, dither: 'none', targetBytes: null };

export const STILL_PRESETS: { id: string; label: string; note: string; set: Partial<StillOut> }[] = [
  { id: 'original', label: 'Original', note: 'Nothing extra.', set: { lossless: false, nearLossless: 100, quality: 85, colors: 0, dither: 'none' } },
  { id: 'balanced', label: 'Balanced', note: 'Looks the same, much smaller.', set: { lossless: false, nearLossless: 100, quality: 80, colors: 256, dither: 'diffuse' } },
  { id: 'small', label: 'Small', note: 'Fine for chat.', set: { lossless: false, nearLossless: 100, quality: 60, colors: 96, dither: 'ordered' } },
  { id: 'tiny', label: 'Tiny', note: 'Smallest. Softer.', set: { lossless: false, nearLossless: 100, quality: 40, colors: 32, dither: 'ordered' } },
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
  /** How close the file looks to the picture it was made from, when that was measured. */
  quality?: Quality | null;
  /** The size a quick first try gave, before the final one. */
  estimate?: number;
  /** What the picture is made of. */
  content?: Content['kind'];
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

export interface Hints {
  hint?: WebpSettings['hint'];
}

/** What the last PNG try looked like on screen, so a palette's cost to the picture can be measured without decoding. */
const shownBy = new WeakMap<StillResult, Uint8ClampedArray>();

/** One try, with exactly these settings. The slow lossless pass over a PNG only runs for the kept file ('final'). */
export async function encodeStill(p: Pixels, o: StillOut, format: StillFormat, effort: 'search' | 'final' = 'final', hints: Hints = {}): Promise<StillResult> {
  const { width, height } = p;
  let bytes: Uint8Array;
  let detail: string;
  let shown: Uint8ClampedArray | undefined;
  if (format === 'png') {
    bytes = encodePng([{ rgba: p.rgba, delay: 0 }], width, height, { colors: o.colors, dither: o.dither, smoothing: 0, repeats: 0, ...(o.colors ? { shown: (_k: number, rgba: Uint8ClampedArray) => void (shown = rgba) } : {}) });
    if (effort === 'final') bytes = await optimisePng(bytes);
    detail = o.colors ? `PNG ${o.colors} colours` : 'PNG';
  } else if (format === 'webp') {
    const near = o.lossless ? o.nearLossless : 100;
    bytes = await encodeWebpStill(p.rgba, width, height, { lossless: o.lossless, quality: o.quality, nearLossless: near, effort: effort === 'final' ? 6 : 3, repeats: 0, hint: hints.hint });
    detail = o.lossless ? (near < 100 ? `WebP near-lossless ${near}` : 'WebP lossless') : `WebP ${o.quality}%`;
  } else {
    bytes = await jpeg(p, o.quality);
    detail = `JPEG ${o.quality}%`;
  }
  const result: StillResult = { bytes, format, mime: MIME[format], width, height, detail: `${detail}, ${width} × ${height} px` };
  if (shown) shownBy.set(result, shown);
  return result;
}

/** The finished file's pixels, when they can be read back here. */
async function readBack(r: StillResult): Promise<Uint8ClampedArray | null> {
  if (r.format === 'webp') return (await (await webp()).decode(r.bytes)).data;
  if (r.format === 'png') return shownBy.get(r) ?? null;
  return decodeWithBrowser(r.bytes, r.mime);
}

async function decodeWithBrowser(bytes: Uint8Array, mime: string): Promise<Uint8ClampedArray | null> {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }));
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    bitmap.close();
    return data;
  } catch {
    return null;
  }
}

/** Reference pixels at the finished file's size. */
const referenceFor = (p: Pixels, width: number, height: number) => (p.width === width && p.height === height ? p.rgba : resize(p.rgba, p.width, p.height, width, height));

/** How close a finished still is to `p`. Lossless files are identical without looking. Null when it can't be read back. */
export async function measureStill(p: Pixels, r: { format: string; width: number; height: number; detail: string; bytes: Uint8Array }, back?: Uint8ClampedArray | null): Promise<Quality | null> {
  const lossless = /lossless/.test(r.detail) && !/near/.test(r.detail);
  if (lossless || (r.format === 'png' && !/colours/.test(r.detail))) return { ssim: 1, psnr: Infinity };
  if (!back) return null;
  try {
    return compare(referenceFor(p, r.width, r.height), back, r.width, r.height);
  } catch {
    return null;
  }
}

/** Adds the quality score to a finished still. */
export async function withQuality(p: Pixels, r: StillResult): Promise<StillResult> {
  const lossless = /lossless/.test(r.detail) && !/near/.test(r.detail);
  const back = lossless ? null : await readBack(r);
  shownBy.delete(r);
  return { ...r, quality: await measureStill(p, r, back) };
}

/** A still as AVIF, for the web. Not something chat apps take, so it is an extra, never the stored picture. */
export interface AvifResult {
  bytes: Uint8Array;
  width: number;
  height: number;
  detail: string;
  quality: Quality | null;
}

export async function encodeAvif(p: Pixels, quality: number, content?: Content['kind']): Promise<AvifResult> {
  const encode = await avif();
  // AVIF's scale runs lower than WebP's for the same look, so the shared slider is eased down.
  const q = Math.max(1, Math.min(100, Math.round(quality * 0.75)));
  const bytes = await encode(p.rgba, p.width, p.height, { quality: q, speed: 6, subsample: content === 'photo' ? 1 : 3 });
  const back = await decodeWithBrowser(bytes, 'image/avif');
  const result = { bytes, width: p.width, height: p.height, detail: `AVIF ${q}%, ${p.width} × ${p.height} px` };
  return { ...result, quality: back ? await measureStill(p, { format: 'avif', ...result }, back) : null };
}

/**
 * "Best fit": what the picture is decides which ways of storing it are tried, and the smallest wins. Flat artwork: a palette
 * PNG (when it has 256 colours or fewer, so nothing changes) and lossless WebP. Gradients: near-lossless WebP too. Photographs:
 * lossy WebP only. A lossy try always uses the quality that was asked for, so the choice never quietly looks worse.
 */
export async function encodeBest(p: Pixels, o: StillOut, estimate?: (bytes: number) => void): Promise<StillResult> {
  const content = analyseContent(p.rgba, p.width, p.height);
  const tries: (() => Promise<StillResult>)[] = [];
  const webpTry = (lossless: boolean, near: number, hint: WebpSettings['hint'], effort: 'search' | 'final') =>
    encodeStill(p, { ...o, lossless, nearLossless: near }, 'webp', effort, { hint });
  const plan = (effort: 'search' | 'final') => {
    tries.length = 0;
    const flat = content.kind === 'flat' || content.kind === 'pixel';
    // A PNG with every colour: stored as an exact palette when there are 256 or fewer, so it is never lossy.
    if (flat) tries.push(() => encodeStill(p, { ...o, colors: 0 }, 'png', effort));
    if (o.lossless || content.kind !== 'photo') tries.push(() => webpTry(true, o.lossless ? o.nearLossless : 100, flat ? 'graph' : 'default', effort));
    if (!o.lossless && content.kind === 'gradient') tries.push(() => webpTry(true, 60, 'default', effort));
    if (!o.lossless) tries.push(() => webpTry(false, 100, content.kind === 'photo' ? 'photo' : 'default', effort));
    // PNG and JPEG are the other two the app writes for photographs; WebP almost always beats both, so they stay out.
  };
  plan('search');
  const quick: StillResult[] = [];
  for (const t of tries) {
    quick.push(await t());
    await breathe();
  }
  const best = quick.reduce((a, b) => (b.bytes.length < a.bytes.length ? b : a));
  estimate?.(best.bytes.length);
  // The kept one is made again with the slow, small settings.
  const index = quick.indexOf(best);
  plan('final');
  const final = await tries[index]();
  const chosen = final.bytes.length <= best.bytes.length ? final : best;
  chosen.content = content.kind;
  return chosen;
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
  const content = analyseContent(p.rgba, p.width, p.height);
  const flat = content.kind === 'flat' || content.kind === 'pixel';
  const longest = Math.max(p.width, p.height);
  const start = fit.maxSide ? (fit.square || fit.grow ? fit.maxSide : Math.min(longest, fit.maxSide)) : longest;
  let smallest: StillResult | null = null;
  const note = (r: StillResult) => {
    if (!smallest || r.bytes.length < smallest.bytes.length) smallest = r;
    return r.bytes.length <= fit.maxBytes;
  };
  /** The slow, small settings for the file that is kept. */
  const polish = async (r: StillResult, q: Pixels): Promise<StillResult> => {
    if (r.format === 'png') return { ...r, bytes: await optimisePng(r.bytes) };
    if (r.format === 'webp') {
      const slow = await encodeStill(q, { ...o, lossless: /lossless/.test(r.detail), nearLossless: Number(/near-lossless (\d+)/.exec(r.detail)?.[1] ?? 100), quality: Number(/WebP (\d+)%/.exec(r.detail)?.[1] ?? o.quality) }, 'webp', 'final', { hint: flat ? 'graph' : 'default' });
      return slow.bytes.length <= r.bytes.length ? slow : r;
    }
    return r;
  };
  for (const side of sides(start, fit.floor ?? 48)) {
    await breathe();
    if (stopped?.()) throw new Error('Stopped');
    const q = scaleStill(p, side, fit.square, fit.grow);
    const fits = async (r: StillResult) => ({ result: await polish(r, q), fits: true });
    // Nothing is lost by these: a palette that holds every colour, a plain PNG, lossless WebP.
    if (formats.includes('png') && content.kind !== 'photo') {
      const full = await encodeStill(q, { ...o, colors: 0 }, 'png', 'search');
      if (note(full)) return fits(full);
    }
    if (formats.includes('webp')) {
      const lossless = await encodeStill(q, { ...o, lossless: true, nearLossless: 100 }, 'webp', 'search', { hint: flat ? 'graph' : 'default' });
      if (note(lossless)) return fits(lossless);
      // Tiny changes to the pixels, invisible at normal size (cwebp -near_lossless).
      for (const near of [80, 60, 40]) {
        const r = await encodeStill(q, { ...o, lossless: true, nearLossless: near }, 'webp', 'search', { hint: flat ? 'graph' : 'default' });
        if (note(r)) return fits(r);
      }
    }
    if (formats.includes('png')) {
      for (const colors of [256, 128, 64, 32]) {
        const r = await encodeStill(q, { ...o, colors, dither: o.dither === 'none' ? 'ordered' : o.dither }, 'png', 'search');
        if (note(r)) return fits(r);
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
      return fits(best);
    }
  }
  return smallest ? { result: smallest, fits: false } : null;
}
