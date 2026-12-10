// Turns frames into a file in the chosen format, and, when a size is wanted, searches for the gentlest settings that fit.

import { resize } from '../gifedit';
import { encodeGifSmall, gifTimes } from './gifout';
import { breathe, thin, type Frame } from './frames';
import type { Output } from './options';
import { encodePng } from './png';
import { optimisePng } from './pngOptimize';
import { encodeWebpMoving, type WebpSettings } from './webpout';

export type Format = 'gif' | 'webp' | 'apng';

export interface Control {
  stopped?: () => boolean;
  progress?: (fraction: number) => void;
  /** A size worked out early from a quick try, before the real one is ready. */
  estimate?: (bytes: number) => void;
  /** Frames (by position) whose finished pixels are wanted back, to measure quality. Only APNG needs asking. */
  sample?: number[];
}

export const check = (c: Control) => {
  if (c.stopped?.()) throw new Error('Stopped');
};

export const MIME = { gif: 'image/gif', webp: 'image/webp', apng: 'image/png' } as const;
export const EXT = { gif: 'gif', webp: 'webp', apng: 'png' } as const;

export interface Picture {
  frames: Frame[];
  width: number;
  height: number;
  /** -1 plays once, 0 forever, otherwise repeats after the first play. */
  repeats: number;
}

export interface Encoded {
  bytes: Uint8Array;
  format: Format;
  width: number;
  height: number;
  frames: number;
  detail: string;
  /** The pixels of the asked-for frames exactly as the file shows them (APNG only; other formats are decoded). */
  shown?: Map<number, Uint8ClampedArray>;
}

/** WebP effort: slow settings only for the file that is kept. */
export type Effort = 'search' | 'final';

function webpSettings(o: Output, repeats: number, effort: Effort, override?: Partial<WebpSettings>): WebpSettings {
  return { lossless: o.lossless, quality: o.quality, nearLossless: o.lossless ? o.nearLossless : 100, effort: effort === 'final' ? 6 : 3, repeats, ...override };
}

export function describe(format: Format, o: Output, width: number, height: number, frames: number, override?: Partial<WebpSettings>): string {
  const parts: string[] = [];
  const lossless = override?.lossless ?? o.lossless;
  const q = override?.quality ?? o.quality;
  const near = override?.nearLossless ?? (o.lossless ? o.nearLossless : 100);
  if (format === 'webp') parts.push(lossless ? (near < 100 ? `WebP near-lossless ${near}` : 'WebP lossless') : `WebP ${q}%${override?.mixed ? ' (mixed)' : ''}`);
  if (format === 'gif') parts.push(`GIF ${o.colors} colours`);
  if (format === 'apng') parts.push(o.lossless ? 'APNG full colour' : `APNG ${o.colors} colours`);
  parts.push(`${width} × ${height} px`);
  if (frames > 1) parts.push(`${frames} frames`);
  return parts.join(', ');
}

/** One try: this format, these settings, exactly these frames. */
export async function encodeAs(format: Format, picture: Picture, o: Output, effort: Effort, control: Control = {}, override?: Partial<WebpSettings>): Promise<Encoded> {
  check(control);
  const { width, height, repeats } = picture;
  const frames = picture.frames;
  let bytes: Uint8Array;
  let shown: Map<number, Uint8ClampedArray> | undefined;
  if (format === 'gif') {
    bytes = encodeGifSmall(gifTimes(frames), width, height, { colors: Math.max(8, Math.min(256, o.colors)), dither: o.dither, smoothing: o.smoothing, repeats, alphaCutoff: o.alphaCutoff });
  } else if (format === 'apng') {
    const want = control.sample;
    if (want) shown = new Map();
    bytes = encodePng(frames, width, height, {
      colors: o.lossless ? 0 : Math.max(8, Math.min(256, o.colors)),
      dither: o.dither,
      smoothing: o.smoothing,
      repeats,
      alphaCutoff: o.alphaCutoff,
      ...(want && { shown: (k: number, rgba: Uint8ClampedArray) => void (want.includes(k) && shown!.set(k, rgba)) }),
    });
    // A lossless pass over the finished file (same pixels, smaller). Only for the kept file, not for every try.
    if (effort === 'final') bytes = await optimisePng(bytes);
  } else {
    bytes = await encodeWebpMoving(frames, width, height, webpSettings(o, repeats, effort, override), control.stopped);
  }
  return { bytes, format, width, height, frames: frames.length, detail: describe(format, o, width, height, frames.length, override), shown };
}

export interface Fit {
  maxBytes: number;
  /** Longest side to start from, or null for the picture's own. */
  maxSide: number | null;
  /** A square canvas of exactly maxSide, with the picture centred. */
  square: boolean;
  /** A picture smaller than maxSide is made bigger to reach it. */
  grow?: boolean;
  /** The smallest longest-side it may shrink to. */
  floor?: number;
}

/** Longest sides to try, each 15% smaller than the one before. */
export function sides(start: number, floor: number): number[] {
  const out: number[] = [];
  for (let side = start; ; side = Math.round(side * 0.85)) {
    out.push(side);
    if (side * 0.85 < floor || out.length > 40) break;
  }
  return out;
}

function place(rgba: Uint8ClampedArray, w: number, h: number, canvas: [number, number]): Uint8ClampedArray {
  if (canvas[0] === w && canvas[1] === h) return rgba;
  const out = new Uint8ClampedArray(canvas[0] * canvas[1] * 4);
  const x0 = Math.floor((canvas[0] - w) / 2);
  const y0 = Math.floor((canvas[1] - h) / 2);
  for (let y = 0; y < h; y++) out.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * canvas[0] + x0) * 4);
  return out;
}

/** The picture at a smaller (or square-canvas) size. */
export function scaled(picture: Picture, side: number, square: boolean, grow = false): Picture {
  const longest = Math.max(picture.width, picture.height);
  const scale = square || grow ? side / longest : Math.min(1, side / longest);
  const w = Math.max(1, Math.round(picture.width * scale));
  const h = Math.max(1, Math.round(picture.height * scale));
  const canvas: [number, number] = square ? [side, side] : [w, h];
  if (w === picture.width && h === picture.height && !square) return picture;
  return { ...picture, width: canvas[0], height: canvas[1], frames: picture.frames.map((f) => ({ delay: f.delay, rgba: place(resize(f.rgba, picture.width, picture.height, w, h), w, h, canvas) })) };
}

interface Rung {
  side: number;
  /** 0 is as the person chose; each step is a little rougher. */
  step: number;
  every: number;
  fps: number | null;
}

interface Roughness {
  label: string;
  patch: Partial<Output>;
  webp?: Partial<WebpSettings>;
}

/** Each way of storing the pictures a bit more roughly than the person chose, gentlest first. */
export function roughness(format: Format, o: Output): Roughness[] {
  const steps: Roughness[] = [{ label: '', patch: {} }];
  if (format === 'webp') {
    if (o.lossless) {
      for (const nl of [80, 60, 40]) steps.push({ label: 'near-lossless', patch: {}, webp: { nearLossless: nl } });
      for (const q of [70, 55, 40]) steps.push({ label: 'lossy', patch: {}, webp: { lossless: false, quality: q } });
    } else {
      for (const q of [90, 80, 70, 60, 50, 40, 30]) if (q < o.quality) steps.push({ label: '', patch: { quality: q } });
    }
  } else if (format === 'apng' && o.lossless) {
    for (const c of [256, 128, 64, 32]) steps.push({ label: 'palette', patch: { lossless: false, colors: c } });
  } else {
    for (const c of [256, 192, 128, 96, 64, 48, 32, 16]) if (c < o.colors) steps.push({ label: '', patch: { colors: c, smoothing: Math.max(o.smoothing, c <= 96 ? 5 : 3) } });
  }
  return steps;
}

/**
 * Finds the gentlest combination that fits under `fit.maxBytes`: first the settings get a little rougher, then frames
 * are thinned, then the picture gets smaller. Sizes fall along that list, so it can be searched in a handful of tries.
 */
export async function fitInto(picture: Picture, format: Format, o: Output, fit: Fit, control: Control = {}): Promise<{ result: Encoded; fits: boolean }> {
  const longest = Math.max(picture.width, picture.height);
  const start = fit.maxSide ? (fit.square || fit.grow ? fit.maxSide : Math.min(longest, fit.maxSide)) : longest;
  const ladder = sides(start, fit.floor ?? 48);
  const rough = roughness(format, o);
  const rungs: { rung: Rung; r: Roughness }[] = [];
  ladder.forEach((side, i) => {
    const every = i < 3 ? 1 : i < 6 ? 2 : 3;
    const fps = i < 3 ? o.fps : Math.min(o.fps ?? 30, i < 6 ? 15 : 10);
    for (const r of rough) rungs.push({ rung: { side, step: 0, every: Math.max(every, o.every), fps }, r });
  });

  const cache = new Map<number, Picture>();
  const at = (side: number) => {
    let p = cache.get(side);
    if (!p) {
      p = scaled(picture, side, fit.square, fit.grow);
      cache.set(side, p);
    }
    return p;
  };
  const attempt = async (index: number, effort: Effort): Promise<Encoded> => {
    await breathe();
    check(control);
    const { rung, r } = rungs[index];
    const base = at(rung.side);
    const frames = rung.every > 1 || rung.fps ? thin(base.frames, rung.fps, rung.every) : base.frames;
    const out = { ...o, ...r.patch };
    return encodeAs(format, { ...base, frames }, out, effort, control, r.webp);
  };

  // WebP has a slower, smaller setting worth running once the level is chosen, and APNG gets a lossless pass.
  const finish = async (index: number, searched: Encoded): Promise<Encoded> => {
    if (format === 'apng') return { ...searched, bytes: await optimisePng(searched.bytes) };
    if (format !== 'webp') return searched;
    const slow = await attempt(index, 'final');
    return slow.bytes.length <= searched.bytes.length ? slow : searched;
  };
  const first = await attempt(0, 'search');
  if (first.bytes.length <= fit.maxBytes) return { result: await finish(0, first), fits: true };
  const lastIndex = rungs.length - 1;
  const last = await attempt(lastIndex, 'search');
  if (last.bytes.length > fit.maxBytes) return { result: last, fits: false };
  let lo = 1;
  let hi = lastIndex - 1;
  let best = lastIndex;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    control.progress?.(Math.min(0.9, 0.2 + (1 - (hi - lo) / lastIndex) * 0.7));
    const r = await attempt(mid, 'search');
    if (r.bytes.length <= fit.maxBytes) {
      best = mid;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  return { result: await finish(best, await attempt(best, 'search')), fits: true };
}
