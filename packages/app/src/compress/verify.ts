// Measuring a finished file against the pictures it was made from, and a quick size estimate from a few frames.

import { resize } from '../gifedit';
import { average, compare, sampleIndexes, type Quality } from './measure';
import { check, encodeAs, type Control, type Encoded, type Picture } from './encode';
import { eachFrameOf, type Frame } from './frames';
import type { Output } from './options';
import type { WebpSettings } from './webpout';

/** Frames of the finished file at the given positions, as plain pixels, or null when this kind can't be read back here. */
async function readBack(done: Encoded, want: number[]): Promise<Map<number, Uint8ClampedArray> | null> {
  if (done.shown) return done.shown;
  if (done.format === 'apng') return null;
  const out = new Map<number, Uint8ClampedArray>();
  for await (const f of eachFrameOf(done.bytes)) {
    if (want.includes(f.index)) out.set(f.index, f.rgba);
    if (f.index >= Math.max(...want)) break;
  }
  return out;
}

/** Which frames of the finished file to look at. Ask for these in `Control.sample` before encoding an APNG. */
export const framesToMeasure = (count: number) => sampleIndexes(count);

/** How close the finished moving picture is to `reference` (the frames it was made from, at their own size). */
export async function measureMoving(reference: Picture, done: Encoded): Promise<Quality | null> {
  try {
    const want = framesToMeasure(done.frames);
    const back = await readBack(done, want);
    if (!back) return null;
    const scores: Quality[] = [];
    for (const k of want) {
      const got = back.get(k);
      if (!got) continue;
      const at = done.frames > 1 ? Math.round((k * (reference.frames.length - 1)) / (done.frames - 1)) : 0;
      const ref = reference.frames[at].rgba;
      const same = reference.width === done.width && reference.height === done.height;
      scores.push(compare(same ? ref : resize(ref, reference.width, reference.height, done.width, done.height), got, done.width, done.height));
    }
    return average(scores);
  } catch {
    return null;
  }
}

/**
 * About how big the finished file will be, from a quick low-effort try of the first few frames: the first frame alone, then
 * a few together, so the cost of a following frame (which stores only what changed) is known too.
 */
export async function estimateMoving(picture: Picture, format: Encoded['format'], o: Output, control: Control, override?: Partial<WebpSettings>): Promise<number> {
  const n = picture.frames.length;
  const quiet: Control = { stopped: control.stopped };
  const first = await encodeAs(format, { ...picture, frames: picture.frames.slice(0, 1) }, o, 'search', quiet, override);
  if (n === 1) return first.bytes.length;
  const k = Math.min(n, 6);
  const few = await encodeAs(format, { ...picture, frames: picture.frames.slice(0, k) }, o, 'search', quiet, override);
  const each = Math.max(0, few.bytes.length - first.bytes.length) / (k - 1);
  check(control);
  return Math.round(first.bytes.length + each * (n - 1));
}

export type { Frame };
