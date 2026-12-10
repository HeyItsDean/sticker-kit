// What a person would want to know before sending a moving sticker out, found by looking at its frames: does it flash,
// is the first frame (what people see before it plays) recognisable, and does it loop without a jump.

import { inspectMedia } from '@stickerkit/core';
import { analyseFlashes, frameLuminance, type FlashReport } from '../flash';
import { eachFrameOf, breathe } from './frames';

export interface Quality {
  frames: number;
  flash: FlashReport;
  /** Share of the first frame that has anything in it (not see-through, not the same flat colour), 0 to 1. */
  firstFrameFilled: number;
  /** How different the last frame is from the first, 0 (the same) to 1 (opposite). Null for a still. */
  loopJump: number | null;
  /** How different one frame usually is from the next, same scale. */
  usualStep: number;
  /** True when only the first part of a long animation was looked at. */
  partial: boolean;
}

const LOOK_AT = 400;

/** The share of a frame that is not see-through and not just the picture's most common flat colour. */
function filled(rgba: Uint8ClampedArray, width: number, height: number): number {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 20_000)));
  const seen = new Map<number, number>();
  let solid = 0;
  let total = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const at = (y * width + x) * 4;
      total++;
      if (rgba[at + 3] < 24) continue;
      solid++;
      const key = ((rgba[at] >> 4) << 8) | ((rgba[at + 1] >> 4) << 4) | (rgba[at + 2] >> 4);
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  if (!total || !solid) return 0;
  // A frame that is one flat colour right to its edges says nothing, but a flat-coloured shape on nothing is a sticker.
  const commonest = Math.max(...seen.values());
  return commonest / solid > 0.985 && solid / total > 0.97 ? 0 : solid / total;
}

/** Mean difference between two frames over a sample of pixels, 0 to 1, counting see-through as a difference too. */
function difference(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, height: number): number {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 20_000)));
  let sum = 0;
  let count = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const at = (y * width + x) * 4;
      const wa = a[at + 3] / 255;
      const wb = b[at + 3] / 255;
      sum += (Math.abs(a[at] * wa - b[at] * wb) + Math.abs(a[at + 1] * wa - b[at + 1] * wb) + Math.abs(a[at + 2] * wa - b[at + 2] * wb)) / (3 * 255) + Math.abs(wa - wb) / 2;
      count++;
    }
  }
  return count ? Math.min(1, sum / count) : 0;
}

/** Looks at a GIF or WebP. Null for a still, or for a file that can't be taken apart (it is not worth a warning). */
export async function inspectQuality(bytes: Uint8Array): Promise<Quality | null> {
  const luminance: number[] = [];
  const delays: number[] = [];
  let first: Uint8ClampedArray | null = null;
  let last: Uint8ClampedArray | null = null;
  let previous: Uint8ClampedArray | null = null;
  let width = 0;
  let height = 0;
  let steps = 0;
  let stepTotal = 0;
  let firstFilled = 0;
  let count = 0;
  let partial = false;
  try {
    for await (const frame of eachFrameOf(bytes)) {
      if (count === 0) {
        const info = inspectMedia(bytes)!;
        width = info.width;
        height = info.height;
        first = frame.rgba;
        firstFilled = filled(frame.rgba, width, height);
      }
      if (count >= LOOK_AT) {
        partial = true;
        break;
      }
      luminance.push(frameLuminance(frame.rgba, width, height));
      // Browsers play a frame that claims no time at 100 ms.
      delays.push(frame.delay <= 10 ? 100 : frame.delay);
      if (previous) {
        stepTotal += difference(previous, frame.rgba, width, height);
        steps++;
      }
      previous = last = frame.rgba;
      count++;
      if (count % 40 === 0) await breathe();
    }
  } catch {
    return null;
  }
  if (count < 2 || !first || !last) return null;
  return {
    frames: count,
    flash: analyseFlashes(luminance, delays),
    firstFrameFilled: firstFilled,
    loopJump: partial ? null : difference(last, first, width, height),
    usualStep: steps ? stepTotal / steps : 0,
    partial,
  };
}

export interface Advice {
  id: 'flash' | 'poster' | 'smooth';
  found: string;
  fix: string;
}

/** What to tell a person, in plain words. Empty when there is nothing worth saying. */
export function adviceFor(q: Quality | null): Advice[] {
  if (!q) return [];
  const out: Advice[] = [];
  if (q.flash.risky) {
    out.push({ id: 'flash', found: `Flashes about ${q.flash.perSecond} times a second`, fix: 'Rapid flashing can be unsafe for some people. Slow it down or soften the brightness change' });
  }
  if (q.firstFrameFilled < 0.03) {
    out.push({ id: 'poster', found: 'The first frame is nearly empty', fix: 'It shows as a blank picture before it plays. Start on a frame people can recognise' });
  }
  if (q.loopJump !== null && q.loopJump > 0.12 && q.loopJump > q.usualStep * 3) {
    out.push({ id: 'smooth', found: 'The end doesn’t match the start', fix: 'It will jump when it loops. Trim to a frame that leads back into the first, or play it back and forth' });
  }
  return out;
}
