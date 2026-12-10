/// <reference path="../gifenc.d.ts" />
// Making one picture fit under a file size. Nothing here touches the library or the screen, so it runs the same in a
// background worker, on the main thread as a fallback, and in tests (the GIF half needs no browser at all).
//
// Moving pictures give up quality in the order people notice least: colours first, then size, then every other frame.
// Still pictures try a lossless file first, then lossy ones at the best quality that fits, then a smaller picture.

import { inspectMedia } from '@stickerkit/core';
import { eachFrame, encodeGif, readGif, repeatFor, resize, scaledDelay } from '../gifedit';
import type { StillFormat, Target } from './presets';

export type Status = 'done' | 'already' | 'toobig' | 'unsupported';

export interface Outcome {
  status: Status;
  /** The smaller picture. For 'toobig' it is the best try, which is still over the limit. null when there is nothing to use. */
  bytes: Uint8Array | null;
  mime: 'image/gif' | 'image/png' | 'image/webp' | 'image/jpeg' | null;
  width: number;
  height: number;
  before: number;
  after: number;
  /** What was given up, in a few words. */
  detail: string;
}

export interface Control {
  stopped?: () => boolean;
}

/** Longest side the work will shrink to before it gives up. */
export const FLOOR_SIDE = 48;
/** Moving pictures this big in memory are left alone (all frames are held as pixels). */
const MAX_PIXEL_BYTES = 700 * 1024 * 1024;
/** Lossy stills never go below this quality; shrinking the picture is kinder than mush. */
export const MIN_QUALITY = 0.5;

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const check = (control: Control) => {
  if (control.stopped?.()) throw new Error('Stopped');
};

const outcome = (o: Partial<Outcome> & Pick<Outcome, 'status' | 'before'>): Outcome => ({
  bytes: null,
  mime: null,
  width: 0,
  height: 0,
  after: o.bytes?.length ?? o.before,
  detail: '',
  ...o,
});

/** The longest side a picture starts from before any shrinking: the platform's side, or its own. */
export function startSide(width: number, height: number, target: Pick<Target, 'maxSide' | 'square'>): number {
  const longest = Math.max(width, height);
  if (!target.maxSide) return longest;
  return target.square ? target.maxSide : Math.min(longest, target.maxSide);
}

/** True when the picture already meets the target and needs no work. */
export function meetsTarget(width: number, height: number, size: number, target: Target): boolean {
  if (size > target.maxBytes) return false;
  if (target.maxSide && Math.max(width, height) > target.maxSide) return false;
  if (target.square && target.maxSide && (width !== target.maxSide || height !== target.maxSide)) return false;
  return true;
}

/** Longest sides to try, biggest first. */
export function sideLadder(start: number, floor = FLOOR_SIDE): number[] {
  const out: number[] = [];
  for (let side = start; ; side = Math.round(side * 0.85)) {
    out.push(side);
    if (side * 0.85 < floor || out.length > 40) break;
  }
  return out;
}

export interface GifLevel {
  side: number;
  colors: number;
  /** Keeps one frame in this many. */
  skip: number;
}

/** Ways to make a GIF smaller, from the least change to the most. File size goes down along the list, so it can be searched. */
export function gifLevels(start: number, floor = FLOOR_SIDE): GifLevel[] {
  const levels: GifLevel[] = [];
  sideLadder(start, floor).forEach((side, i) => {
    const skip = i < 4 ? 1 : i < 8 ? 2 : 3;
    for (const colors of [256, 128, 64]) levels.push({ side, colors, skip });
  });
  return levels;
}

export const describeGif = (l: GifLevel, width: number, height: number) =>
  `${width} × ${height} px, ${l.colors} colours${l.skip > 1 ? `, every ${l.skip === 2 ? 'other' : `${l.skip}rd`} frame` : ''}`;

interface Frame {
  rgba: Uint8ClampedArray;
  delay: number;
}

/** Where a picture of this size lands on a canvas whose longest side is `side` (square: a side × side canvas). */
function fit(width: number, height: number, side: number, square: boolean): { w: number; h: number; canvas: [number, number] } {
  const scale = square ? side / Math.max(width, height) : Math.min(1, side / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return { w, h, canvas: square ? [side, side] : [w, h] };
}

function place(rgba: Uint8ClampedArray, w: number, h: number, canvas: [number, number]): Uint8ClampedArray {
  if (canvas[0] === w && canvas[1] === h) return rgba;
  const out = new Uint8ClampedArray(canvas[0] * canvas[1] * 4);
  const x0 = Math.floor((canvas[0] - w) / 2);
  const y0 = Math.floor((canvas[1] - h) / 2);
  for (let y = 0; y < h; y++) out.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), ((y0 + y) * canvas[0] + x0) * 4);
  return out;
}

/** Makes a GIF fit. Frames are decoded once and every try starts from them. */
export async function shrinkGif(bytes: Uint8Array, target: Target, control: Control = {}): Promise<Outcome> {
  const before = bytes.length;
  const picture = readGif(bytes);
  if (!picture) return outcome({ status: 'unsupported', before, detail: 'Not a GIF Sticker Kit can read' });
  if (meetsTarget(picture.width, picture.height, before, target)) return outcome({ status: 'already', before, width: picture.width, height: picture.height, detail: 'Already small enough' });
  if (picture.width * picture.height * 4 * picture.count > MAX_PIXEL_BYTES) return outcome({ status: 'unsupported', before, detail: 'Too many frames at this size' });

  const frames: Frame[] = [];
  for (const frame of eachFrame(bytes)) {
    frames.push({ rgba: frame.rgba, delay: frame.delay });
    if (frames.length % 8 === 0) {
      await tick();
      check(control);
    }
  }
  const repeat = repeatFor('keep', picture.repeats);
  const levels = gifLevels(startSide(picture.width, picture.height, target));

  const attempt = async (level: GifLevel) => {
    await tick();
    check(control);
    const { w, h, canvas } = fit(picture.width, picture.height, level.side, target.square);
    const kept: Frame[] = [];
    for (let i = 0; i < frames.length; i += level.skip) {
      // A dropped frame's time is added to the one before it, so the GIF keeps its pace.
      let delay = 0;
      for (let j = i; j < Math.min(frames.length, i + level.skip); j++) delay += scaledDelay(frames[j].delay, 1);
      kept.push({ rgba: place(resize(frames[i].rgba, picture.width, picture.height, w, h), w, h, canvas), delay: Math.min(65535, delay) });
    }
    const out = encodeGif(kept, canvas[0], canvas[1], repeat, level.colors);
    return { out, level, width: canvas[0], height: canvas[1] };
  };
  const done = (r: Awaited<ReturnType<typeof attempt>>, status: Status) =>
    outcome({ status, before, bytes: r.out, mime: 'image/gif', width: r.width, height: r.height, detail: describeGif(r.level, r.width, r.height) });

  // The gentlest change that fits: check both ends, then halve the list.
  const first = await attempt(levels[0]);
  if (first.out.length <= target.maxBytes) return done(first, 'done');
  const last = await attempt(levels[levels.length - 1]);
  if (last.out.length > target.maxBytes) return done(last, 'toobig');
  let best = last;
  let lo = 1;
  let hi = levels.length - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = await attempt(levels[mid]);
    if (r.out.length <= target.maxBytes) {
      best = r;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return done(best, 'done');
}

// ---------------------------------------------------------------------------------------------
// Still pictures. Need OffscreenCanvas, which browsers, workers and WebViews all have.

const MIME = { webp: 'image/webp', png: 'image/png', jpeg: 'image/jpeg' } as const;
const EXT_FORMAT: Record<string, StillFormat> = { png: 'png', webp: 'webp', jpg: 'jpeg' };

async function hasTransparency(bitmap: ImageBitmap): Promise<boolean> {
  const scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

interface Try {
  out: Uint8Array;
  format: StillFormat;
  width: number;
  height: number;
  quality?: number;
}

/** Makes a still picture fit. */
export async function shrinkStill(bytes: Uint8Array, target: Target, control: Control = {}): Promise<Outcome> {
  const before = bytes.length;
  const info = inspectMedia(bytes);
  if (!info) return outcome({ status: 'unsupported', before, detail: 'Not a picture Sticker Kit can read' });
  const allowedNow = target.formats.includes(EXT_FORMAT[info.ext]);
  if (allowedNow && meetsTarget(info.width, info.height, before, target)) return outcome({ status: 'already', before, width: info.width, height: info.height, detail: 'Already small enough' });

  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: info.mime }));
  try {
    const alpha = await hasTransparency(bitmap);
    // Lossless first, then the lossy ones. A picture with see-through parts can't be a JPEG.
    const order = (['png', 'webp', 'jpeg'] as const).filter((f) => target.formats.includes(f) && (f !== 'jpeg' || !alpha));
    if (!order.length) return outcome({ status: 'unsupported', before, detail: 'That platform needs a format that can’t hold see-through areas' });

    const draw = (side: number, opaque: boolean) => {
      const { w, h, canvas: size } = fit(bitmap.width, bitmap.height, side, target.square);
      const canvas = new OffscreenCanvas(size[0], size[1]);
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      if (opaque) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, size[0], size[1]);
      }
      ctx.drawImage(bitmap, Math.floor((size[0] - w) / 2), Math.floor((size[1] - h) / 2), w, h);
      return canvas;
    };
    const encode = async (canvas: OffscreenCanvas, format: StillFormat, quality?: number) => {
      const blob = await canvas.convertToBlob({ type: MIME[format], quality });
      // A browser that can't write this format quietly hands back a PNG.
      return blob.type === MIME[format] ? new Uint8Array(await blob.arrayBuffer()) : null;
    };

    let smallest: Try | null = null;
    const note = (r: Try) => {
      if (!smallest || r.out.length < smallest.out.length) smallest = r;
    };
    const finish = (r: Try, status: Status) =>
      outcome({
        status,
        before,
        bytes: r.out,
        mime: MIME[r.format],
        width: r.width,
        height: r.height,
        detail: `${r.format === 'jpeg' ? 'JPEG' : r.format === 'webp' ? 'WebP' : 'PNG'}${r.quality ? ` ${Math.round(r.quality * 100)}%` : ''}, ${r.width} × ${r.height} px`,
      });

    for (const side of sideLadder(startSide(bitmap.width, bitmap.height, target))) {
      await tick();
      check(control);
      for (const format of order) {
        const canvas = draw(side, format === 'jpeg');
        const at = { format, width: canvas.width, height: canvas.height };
        if (format === 'png') {
          const out = await encode(canvas, 'png');
          if (!out) continue;
          note({ out, ...at });
          if (out.length <= target.maxBytes) return finish({ out, ...at }, 'done');
          continue;
        }
        const low = await encode(canvas, format, MIN_QUALITY);
        if (!low) continue;
        note({ out: low, ...at, quality: MIN_QUALITY });
        if (low.length > target.maxBytes) continue;
        // It fits at the lowest quality, so look for the best quality that still does.
        let best = { out: low, quality: MIN_QUALITY };
        let lo = MIN_QUALITY;
        let hi = 0.95;
        for (let i = 0; i < 5; i++) {
          const q = (lo + hi) / 2;
          const out = await encode(canvas, format, q);
          if (out && out.length <= target.maxBytes) {
            best = { out, quality: q };
            lo = q;
          } else {
            hi = q;
          }
        }
        return finish({ ...best, ...at }, 'done');
      }
    }
    return smallest ? finish(smallest, 'toobig') : outcome({ status: 'unsupported', before, detail: 'This browser can’t write that format' });
  } finally {
    bitmap.close();
  }
}

/** Makes one picture fit, whichever kind it is. */
export async function shrink(bytes: Uint8Array, animated: boolean, target: Target, control: Control = {}): Promise<Outcome> {
  const info = inspectMedia(bytes);
  if (info?.animated || animated) {
    if (info && info.mime !== 'image/gif') return outcome({ status: 'unsupported', before: bytes.length, detail: 'Moving PNG and WebP can’t be shrunk yet' });
    return shrinkGif(bytes, target, control);
  }
  return shrinkStill(bytes, target, control);
}
