import { describe, expect, it } from 'vitest';
import { encodeGif, readGif } from '../src/gifedit';
import { NEUTRAL_OUTPUT } from '../src/compress/options';
import { meetsTarget, shrinkMoving, sideLadder, startSide } from '../src/shrink/engine';
import { PRESETS, sizeLabel, targetFor } from '../src/shrink/presets';

/** A GIF of coloured noise: a poor fit for GIF's compression, so it is big for its size. */
function noisyGif(side: number, frames: number): Uint8Array {
  let seed = 7;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 255;
  const list = Array.from({ length: frames }, () => {
    const rgba = new Uint8ClampedArray(side * side * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = rand();
      rgba[i + 1] = rand();
      rgba[i + 2] = rand();
      rgba[i + 3] = 255;
    }
    return { rgba, delay: 10 };
  });
  return encodeGif(list, side, side, 0);
}

const asGif = { ...NEUTRAL_OUTPUT, format: 'gif' as const };
const shrinkGif = (bytes: Uint8Array, target: Parameters<typeof shrinkMoving>[1], control = {}) => shrinkMoving(bytes, target, asGif, control);
const free = { maxBytes: 1, maxSide: null, square: false, formats: ['png' as const] };

describe('limits', () => {
  it('has presets with sensible limits', () => {
    const wa = PRESETS.find((p) => p.id === 'whatsapp')!;
    expect(wa.target.maxBytes).toBe(100 * 1024);
    expect(targetFor(wa.target, wa.movingBytes, true).maxBytes).toBe(500 * 1024);
    expect(targetFor(wa.target, wa.movingBytes, false).maxBytes).toBe(100 * 1024);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
  });

  it('writes sizes for people', () => {
    expect(sizeLabel(512)).toBe('1 KB');
    expect(sizeLabel(100 * 1024)).toBe('100 KB');
    expect(sizeLabel(1536 * 1024)).toBe('1.5 MB');
  });

  it('checks a picture against a target', () => {
    const target = { ...free, maxBytes: 1000, maxSide: 512, square: true };
    expect(meetsTarget(512, 512, 900, target)).toBe(true);
    expect(meetsTarget(512, 400, 900, target)).toBe(false);
    expect(meetsTarget(512, 512, 1100, target)).toBe(false);
    expect(meetsTarget(1024, 1024, 900, { ...target, square: false })).toBe(false);
  });

  it('starts from the platform side, or the picture’s own when smaller', () => {
    expect(startSide(1000, 800, { maxSide: 512, square: false })).toBe(512);
    expect(startSide(300, 200, { maxSide: 512, square: false })).toBe(300);
    expect(startSide(300, 200, { maxSide: 512, square: true })).toBe(512);
    expect(startSide(300, 200, { maxSide: null, square: false })).toBe(300);
  });

  it('lists smaller sizes down to a floor', () => {
    const ladder = sideLadder(512);
    expect(ladder[0]).toBe(512);
    expect(ladder.every((s, i) => i === 0 || s < ladder[i - 1])).toBe(true);
    expect(ladder[ladder.length - 1]).toBeLessThan(60);
    expect(sideLadder(30)).toEqual([30]);
  });
});

describe('shrinking a GIF', () => {
  const gif = noisyGif(96, 6);

  it('leaves a GIF that already fits', async () => {
    const result = await shrinkGif(gif, { ...free, maxBytes: gif.length + 10 });
    expect(result.status).toBe('already');
    expect(result.bytes).toBeNull();
  });

  it('gets a big GIF under the limit and keeps it a moving GIF', async () => {
    const limit = Math.round(gif.length / 3);
    const result = await shrinkGif(gif, { ...free, maxBytes: limit });
    expect(result.status).toBe('done');
    expect(result.bytes!.length).toBeLessThanOrEqual(limit);
    expect(result.after).toBe(result.bytes!.length);
    const info = readGif(result.bytes!)!;
    expect(info.count).toBeGreaterThan(1);
    expect(info.repeats).toBe(0);
  });

  it('prefers the gentlest change: a limit just under the size only drops colours', async () => {
    const result = await shrinkGif(gif, { ...free, maxBytes: gif.length - 1 });
    expect(result.status).toBe('done');
    expect(result.width).toBe(96);
  });

  it('keeps the pace when frames are dropped', async () => {
    const result = await shrinkGif(noisyGif(64, 12), { ...free, maxBytes: 4000 });
    const info = readGif(result.bytes!)!;
    if (info.count < 12) expect(result.detail).toMatch(/frame/);
    expect(result.status === 'done' || result.status === 'toobig').toBe(true);
  });

  it('squares a picture for platforms that need it', async () => {
    const wide = encodeGif([{ rgba: new Uint8ClampedArray(60 * 30 * 4).fill(200), delay: 10 }, { rgba: new Uint8ClampedArray(60 * 30 * 4).fill(100), delay: 10 }], 60, 30, 0);
    const result = await shrinkGif(wide, { maxBytes: 100000, maxSide: 64, square: true, formats: ['webp'] });
    expect(result.status).toBe('done');
    expect([result.width, result.height]).toEqual([64, 64]);
    expect(readGif(result.bytes!)).toMatchObject({ width: 64, height: 64 });
  });

  it('says so when it cannot reach the limit', async () => {
    const result = await shrinkGif(gif, { ...free, maxBytes: 50 });
    expect(result.status).toBe('toobig');
    expect(result.bytes!.length).toBeGreaterThan(50);
  });

  it('can be stopped', async () => {
    await expect(shrinkGif(gif, { ...free, maxBytes: 100 }, { stopped: () => true })).rejects.toThrow('Stopped');
  });
});
