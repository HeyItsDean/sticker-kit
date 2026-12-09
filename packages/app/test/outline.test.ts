import { describe, expect, it } from 'vitest';
import { buildOutline, close, distances, outlineSizes, parseColour } from '../src/outline';

const grid = (w: number, h: number, on: [number, number][]) => {
  const a = new Uint8Array(w * h);
  for (const [x, y] of on) a[y * w + x] = 1;
  return a;
};

describe('distances', () => {
  it('measures exact straight and diagonal distances', () => {
    const d = distances(grid(11, 11, [[5, 5]]), 11, 11);
    expect(d[5 * 11 + 5]).toBe(0);
    expect(d[5 * 11 + 9]).toBeCloseTo(4, 5);
    expect(d[9 * 11 + 9]).toBeCloseTo(Math.hypot(4, 4), 5);
  });

  it('uses the nearest of several features', () => {
    const d = distances(grid(20, 1, [[0, 0], [19, 0]]), 20, 1);
    expect(d[0 * 20 + 7]).toBeCloseTo(7, 5);
    expect(d[0 * 20 + 13]).toBeCloseTo(6, 5);
  });

  it('is huge when there is nothing to measure from', () => {
    expect(distances(new Uint8Array(9), 3, 3)[4]).toBeGreaterThan(1e6);
  });
});

describe('closing', () => {
  it('fills a one-pixel gap and keeps the size of the shape', () => {
    const w = 15;
    const shape = new Uint8Array(w * w);
    for (let y = 4; y < 11; y++) for (let x = 4; x < 11; x++) if (x !== 7) shape[y * w + x] = 1; // a slit
    const closed = close(shape, w, w, 2);
    expect(closed[7 * w + 7]).toBe(1);
    expect(closed[2 * w + 2]).toBe(0);
  });
});

describe('sizes', () => {
  it('is nothing when off, follows the shorter side, and leaves room for a shadow', () => {
    expect(outlineSizes(400, 200, 0)).toEqual({ band: 0, pad: 0 });
    expect(outlineSizes(400, 200, 0.04)).toEqual({ band: 8, pad: 8 });
    expect(outlineSizes(400, 200, 0.04, 'shadow').pad).toBeGreaterThan(8);
  });
});

describe('outline layer', () => {
  const w = 20;
  const alpha = new Uint8ClampedArray(w * w);
  for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) alpha[y * w + x] = 255;
  const spec = { style: 'sticker' as const, band: 4, colour: [255, 255, 255] as [number, number, number], line: [0, 0, 0] as [number, number, number], smooth: false };
  const pad = 4;
  const side = w + pad * 2;
  const at = (layer: Uint8ClampedArray, x: number, y: number) => layer[((y + pad) * side + x + pad) * 4 + 3];

  it('is solid close to the subject and clear beyond the band, with a crisp edge', () => {
    const layer = buildOutline(alpha, w, w, pad, spec);
    expect(layer.length).toBe(side * side * 4);
    expect(at(layer, 6, 9)).toBe(255); // two pixels from the subject
    expect(at(layer, 1, 9)).toBe(0); // beyond the band
    // The rim between solid and clear is at most a pixel or two wide, not a smear.
    const row = Array.from({ length: 10 }, (_, i) => at(layer, i, 9)).filter((a) => a > 0 && a < 255);
    expect(row.length).toBeLessThanOrEqual(1);
  });

  it('a line style stays against the edge', () => {
    const layer = buildOutline(alpha, w, w, pad, { ...spec, style: 'line' });
    expect(at(layer, 7, 9)).toBeGreaterThan(200);
    expect(at(layer, 4, 9)).toBe(0);
  });

  it('double has a dark outer line around a light band', () => {
    const layer = buildOutline(alpha, w, w, pad, { ...spec, style: 'double', band: 4 });
    const colourAt = (x: number, y: number) => layer[((y + pad) * side + x + pad) * 4];
    expect(colourAt(6, 9)).toBe(255);
    expect(colourAt(4, 9)).toBeLessThan(100);
  });

  it('a shadow adds soft dark pixels beyond the band', () => {
    const big = 8;
    const p = outlineSizes(w, w, 0.2, 'shadow').pad;
    const layer = buildOutline(alpha, w, w, p, { ...spec, style: 'shadow', band: 4 });
    const s = w + p * 2;
    const soft = Array.from({ length: s * s }, (_, i) => layer[i * 4 + 3]).filter((a) => a > 0 && a < 120).length;
    expect(soft).toBeGreaterThan(big);
  });

  it('glow fades out', () => {
    const layer = buildOutline(alpha, w, w, 6, { ...spec, style: 'glow', band: 4 });
    const s = w + 12;
    const near = layer[(6 + 9) * s * 4 + (6 + 7) * 4 + 3];
    const far = layer[(6 + 9) * s * 4 + (6 + 1) * 4 + 3];
    expect(near).toBeGreaterThan(far);
  });

  it('parses a colour', () => {
    expect(parseColour('#ff8000')).toEqual([255, 128, 0]);
  });
});
