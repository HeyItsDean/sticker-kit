// Making one picture fit under a file size. Nothing here touches the library or the screen, so it runs the same in a
// background worker, on the main thread as a fallback, and in tests.
//
// Moving pictures give up quality in the order people notice least: colours and quality first, then every other frame,
// then size. Still pictures try lossless files first, then a palette, then lossy ones at the best quality that fits, then
// a smaller picture. The encoders themselves live in ../compress.

import { inspectMedia } from '@stickerkit/core';
import { fitInto, sides, type Format } from '../compress/encode';
import { analyseFrames } from '../compress/analyze';
import { breathe, eachFrameOf, inspectAnimation, thin, type Frame } from '../compress/frames';
import { probe } from '../platforms/probe';
import { applyLimits, loopAccepted, repeatsForPlays } from './limits';
import { defaultsFor, resolve, untouched } from '../compress/pipeline';
import { NEUTRAL_OUTPUT, type Output } from '../compress/options';
import { fitStill, NEUTRAL_STILL, type StillFormat as OutFormat, type StillOut } from '../compress/still';
import type { Target } from './presets';
import { shrinkWebm } from './webm';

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

/** How moving and still pictures are stored when they are squeezed. */
export interface Choices {
  moving: Output;
  still: StillOut;
}

export const DEFAULT_CHOICES: Choices = { moving: NEUTRAL_OUTPUT, still: NEUTRAL_STILL };

/** True when a moving picture already plays within the target's time, speed, frame and loop limits. */
export function withinLimits(bytes: Uint8Array, target: Target): boolean {
  const facts = probe(bytes);
  if (!facts?.animated) return true;
  if (target.maxDurationMs && facts.durationMs > target.maxDurationMs) return false;
  if (target.maxFps && (facts.frames * 1000) / Math.max(1, facts.durationMs) > target.maxFps + 0.5) return false;
  if (target.maxFrames && facts.frames > target.maxFrames) return false;
  if (target.minFrames && facts.frames < target.minFrames) return false;
  if (target.loop && !loopAccepted(facts.plays, target.loop)) return false;
  return true;
}

/** Longest side the work will shrink to before it gives up. */
export const FLOOR_SIDE = 48;
/** Moving pictures this big in memory are left alone (all frames are held as pixels). */
const MAX_PIXEL_BYTES = 700 * 1024 * 1024;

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
export function startSide(width: number, height: number, target: Pick<Target, 'maxSide' | 'square' | 'grow'>): number {
  const longest = Math.max(width, height);
  if (!target.maxSide) return longest;
  if (target.grow) return target.maxSide;
  return target.square ? target.maxSide : Math.min(longest, target.maxSide);
}

/** True when the picture already meets the target and needs no work. */
export function meetsTarget(width: number, height: number, size: number, target: Target): boolean {
  if (size > target.maxBytes) return false;
  if (target.maxSide && Math.max(width, height) > target.maxSide) return false;
  if (target.square && target.maxSide && (width !== target.maxSide || height !== target.maxSide)) return false;
  if (target.grow && target.maxSide && Math.max(width, height) !== target.maxSide) return false;
  return true;
}

/** Longest sides to try, biggest first. */
export const sideLadder = (start: number, floor = FLOOR_SIDE): number[] => sides(start, floor);

/** Makes a GIF or animated WebP fit, in the format the platform or the person asked for. */
export async function shrinkMoving(bytes: Uint8Array, target: Target, choices: Output, control: Control = {}): Promise<Outcome> {
  const before = bytes.length;
  const anim = inspectAnimation(bytes);
  if (!anim) return outcome({ status: 'unsupported', before, detail: 'Not a moving picture Sticker Kit can read' });
  const { format, out } = resolve(choices, anim);
  const sameKind = format === anim.kind;
  if (sameKind && meetsTarget(anim.width, anim.height, before, target) && withinLimits(bytes, target) && !choices.targetBytes) {
    return outcome({ status: 'already', before, width: anim.width, height: anim.height, detail: choices.format !== 'keep' ? `Already ${anim.kind === 'gif' ? 'a GIF' : 'a WebP'}` : 'Already small enough' });
  }
  if (anim.width * anim.height * 4 * anim.count > MAX_PIXEL_BYTES) return outcome({ status: 'unsupported', before, detail: 'Too many frames at this size' });

  let frames: Frame[] = [];
  for await (const frame of eachFrameOf(bytes)) {
    frames.push({ rgba: frame.rgba, delay: Math.max(10, anim.kind === 'gif' && frame.delay < 20 ? 100 : frame.delay) });
    if (frames.length % 8 === 0) {
      await breathe();
      check(control);
    }
  }
  frames = applyLimits(frames, target);
  if (out.fps || out.every > 1) frames = thin(frames, out.fps, out.every);
  const picture = { frames, width: anim.width, height: anim.height, repeats: target.loop ? repeatsForPlays(target.loop.use) : anim.repeats };
  const fit = { maxBytes: target.maxBytes, maxSide: target.maxSide, square: target.square, grow: target.grow, floor: target.floor ?? FLOOR_SIDE };
  let { result, fits } = await fitInto(picture, format, out, fit, control);
  // Flat artwork and gradients are often smaller lossless. When nothing was chosen by hand and the picture looks like that,
  // it is tried too and the smaller file kept. Photographs skip it: lossless is never close for them, and it costs time.
  if (format === 'webp' && !out.lossless && untouched(choices) && analyseFrames(frames, picture.width, picture.height).kind !== 'photo') {
    const lossless = await fitInto(picture, format, { ...out, lossless: true }, fit, control);
    if (lossless.fits && (!fits || lossless.result.bytes.length < result.bytes.length)) ({ result, fits } = lossless);
  }
  const mime = { gif: 'image/gif', webp: 'image/webp', apng: 'image/png' }[result.format] as Outcome['mime'];
  return outcome({ status: fits ? 'done' : 'toobig', before, bytes: result.bytes, mime, width: result.width, height: result.height, detail: result.detail });
}

// ---------------------------------------------------------------------------------------------
// Still pictures. Need OffscreenCanvas to read the pixels, which browsers, workers and WebViews all have.

const MIME = { webp: 'image/webp', png: 'image/png', jpeg: 'image/jpeg' } as const;
const EXT_FORMAT: Record<string, OutFormat> = { png: 'png', webp: 'webp', jpg: 'jpeg' };

/** Makes a still picture fit. */
export async function shrinkStill(bytes: Uint8Array, target: Target, choices: StillOut = NEUTRAL_STILL, control: Control = {}): Promise<Outcome> {
  const before = bytes.length;
  const info = inspectMedia(bytes);
  if (!info) return outcome({ status: 'unsupported', before, detail: 'Not a picture Sticker Kit can read' });
  const formats = choices.format === 'keep' ? target.formats : [choices.format];
  if (formats.includes(EXT_FORMAT[info.ext]) && meetsTarget(info.width, info.height, before, target) && !choices.targetBytes) {
    return outcome({ status: 'already', before, width: info.width, height: info.height, detail: 'Already small enough' });
  }
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: info.mime }));
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const found = await fitStill({ rgba: pixels.data, width: pixels.width, height: pixels.height }, choices, { maxBytes: target.maxBytes, maxSide: target.maxSide, square: target.square, grow: target.grow, formats, floor: target.floor ?? FLOOR_SIDE }, control.stopped);
    if (!found) return outcome({ status: 'unsupported', before, detail: 'That platform needs a format that can’t hold see-through areas' });
    const { result, fits } = found;
    return outcome({ status: fits ? 'done' : 'toobig', before, bytes: result.bytes, mime: MIME[result.format], width: result.width, height: result.height, detail: result.detail });
  } finally {
    bitmap.close();
  }
}

/** Makes one picture fit, whichever kind it is. */
export async function shrink(bytes: Uint8Array, animated: boolean, target: Target, choices: Choices = DEFAULT_CHOICES, control: Control = {}): Promise<Outcome> {
  const info = inspectMedia(bytes);
  if (info?.animated || animated) {
    if (info && info.mime === 'image/png') return outcome({ status: 'unsupported', before: bytes.length, detail: 'Moving PNG can’t be shrunk yet' });
    if (target.webm) return shrinkWebm(bytes, target, control);
    return shrinkMoving(bytes, target, choices.moving, control);
  }
  return shrinkStill(bytes, target, choices.still, control);
}

export { defaultsFor };
export type { Format };
