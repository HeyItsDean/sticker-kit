// The limits a platform puts on a moving picture besides its file size: how long it plays, how many frames a second,
// how many frames in all, and how many times it loops. All of it works on plain frames, so it runs anywhere.

import type { Frame } from '../compress/frames';
import { thin } from '../compress/frames';
import type { Target } from './presets';

/** Cuts the picture off once it has played `maxMs`. The frame that crosses the line is shortened, not dropped. */
export function trimTo(frames: Frame[], maxMs: number): Frame[] {
  const out: Frame[] = [];
  let clock = 0;
  for (const frame of frames) {
    if (clock >= maxMs) break;
    const delay = Math.min(frame.delay, maxMs - clock);
    out.push({ rgba: frame.rgba, delay: Math.max(10, delay) });
    clock += frame.delay;
  }
  return out.length ? out : frames.slice(0, 1);
}

/** Keeps at most `max` frames, spread evenly, and gives each dropped frame's time to the one before it. */
export function capFrames(frames: Frame[], max: number): Frame[] {
  if (frames.length <= max) return frames;
  const keep = new Set<number>();
  for (let i = 0; i < max; i++) keep.add(Math.floor((i * frames.length) / max));
  const out: Frame[] = [];
  frames.forEach((frame, i) => {
    if (keep.has(i)) out.push({ rgba: frame.rgba, delay: frame.delay });
    else out[out.length - 1].delay += frame.delay;
  });
  return out;
}

/** Applies a target's play-time, speed and frame-count limits, in that order. */
export function applyLimits(frames: Frame[], t: Pick<Target, 'maxDurationMs' | 'maxFps' | 'maxFrames'>): Frame[] {
  let out = frames;
  if (t.maxDurationMs) out = trimTo(out, t.maxDurationMs);
  if (t.maxFps) out = thin(out, t.maxFps, 1);
  if (t.maxFrames) out = capFrames(out, t.maxFrames);
  return out;
}

/** The repeat count the encoders take for a number of plays: -1 once, 0 forever, otherwise repeats after the first play. */
export const repeatsForPlays = (use: number): number => (use === 0 ? 0 : use === 1 ? -1 : use - 1);

/** True when a play count (0 is forever) is one the target accepts. */
export function loopAccepted(plays: number | null, loop: NonNullable<Target['loop']>): boolean {
  if (plays === null) return true;
  if (loop.max === 0) return plays === 0;
  return plays !== 0 && plays >= loop.min && plays <= loop.max;
}
