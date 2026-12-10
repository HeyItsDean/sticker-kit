import { describe, expect, test } from 'vitest';
import { adviceFor, inspectQuality } from '../src/compress/qa';
import { analyseFlashes, frameLuminance } from '../src/flash';
import { encodeGif } from '../src/gifedit';
import { nextTile } from '../src/gridKeys';

const solid = (w: number, h: number, rgba: [number, number, number, number]) => {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < out.length; i += 4) out.set(rgba, i);
  return out;
};
const W = 24;
const gif = (frames: { rgba: Uint8ClampedArray; delay: number }[]) => encodeGif(frames, W, W, 0);
/** A GIF frame's delay is in hundredths of a second. */
const grey = (v: number, delay = 10) => ({ rgba: solid(W, W, [v, v, v, 255]), delay });

describe('flash detection', () => {
  test('black and white at 10 frames a second is a flash risk', () => {
    const lum = Array.from({ length: 20 }, (_, i) => (i % 2 ? 1 : 0));
    const report = analyseFlashes(lum, lum.map(() => 100));
    expect(report.risky).toBe(true);
    expect(report.perSecond).toBeGreaterThan(3);
  });

  test('one flash a second is fine', () => {
    const lum = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1];
    expect(analyseFlashes(lum, lum.map(() => 100)).risky).toBe(false);
  });

  test('a slow fade is not a flash', () => {
    const lum = Array.from({ length: 40 }, (_, i) => (Math.sin(i / 6) + 1) / 2);
    expect(analyseFlashes(lum, lum.map(() => 50)).risky).toBe(false);
  });

  test('a small brightness change is not a flash', () => {
    const lum = Array.from({ length: 30 }, (_, i) => (i % 2 ? 0.55 : 0.5));
    expect(analyseFlashes(lum, lum.map(() => 50)).risky).toBe(false);
  });

  test('flashing between two very light shades is not counted (the darker side is above 0.8)', () => {
    const lum = Array.from({ length: 30 }, (_, i) => (i % 2 ? 1 : 0.85));
    expect(analyseFlashes(lum, lum.map(() => 50)).risky).toBe(false);
  });

  test('brightness follows the eye, and see-through counts as middle grey', () => {
    expect(frameLuminance(solid(8, 8, [0, 0, 0, 255]), 8, 8)).toBeCloseTo(0, 3);
    expect(frameLuminance(solid(8, 8, [255, 255, 255, 255]), 8, 8)).toBeCloseTo(1, 3);
    expect(frameLuminance(solid(8, 8, [0, 0, 0, 0]), 8, 8)).toBeCloseTo(0.216, 2);
    expect(frameLuminance(solid(8, 8, [0, 255, 0, 255]), 8, 8)).toBeGreaterThan(frameLuminance(solid(8, 8, [255, 0, 0, 255]), 8, 8));
  });
});

describe('what a moving sticker should be checked for', () => {
  test('a strobing GIF is flagged, a gentle one is not', async () => {
    const strobe = await inspectQuality(gif(Array.from({ length: 16 }, (_, i) => grey(i % 2 ? 255 : 0, 8))));
    expect(strobe?.flash.risky).toBe(true);
    expect(adviceFor(strobe).map((a) => a.id)).toContain('flash');
    const gentle = await inspectQuality(gif(Array.from({ length: 16 }, (_, i) => grey(100 + i * 4, 10))));
    expect(gentle?.flash.risky).toBe(false);
  });

  test('a blank first frame is called out', async () => {
    const empty = { rgba: solid(W, W, [0, 0, 0, 0]), delay: 10 };
    const face = (shade: number) => {
      const rgba = solid(W, W, [0, 0, 0, 0]);
      for (let y = 4; y < 20; y++) for (let x = 4; x < 20; x++) rgba.set([shade, 40, 90, 255], (y * W + x) * 4);
      return { rgba, delay: 10 };
    };
    const quality = await inspectQuality(gif([empty, face(200), face(220), empty]));
    expect(quality?.firstFrameFilled).toBeLessThan(0.03);
    expect(adviceFor(quality).map((a) => a.id)).toContain('poster');
    const fine = await inspectQuality(gif([face(200), face(210), face(220), face(210)]));
    expect(adviceFor(fine).map((a) => a.id)).not.toContain('poster');
  });

  test('a loop that jumps is called out, a seamless one is not', async () => {
    const dark = grey(20);
    const light = grey(230);
    const jumps = await inspectQuality(gif([dark, grey(25), grey(30), light, light]));
    expect(adviceFor(jumps).map((a) => a.id)).toContain('smooth');
    const seamless = await inspectQuality(gif([dark, grey(60), grey(100), grey(60), grey(30)]));
    expect(adviceFor(seamless).map((a) => a.id)).not.toContain('smooth');
  });

  test('a still or a damaged file gets no advice and no error', async () => {
    expect(adviceFor(await inspectQuality(gif([grey(10)])))).toEqual([]);
    expect(await inspectQuality(Uint8Array.from([1, 2, 3]))).toBeNull();
  });
});

describe('arrow keys in the grid', () => {
  // Three columns of 100 × 100 tiles, seven tiles.
  const boxes = Array.from({ length: 7 }, (_, i) => ({ left: (i % 3) * 100, top: Math.floor(i / 3) * 100, width: 100, height: 100 }));
  test.each([
    [0, 'ArrowRight', 1],
    [2, 'ArrowRight', 3],
    [0, 'ArrowLeft', 0],
    [1, 'ArrowDown', 4],
    [4, 'ArrowUp', 1],
    [5, 'ArrowDown', 6],
    [3, 'ArrowUp', 0],
    [6, 'ArrowDown', 6],
    [4, 'Home', 0],
    [2, 'End', 6],
  ] as const)('from %i, %s goes to %i', (from, key, to) => {
    expect(nextTile(boxes, from, key)).toBe(to);
  });
});
