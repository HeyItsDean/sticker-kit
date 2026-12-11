/// <reference path="./gifenc.d.ts" />
// Editing a GIF frame by frame: which frames to keep, how fast they play, and how often they repeat. The edit is a small
// recipe saved next to the sticker, and the finished GIF is always built again from the untouched original.
// Everything here works on plain pixel data, so it can be tested without a browser; the screen only draws.

import { GifReader } from 'omggif';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { FULL, type Rect } from './edit';
import { NO_SHAPE, normaliseShape, shaper, type ShapeSpec } from './shapes';
import { GIF_LOOPS, normaliseGifSettings, type GifSettings } from './gif';
import { NEUTRAL_OUTPUT, normaliseOutput, type Output } from './compress/options';

export interface GifEdit extends GifSettings {
  /** First and last frame kept (0 is the first). `to` null means "to the end". */
  from: number;
  to: number | null;
  reverse: boolean;
  /** The part of each frame kept, as fractions of the whole. */
  crop: Rect;
  /** The shape every frame is cut into, after the crop. */
  shape: ShapeSpec;
  /** Longest side in pixels after resizing. null leaves the size alone. */
  maxSide: number | null;
  /** How the finished picture is stored: format, quality, palette, frame rate. Plain means as it is. */
  out: Output;
}

export const NEUTRAL_GIF: GifEdit = { speed: 1, loops: 'keep', from: 0, to: null, reverse: false, crop: FULL, shape: NO_SHAPE, maxSide: null, out: NEUTRAL_OUTPUT };

const finite = (value: unknown, fallback: number, low: number, high: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;

/** An edit read back from storage (possibly an older one that only had speed and repeats). */
export function normaliseGifEdit(raw: unknown): GifEdit {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const crop = (saved.crop && typeof saved.crop === 'object' ? saved.crop : {}) as Record<string, unknown>;
  const x = finite(crop.x, 0, 0, 1);
  const y = finite(crop.y, 0, 0, 1);
  const from = Math.round(finite(saved.from, 0, 0, 100000));
  return {
    ...normaliseGifSettings(saved),
    from,
    to: typeof saved.to === 'number' && saved.to >= from ? Math.round(Math.min(saved.to, 100000)) : null,
    reverse: saved.reverse === true,
    crop: { x, y, w: finite(crop.w, 1, 0.01, 1 - x), h: finite(crop.h, 1, 0.01, 1 - y) },
    shape: normaliseShape(saved.shape),
    maxSide: typeof saved.maxSide === 'number' && saved.maxSide >= 16 ? Math.min(4096, Math.round(saved.maxSide)) : null,
    out: normaliseOutput(saved.out),
  };
}

export const isNeutralGif = (e: GifEdit): boolean => JSON.stringify(e) === JSON.stringify(NEUTRAL_GIF);

/** True when only speed and repeats changed, which can be done on the file itself without touching any picture. */
export const onlyTiming = (e: GifEdit): boolean => JSON.stringify({ ...e, speed: 1, loops: 'keep' }) === JSON.stringify(NEUTRAL_GIF);

/** The first and last frame kept, kept inside the GIF. */
export function keptRange(e: Pick<GifEdit, 'from' | 'to'>, count: number): [number, number] {
  const last = Math.max(0, count - 1);
  const from = Math.min(last, Math.max(0, e.from));
  return [from, Math.min(last, Math.max(from, e.to ?? last))];
}

/** Frame numbers in the order they play. */
export function playOrder(e: GifEdit, count: number): number[] {
  const [from, to] = keptRange(e, count);
  const list = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return e.reverse ? list.reverse() : list;
}

/** A delay in hundredths of a second at this speed. Browsers show under 2 as 10, so it never goes below 2. */
export function scaledDelay(delay: number, speed: number): number {
  const base = delay < 2 ? 10 : delay;
  return Math.min(65535, Math.max(2, Math.round(base / speed)));
}

export interface DecodedFrame {
  /** Whole picture as it looks at this frame, RGBA, width × height. */
  rgba: Uint8ClampedArray;
  /** Hundredths of a second. */
  delay: number;
}

export interface GifPicture {
  width: number;
  height: number;
  count: number;
  /** null: plays once. 0: forever. Otherwise repeats after the first play. */
  repeats: number | null;
}

export function readGif(bytes: Uint8Array): GifPicture | null {
  try {
    const reader = new GifReader(bytes as unknown as number[]);
    const loop = reader.loopCount();
    return { width: reader.width, height: reader.height, count: reader.numFrames(), repeats: loop === null ? null : loop };
  } catch {
    return null;
  }
}

/** Every frame as the whole picture, one at a time, with transparency and the GIF's "clear this area" rules followed. */
export function* eachFrame(bytes: Uint8Array): Generator<DecodedFrame & { index: number }> {
  const reader = new GifReader(bytes as unknown as number[]);
  const { width, height } = reader;
  const canvas = new Uint8ClampedArray(width * height * 4);
  let before: Uint8ClampedArray | null = null;
  let previous: { x: number; y: number; width: number; height: number; disposal: number } | null = null;
  for (let index = 0; index < reader.numFrames(); index++) {
    if (previous) {
      if (previous.disposal === 2) {
        for (let y = previous.y; y < previous.y + previous.height; y++) canvas.fill(0, (y * width + previous.x) * 4, (y * width + previous.x + previous.width) * 4);
      } else if (previous.disposal === 3 && before) {
        canvas.set(before);
      }
    }
    const info = reader.frameInfo(index);
    before = info.disposal === 3 ? canvas.slice() : null;
    reader.decodeAndBlitFrameRGBA(index, canvas);
    previous = info;
    yield { index, rgba: canvas.slice(), delay: info.delay };
  }
}

/** Turns RGBA frames into a GIF. Transparent pixels stay transparent. */
export function encodeGif(frames: { rgba: Uint8ClampedArray; delay: number }[], width: number, height: number, repeat: number, colors = 256): Uint8Array {
  const encoder = GIFEncoder();
  for (const frame of frames) {
    const palette = quantize(frame.rgba, colors, { format: 'rgba4444', oneBitAlpha: true });
    const indexed = applyPalette(frame.rgba, palette, 'rgba4444');
    const clear = palette.findIndex((c) => c.length > 3 && c[3] === 0);
    // The nearest colour to a clear pixel can be a solid one, so every clear pixel is set to the clear entry by hand.
    if (clear >= 0) for (let i = 0; i < indexed.length; i++) if (frame.rgba[i * 4 + 3] < 128) indexed[i] = clear;
    encoder.writeFrame(indexed, width, height, {
      palette,
      delay: frame.delay * 10,
      repeat,
      dispose: 2,
      ...(clear >= 0 && { transparent: true, transparentIndex: clear }),
    });
  }
  encoder.finish();
  return encoder.bytes();
}

/** How many extra plays to write for each repeat choice. -1 is once, 0 forever. */
export function repeatFor(loops: GifEdit['loops'], original: number | null): number {
  if (loops === 'keep') return original === null ? -1 : original;
  if (loops === 'forever') return 0;
  return loops - 1 === 0 ? -1 : loops - 1;
}

export const loopLabel = (loops: GifEdit['loops']) => GIF_LOOPS.find((l) => l.value === loops)?.label ?? 'As made';

/** Cuts a frame down to the crop and scales it to `to`, with plain pixel maths (nearest neighbour is fine for a preview; saves use `resize`). */
export function cropFrame(rgba: Uint8ClampedArray, width: number, height: number, crop: Rect): { rgba: Uint8ClampedArray; width: number; height: number } {
  const x0 = Math.min(width - 1, Math.round(crop.x * width));
  const y0 = Math.min(height - 1, Math.round(crop.y * height));
  const w = Math.max(1, Math.min(width - x0, Math.round(crop.w * width)));
  const h = Math.max(1, Math.min(height - y0, Math.round(crop.h * height)));
  if (w === width && h === height) return { rgba, width, height };
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(rgba.subarray(((y0 + y) * width + x0) * 4, ((y0 + y) * width + x0 + w) * 4), y * w * 4);
  return { rgba: out, width: w, height: h };
}

/** Size after the crop and the longest-side limit. */
export function outputSize(width: number, height: number, edit: Pick<GifEdit, 'crop' | 'maxSide'>): [number, number] {
  const w = Math.max(1, Math.min(width, Math.round(edit.crop.w * width)));
  const h = Math.max(1, Math.min(height, Math.round(edit.crop.h * height)));
  if (!edit.maxSide || Math.max(w, h) <= edit.maxSide) return [w, h];
  const scale = edit.maxSide / Math.max(w, h);
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}

/** Scales RGBA by averaging the source pixels under each new pixel (premultiplied, so edges stay clean). */
export function resize(rgba: Uint8ClampedArray, width: number, height: number, w: number, h: number): Uint8ClampedArray {
  if (w === width && h === height) return rgba;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor((y * height) / h);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor((x * width) / w);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / w));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (sy * width + sx) * 4;
          const al = rgba[i + 3];
          r += rgba[i] * al;
          g += rgba[i + 1] * al;
          b += rgba[i + 2] * al;
          a += al;
          n++;
        }
      }
      const o = (y * w + x) * 4;
      if (a > 0) {
        out[o] = r / a;
        out[o + 1] = g / a;
        out[o + 2] = b / a;
      }
      out[o + 3] = a / n;
    }
  }
  return out;
}

/** The edited GIF, built from the original's bytes. Returns null if the original is not a readable GIF. */
export function renderGif(original: Uint8Array, edit: GifEdit): Uint8Array | null {
  const picture = readGif(original);
  if (!picture) return null;
  const order = playOrder(edit, picture.count);
  const keep = new Set(order);
  const found = new Map<number, DecodedFrame>();
  for (const frame of eachFrame(original)) if (keep.has(frame.index)) found.set(frame.index, { rgba: frame.rgba, delay: frame.delay });
  const [w, h] = outputSize(picture.width, picture.height, edit);
  const shape = shaper(edit.shape, w, h);
  const frames = order.map((index) => {
    const frame = found.get(index)!;
    const cut = cropFrame(frame.rgba, picture.width, picture.height, edit.crop);
    const rgba = resize(cut.rgba, cut.width, cut.height, w, h);
    if (shape) shape(rgba);
    return { rgba, delay: scaledDelay(frame.delay, edit.speed) };
  });
  return encodeGif(frames, w, h, repeatFor(edit.loops, picture.repeats));
}

/** One frame with the crop and size of `edit` applied, as plain pixels. Null if the GIF can't be read or has no such frame. */
export function frameAt(original: Uint8Array, index: number, edit: Pick<GifEdit, 'crop' | 'maxSide'> & Partial<Pick<GifEdit, 'shape'>>): { rgba: Uint8ClampedArray; width: number; height: number } | null {
  const picture = readGif(original);
  if (!picture || index < 0 || index >= picture.count) return null;
  for (const frame of eachFrame(original)) {
    if (frame.index !== index) continue;
    const cut = cropFrame(frame.rgba, picture.width, picture.height, edit.crop);
    const [w, h] = outputSize(picture.width, picture.height, edit);
    const rgba = resize(cut.rgba, cut.width, cut.height, w, h);
    if (edit.shape) shaper(edit.shape, w, h)?.(rgba);
    return { rgba, width: w, height: h };
  }
  return null;
}
