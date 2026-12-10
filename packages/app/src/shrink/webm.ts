// Making a moving picture into a video sticker: VP9 .webm with see-through, at most 3 s and 30 frames a second, with the
// long side at 512, and under a size limit. The size is found by trying bitrates (VP9 can't be told "make it 256 KB"),
// then fewer frames a second if even the lowest bitrate is too big. The picture keeps its 512 px: Telegram insists.

import { resize } from '../gifedit';
import { breathe, eachFrameOf, inspectAnimation, type Frame } from '../compress/frames';
import { encodeVp9, vp9Support, type Vp9Result, type Vp9Support } from '../compress/vp9';
import { applyLimits } from './limits';
import type { Control, Outcome } from './engine';
import type { Target } from './presets';

const MAX_PIXEL_BYTES = 500 * 1024 * 1024;
const FPS_LADDER = [30, 24, 20, 15, 12];
const MIN_BITRATE = 8_000;

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Size the video: the long side is exactly `side`, both sides even. */
export function videoSize(width: number, height: number, side: number): [number, number] {
  const scale = side / Math.max(width, height);
  return width >= height ? [even(side), even(height * scale)] : [even(width * scale), even(side)];
}

/** Searches for the biggest bitrate that fits, in a handful of tries. */
async function fitBitrate(frames: Frame[], w: number, h: number, maxBytes: number, support: Vp9Support, control: Control): Promise<{ best: Vp9Result | null; last: Vp9Result }> {
  const seconds = Math.max(0.1, frames.reduce((n, f) => n + f.delay, 0) / 1000);
  let rate = (maxBytes * 8 * 0.85) / seconds;
  let low = 0;
  let high = Infinity;
  let best: Vp9Result | null = null;
  let last!: Vp9Result;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (control.stopped?.()) throw new Error('Stopped');
    last = await encodeVp9(frames, w, h, rate, support, { stopped: control.stopped });
    const size = last.bytes.length;
    if (size <= maxBytes) {
      if (!best || size > best.bytes.length) best = last;
      low = rate;
      if (size >= maxBytes * 0.88) break;
    } else {
      high = rate;
    }
    let next = rate * ((maxBytes * 0.94) / size);
    if (!(next > low && next < high)) next = high < Infinity && low > 0 ? Math.sqrt(low * high) : Math.max(MIN_BITRATE, next);
    if (best && next <= low * 1.03) break;
    if (!best && next <= MIN_BITRATE && rate <= MIN_BITRATE) break;
    rate = Math.max(MIN_BITRATE, next);
  }
  return { best, last };
}

const done = (before: number, o: Partial<Outcome>): Outcome => ({ status: 'unsupported', bytes: null, mime: null, width: 0, height: 0, before, after: before, detail: '', ...o });

/** A GIF or animated WebP as a video sticker. */
export async function shrinkWebm(bytes: Uint8Array, target: Target, control: Control = {}): Promise<Outcome> {
  const before = bytes.length;
  const support = await vp9Support();
  if (!support.ok) return done(before, { detail: support.why });
  const anim = inspectAnimation(bytes);
  if (!anim) return done(before, { detail: 'Not a moving picture Sticker Kit can read' });
  const side = target.maxSide ?? 512;
  const [w, h] = videoSize(anim.width, anim.height, side);
  if (w * h * 4 * Math.min(anim.count, 90) > MAX_PIXEL_BYTES) return done(before, { detail: 'Too many frames at this size' });

  let frames: Frame[] = [];
  for await (const f of eachFrameOf(bytes)) {
    frames.push({ rgba: f.rgba, delay: Math.max(10, anim.kind === 'gif' && f.delay < 20 ? 100 : f.delay) });
    if (frames.length % 8 === 0) {
      await breathe();
      if (control.stopped?.()) throw new Error('Stopped');
    }
  }
  frames = applyLimits(frames, { maxDurationMs: target.maxDurationMs ?? 3000, maxFps: target.maxFps ?? 30 });
  const sized = (list: Frame[]): Frame[] => (anim.width === w && anim.height === h ? list : list.map((f) => ({ delay: f.delay, rgba: resize(f.rgba, anim.width, anim.height, w, h) })));

  let best: Vp9Result | null = null;
  let smallest: Vp9Result | null = null;
  let usedFps = 0;
  for (const fps of FPS_LADDER) {
    const thinned = applyLimits(frames, { maxFps: fps });
    const found = await fitBitrate(sized(thinned), w, h, target.maxBytes, support, control);
    if (!smallest || found.last.bytes.length < smallest.bytes.length) smallest = found.last;
    usedFps = fps;
    if (found.best) {
      best = found.best;
      break;
    }
  }
  const result = best ?? smallest!;
  const fits = !!best;
  const detail = `VP9 video${result.alpha ? ' with see-through' : ''}, ${w} × ${h} px${usedFps < 30 ? `, ${usedFps} frames a second` : ''}`;
  return done(before, { status: fits ? 'done' : 'toobig', bytes: result.bytes, mime: null, width: w, height: h, after: result.bytes.length, detail });
}
