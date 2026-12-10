import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gifInfo } from '../src/gif';
import { NEUTRAL_GIF, eachFrame, encodeGif, keptRange, normaliseGifEdit, onlyTiming, outputSize, playOrder, readGif, renderGif, repeatFor, scaledDelay } from '../src/gifedit';

const anim = new Uint8Array(readFileSync(new URL('../../core/test/fixtures/anim.gif', import.meta.url)));

/** Three solid 4 × 4 frames: red, green, blue, the last two with a clear corner. */
function made(): Uint8Array {
  const solid = (r: number, g: number, b: number, clear = false) => {
    const rgba = new Uint8ClampedArray(4 * 4 * 4);
    for (let i = 0; i < 16; i++) rgba.set([r, g, b, clear && i === 0 ? 0 : 255], i * 4);
    return { rgba, delay: 10 };
  };
  return encodeGif([solid(255, 0, 0), solid(0, 255, 0, true), solid(0, 0, 255, true)], 4, 4, 0);
}

describe('GIF edit settings', () => {
  it('reads old speed-only edits and fills the rest', () => {
    expect(normaliseGifEdit({ speed: 2, loops: 'forever' })).toMatchObject({ speed: 2, loops: 'forever', from: 0, to: null, reverse: false });
    expect(normaliseGifEdit(undefined)).toEqual(NEUTRAL_GIF);
    expect(normaliseGifEdit({ from: 5, to: 2 }).to).toBeNull();
  });
  it('knows when only timing changed', () => {
    expect(onlyTiming({ ...NEUTRAL_GIF, speed: 2 })).toBe(true);
    expect(onlyTiming({ ...NEUTRAL_GIF, reverse: true })).toBe(false);
  });
  it('keeps the range inside the GIF and orders frames', () => {
    expect(keptRange({ from: 1, to: 99 }, 4)).toEqual([1, 3]);
    expect(playOrder({ ...NEUTRAL_GIF, from: 1, to: 3 }, 6)).toEqual([1, 2, 3]);
    expect(playOrder({ ...NEUTRAL_GIF, from: 1, to: 3, reverse: true }, 6)).toEqual([3, 2, 1]);
  });
  it('speeds delays without going under 2', () => {
    expect(scaledDelay(10, 2)).toBe(5);
    expect(scaledDelay(10, 8)).toBe(2);
    expect(scaledDelay(0, 1)).toBe(10);
  });
  it('maps repeats', () => {
    expect(repeatFor('keep', null)).toBe(-1);
    expect(repeatFor('keep', 3)).toBe(3);
    expect(repeatFor('forever', 3)).toBe(0);
    expect(repeatFor(1, 0)).toBe(-1);
    expect(repeatFor(3, 0)).toBe(2);
  });
  it('sizes after crop and limit', () => {
    expect(outputSize(400, 200, { crop: { x: 0, y: 0, w: 0.5, h: 1 }, maxSide: null })).toEqual([200, 200]);
    expect(outputSize(400, 200, { crop: { x: 0, y: 0, w: 1, h: 1 }, maxSide: 100 })).toEqual([100, 50]);
  });
});

describe('building a GIF', () => {
  it('round-trips frames and transparency', () => {
    const frames = [...eachFrame(made())];
    expect(frames).toHaveLength(3);
    expect([...frames[0].rgba.slice(0, 4)]).toEqual([255, 0, 0, 255]);
    expect(frames[1].rgba[3]).toBe(0);
    expect([...frames[1].rgba.slice(4, 8)]).toEqual([0, 255, 0, 255]);
    expect(frames[1].delay).toBe(10);
  });
  it('trims, reverses and changes speed', () => {
    const out = renderGif(made(), { ...NEUTRAL_GIF, from: 1, reverse: true, speed: 2, loops: 'forever' })!;
    expect(readGif(out)).toMatchObject({ count: 2, repeats: 0 });
    const frames = [...eachFrame(out)];
    expect([...frames[0].rgba.slice(4, 8)]).toEqual([0, 0, 255, 255]);
    expect(frames[0].delay).toBe(5);
  });
  it('crops and resizes', () => {
    const out = renderGif(made(), { ...NEUTRAL_GIF, crop: { x: 0, y: 0, w: 0.5, h: 0.5 }, maxSide: 1 })!;
    expect(readGif(out)).toMatchObject({ width: 1, height: 1, count: 3 });
  });
  it('handles a real animated GIF', () => {
    const info = gifInfo(anim)!;
    const out = renderGif(anim, { ...NEUTRAL_GIF, from: 1 })!;
    expect(readGif(out)!.count).toBe(info.frames - 1);
  });
  it('refuses what is not a GIF', () => {
    expect(renderGif(new Uint8Array([1, 2, 3]), NEUTRAL_GIF)).toBeNull();
  });
});
