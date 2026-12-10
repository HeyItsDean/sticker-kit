// Moving pictures as plain frames: every frame is the whole picture at that moment (RGBA) and a time in milliseconds.
// GIFs and animated WebPs both come out the same way here, so every tool after this point works on either.

import { inspectMedia } from '@stickerkit/core';
import { eachFrame as eachGifFrame, readGif } from '../gifedit';
import { parseWebp, frameFile } from './webp';
import { webp } from './webpCodec';

export interface Frame {
  rgba: Uint8ClampedArray;
  /** Milliseconds. */
  delay: number;
}

export interface Animation {
  kind: 'gif' | 'webp';
  width: number;
  height: number;
  count: number;
  /** Total of all frames, in milliseconds. */
  duration: number;
  /** -1 plays once, 0 forever, otherwise the number of repeats after the first play. */
  repeats: number;
  /** True when the pictures are stored losslessly (a lossless WebP), so editing should not lose any. */
  lossless: boolean;
}

/** Looks at a moving picture without decoding it. Null when it is not one Sticker Kit can take apart. */
export function inspectAnimation(bytes: Uint8Array): Animation | null {
  const info = inspectMedia(bytes);
  if (info?.mime === 'image/gif') {
    const gif = readGif(bytes);
    if (!gif) return null;
    return { kind: 'gif', width: gif.width, height: gif.height, count: gif.count, duration: 0, repeats: gif.repeats === null ? -1 : gif.repeats, lossless: false };
  }
  if (info?.mime === 'image/webp') {
    const file = parseWebp(bytes);
    if (!file) return null;
    return {
      kind: 'webp',
      width: file.width,
      height: file.height,
      count: file.frames.length,
      duration: file.frames.reduce((n, f) => n + f.duration, 0),
      repeats: file.animated ? (file.loop === 0 ? 0 : file.loop - 1) : -1,
      lossless: file.frames.every((f) => f.lossless),
    };
  }
  return null;
}

/** Lets a long job give the screen (or the worker's message queue) a turn. */
export const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Mixes `src` onto `canvas` at (x, y). `blend` false replaces what is there. */
function paint(canvas: Uint8ClampedArray, cw: number, src: Uint8ClampedArray, x: number, y: number, w: number, h: number, blend: boolean) {
  for (let row = 0; row < h; row++) {
    let to = ((y + row) * cw + x) * 4;
    let from = row * w * 4;
    for (let col = 0; col < w; col++, to += 4, from += 4) {
      const sa = src[from + 3];
      if (!blend || sa === 255) {
        canvas[to] = src[from];
        canvas[to + 1] = src[from + 1];
        canvas[to + 2] = src[from + 2];
        canvas[to + 3] = sa;
      } else if (sa > 0) {
        const da = canvas[to + 3];
        const out = sa + (da * (255 - sa)) / 255;
        canvas[to] = (src[from] * sa + (canvas[to] * da * (255 - sa)) / 255) / out;
        canvas[to + 1] = (src[from + 1] * sa + (canvas[to + 1] * da * (255 - sa)) / 255) / out;
        canvas[to + 2] = (src[from + 2] * sa + (canvas[to + 2] * da * (255 - sa)) / 255) / out;
        canvas[to + 3] = out;
      }
    }
  }
}

/** Every frame of a GIF or WebP, one at a time, as the whole picture. */
export async function* eachFrameOf(bytes: Uint8Array): AsyncGenerator<Frame & { index: number }> {
  const info = inspectMedia(bytes);
  if (info?.mime === 'image/gif') {
    for (const f of eachGifFrame(bytes)) yield { index: f.index, rgba: f.rgba, delay: f.delay * 10 };
    return;
  }
  const file = parseWebp(bytes);
  if (!file) throw new Error('Not a picture Sticker Kit can take apart');
  const codec = await webp();
  const canvas = new Uint8ClampedArray(file.width * file.height * 4);
  let previous: (typeof file.frames)[number] | null = null;
  for (const [index, frame] of file.frames.entries()) {
    if (previous?.dispose) {
      for (let y = previous.y; y < previous.y + previous.height; y++) canvas.fill(0, (y * file.width + previous.x) * 4, (y * file.width + previous.x + previous.width) * 4);
    }
    const pixels = await codec.decode(frameFile(frame));
    paint(canvas, file.width, pixels.data, frame.x, frame.y, frame.width, frame.height, frame.blend);
    previous = frame;
    yield { index, rgba: canvas.slice(), delay: frame.duration };
  }
}

/**
 * Keeps fewer frames: no more than about `fps` a second, and/or only every `every`th one. A dropped frame's time goes to the
 * one before it, so the pace stays. Frames are picked to land closest to an even beat, not just "at least this far apart".
 */
export function thin(frames: Frame[], fps: number | null, every: number): Frame[] {
  const out: Frame[] = [];
  const gap = fps ? 1000 / fps : 0;
  let clock = 0;
  let nextAt = 0;
  frames.forEach((frame, i) => {
    const keep = i === 0 || (i % Math.max(1, every) === 0 && clock + frame.delay / 2 >= nextAt);
    if (keep) {
      out.push({ rgba: frame.rgba, delay: frame.delay });
      nextAt = Math.max(nextAt + gap, clock + (gap ? 1 : 0));
    } else {
      out[out.length - 1].delay += frame.delay;
    }
    clock += frame.delay;
  });
  return out;
}
