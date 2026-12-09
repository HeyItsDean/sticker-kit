import { readFileSync } from 'node:fs';
import { inspectMedia } from '@stickerkit/core';
import { describe, expect, it } from 'vitest';
import { GIF_DEFAULTS, applyGifSettings, gifInfo, isPlainGif, normaliseGifSettings } from '../src/gif';

const anim = new Uint8Array(readFileSync(new URL('../../core/test/fixtures/anim.gif', import.meta.url)));

/** A small GIF built by hand: two frames, 1 × 1, with the given delays and optionally a repeat note. */
function build(delays: number[], repeats?: number): Uint8Array {
  const bytes: number[] = [...Array.from('GIF89a', (c) => c.charCodeAt(0)), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255];
  if (repeats !== undefined) bytes.push(0x21, 0xff, 11, ...Array.from('NETSCAPE2.0', (c) => c.charCodeAt(0)), 3, 1, repeats & 255, repeats >> 8, 0);
  for (const d of delays) {
    bytes.push(0x21, 0xf9, 4, 0, d & 255, d >> 8, 0, 0);
    bytes.push(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0);
  }
  bytes.push(0x3b);
  return Uint8Array.from(bytes);
}

describe('reading a GIF', () => {
  it('counts frames, time and repeats', () => {
    expect(gifInfo(build([10, 20, 30]))).toEqual({ frames: 3, duration: 60, repeats: null });
    expect(gifInfo(build([10, 10], 0))).toEqual({ frames: 2, duration: 20, repeats: 0 });
    expect(gifInfo(build([5], 4))).toMatchObject({ repeats: 4 });
  });

  it('reads a real GIF', () => {
    const info = gifInfo(anim)!;
    expect(info.frames).toBeGreaterThan(1);
    expect(info.duration).toBeGreaterThan(0);
  });

  it('refuses anything else', () => {
    expect(gifInfo(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(gifInfo(build([10]).subarray(0, 30))).toBeNull();
    expect(gifInfo(new TextEncoder().encode('GIF89a not really'))).toBeNull();
  });
});

describe('changing speed', () => {
  it('scales every frame’s delay', () => {
    expect(gifInfo(applyGifSettings(build([10, 20]), { speed: 2, loops: 'keep' }))!.duration).toBe(15);
    expect(gifInfo(applyGifSettings(build([10, 20]), { speed: 0.5, loops: 'keep' }))!.duration).toBe(60);
  });

  it('never goes faster than a browser will show, and treats 0 and 1 as 10', () => {
    expect(gifInfo(applyGifSettings(build([3, 3]), { speed: 8, loops: 'keep' }))!.duration).toBe(4);
    expect(gifInfo(applyGifSettings(build([0, 1]), { speed: 2, loops: 'keep' }))!.duration).toBe(10);
  });

  it('leaves the picture data and size alone', () => {
    const original = build([10, 10]);
    const changed = applyGifSettings(original, { speed: 2, loops: 'keep' });
    expect(changed.length).toBe(original.length);
    expect(gifInfo(changed)!.frames).toBe(2);
  });

  it('works from the original every time, so settings do not pile up', () => {
    const original = build([20, 20]);
    const twice = applyGifSettings(applyGifSettings(original, { speed: 2, loops: 'keep' }), { speed: 2, loops: 'keep' });
    expect(gifInfo(twice)!.duration).toBe(10);
    expect(gifInfo(applyGifSettings(original, { speed: 2, loops: 'keep' }))!.duration).toBe(20);
  });
});

describe('changing repeats', () => {
  it('adds a repeat note when there is none', () => {
    const forever = applyGifSettings(build([10, 10]), { speed: 1, loops: 'forever' });
    expect(gifInfo(forever)).toMatchObject({ frames: 2, repeats: 0 });
    expect(gifInfo(applyGifSettings(build([10, 10]), { speed: 1, loops: 3 }))!.repeats).toBe(2);
  });

  it('changes an existing note', () => {
    expect(gifInfo(applyGifSettings(build([10, 10], 0), { speed: 1, loops: 2 }))!.repeats).toBe(1);
    expect(gifInfo(applyGifSettings(build([10, 10], 5), { speed: 1, loops: 'forever' }))!.repeats).toBe(0);
  });

  it('plays once by taking the note away', () => {
    const once = applyGifSettings(build([10, 10], 0), { speed: 1, loops: 1 });
    expect(gifInfo(once)).toMatchObject({ frames: 2, repeats: null });
    expect(once.length).toBe(build([10, 10]).length);
  });

  it('keeps a real GIF a real GIF', () => {
    for (const loops of ['forever', 1, 2, 3] as const) {
      const changed = applyGifSettings(anim, { speed: 1.5, loops });
      expect(inspectMedia(changed)).toMatchObject({ mime: 'image/gif', animated: true });
      expect(gifInfo(changed)!.frames).toBe(gifInfo(anim)!.frames);
    }
  });

  it('returns the original untouched when asked for nothing', () => {
    const original = build([10]);
    expect(applyGifSettings(original, GIF_DEFAULTS)).toBe(original);
    expect(applyGifSettings(new Uint8Array([1, 2, 3]), { speed: 2, loops: 'forever' })).toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe('settings read back', () => {
  it('are checked', () => {
    expect(normaliseGifSettings({ speed: 2, loops: 3 })).toEqual({ speed: 2, loops: 3 });
    expect(normaliseGifSettings({ speed: 99, loops: 'sometimes' })).toEqual(GIF_DEFAULTS);
    expect(normaliseGifSettings(undefined)).toEqual(GIF_DEFAULTS);
    expect(isPlainGif(GIF_DEFAULTS)).toBe(true);
    expect(isPlainGif({ speed: 1.5, loops: 'keep' })).toBe(false);
  });
});
