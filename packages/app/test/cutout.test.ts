import { describe, expect, it } from 'vitest';
import { fromOutput, toInput } from '../src/cutout/ai';
import { applyMask, colourKeep, cuts, edgeKeep, grow, intersect, largestPiece, newMask, paint, refined, stroke } from '../src/cutout/mask';

/** A w×h picture: `background` everywhere except a square of `subject` at (x, y, size). */
function picture(w: number, h: number, background: number[], subject: number[], x: number, y: number, size: number) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      const inside = px >= x && px < x + size && py >= y && py < y + size;
      const colour = inside ? subject : background;
      data.set([...colour, 255], (py * w + px) * 4);
    }
  }
  return data;
}

const WHITE = [255, 255, 255];
const RED = [220, 30, 30];
const at = (mask: Uint8ClampedArray, w: number, x: number, y: number) => mask[y * w + x];

describe('colour removal', () => {
  const w = 20;
  const pixels = picture(w, w, WHITE, RED, 6, 6, 8);

  it('removes the tapped colour and keeps the subject', () => {
    const keep = colourKeep(pixels, w, w, [{ x: 0, y: 0 }], 0.2, true);
    expect(at(keep, w, 0, 0)).toBe(0);
    expect(at(keep, w, 10, 10)).toBe(255);
  });

  it('spreads only through connected pixels unless asked to go everywhere', () => {
    // A white island inside the red square, cut off from the white background.
    const island = picture(w, w, WHITE, RED, 4, 4, 12);
    island.set([255, 255, 255, 255], (10 * w + 10) * 4);
    expect(at(colourKeep(island, w, w, [{ x: 0, y: 0 }], 0.2, true), w, 10, 10)).toBe(255);
    expect(at(colourKeep(island, w, w, [{ x: 0, y: 0 }], 0.2, false), w, 10, 10)).toBe(0);
  });

  it('a higher tolerance removes more', () => {
    const shaded = picture(w, w, [240, 240, 240], RED, 6, 6, 8);
    shaded.set([200, 200, 200, 255], (0 * w + 1) * 4);
    expect(at(colourKeep(shaded, w, w, [{ x: 0, y: 0 }], 0.1, true), w, 1, 0)).toBe(255);
    expect(at(colourKeep(shaded, w, w, [{ x: 0, y: 0 }], 0.5, true), w, 1, 0)).toBe(0);
  });

  it('keeps everything when there is nothing to start from, and stays inside the picture for seeds off the edge', () => {
    expect(cuts(colourKeep(pixels, w, w, [], 0.2, true))).toBe(false);
    expect(at(colourKeep(pixels, w, w, [{ x: -5, y: 99 }], 0.2, true), w, 0, w - 1)).toBe(0);
  });
});

describe('edge removal', () => {
  it('clears a plain backdrop and leaves the subject', () => {
    const w = 24;
    const keep = edgeKeep(picture(w, w, WHITE, RED, 8, 8, 8), w, w, 0.2);
    expect(at(keep, w, 1, 1)).toBe(0);
    expect(at(keep, w, 12, 12)).toBe(255);
  });

  it('copes with two backdrop colours', () => {
    const w = 24;
    const data = picture(w, w, WHITE, RED, 8, 8, 8);
    for (let y = 0; y < w; y++) for (let x = 12; x < w; x++) if (!(x >= 8 && x < 16 && y >= 8 && y < 16)) data.set([20, 20, 200, 255], (y * w + x) * 4);
    const keep = edgeKeep(data, w, w, 0.2);
    expect(at(keep, w, 1, 1)).toBe(0);
    expect(at(keep, w, 22, 22)).toBe(0);
    expect(at(keep, w, 10, 10)).toBe(255);
  });
});

describe('brush', () => {
  it('erases and brings back', () => {
    const w = 30;
    const mask = newMask(w, w);
    paint(mask, w, w, 15, 15, 5, false);
    expect(at(mask, w, 15, 15)).toBe(0);
    expect(at(mask, w, 0, 0)).toBe(255);
    paint(mask, w, w, 15, 15, 5, true);
    expect(at(mask, w, 15, 15)).toBe(255);
  });

  it('a fast stroke leaves no gaps', () => {
    const w = 60;
    const mask = newMask(w, w);
    stroke(mask, w, w, { x: 5, y: 30 }, { x: 55, y: 30 }, 3, false);
    for (let x = 5; x <= 55; x++) expect(at(mask, w, x, 30)).toBe(0);
  });
});

describe('edges', () => {
  const w = 20;
  const square = () => {
    const mask = new Uint8ClampedArray(w * w);
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) mask[y * w + x] = 255;
    return mask;
  };

  it('trims inward and grows outward', () => {
    expect(at(grow(square(), w, w, 1), w, 5, 5)).toBe(0);
    expect(at(grow(square(), w, w, 1), w, 6, 6)).toBe(255);
    expect(at(grow(square(), w, w, -1), w, 4, 5)).toBe(255);
  });

  it('softening gives in-between values, and leaves a hard mask alone at zero', () => {
    const soft = refined(square(), w, w, { trim: 0, soften: 1 });
    expect(soft.some((v) => v > 0 && v < 255)).toBe(true);
    expect(refined(square(), w, w, { trim: 0, soften: 0 })).toEqual(square());
  });
});

describe('combining', () => {
  it('two cuts remove what either removed', () => {
    const a = Uint8ClampedArray.from([255, 0, 255, 255]);
    const b = Uint8ClampedArray.from([255, 255, 0, 255]);
    expect([...intersect(a, b)]).toEqual([255, 0, 0, 255]);
  });

  it('writes into transparency without losing what was already transparent', () => {
    const pixels = Uint8ClampedArray.from([1, 2, 3, 255, 4, 5, 6, 100, 7, 8, 9, 0]);
    const out = applyMask(pixels, Uint8ClampedArray.from([255, 0, 255]));
    expect([out[3], out[7], out[11]]).toEqual([255, 0, 0]);
    expect(pixels[3]).toBe(255);
  });

  it('keeps only the largest piece, with specks removed', () => {
    const w = 20;
    const mask = new Uint8ClampedArray(w * w);
    for (let y = 4; y < 14; y++) for (let x = 4; x < 14; x++) mask[y * w + x] = 255;
    mask[1 * w + 1] = 255;
    const out = largestPiece(mask, w, w);
    expect(at(out, w, 1, 1)).toBe(0);
    expect(at(out, w, 8, 8)).toBe(255);
  });
});

const MODEL_SIDE = 320;

describe('model input and output', () => {
  it('prepares a planar, normalised input of the right size', () => {
    const rgba = new Uint8ClampedArray(MODEL_SIDE * MODEL_SIDE * 4).fill(255);
    const input = toInput(rgba);
    expect(input.length).toBe(MODEL_SIDE * MODEL_SIDE * 3);
    expect(input[0]).toBeCloseTo((1 - 0.485) / 0.229, 4);
    expect(input[MODEL_SIDE * MODEL_SIDE]).toBeCloseTo((1 - 0.456) / 0.224, 4);
  });

  it('normalises as each model expects', () => {
    const rgba = new Uint8ClampedArray(4 * 4).fill(255);
    expect(toInput(rgba, 2, [0.5, 0.5, 0.5], [1, 1, 1])[0]).toBeCloseTo(0.5, 5);
  });

  it('stretches the answer to the full range', () => {
    // 0.5 sits in the middle: 127.5 rounds to 127 in a clamped byte array.
    expect([...fromOutput([0.2, 0.5, 0.8])]).toEqual([0, 127, 255]);
    expect([...fromOutput([0.4, 0.4])]).toEqual([0, 0]);
  });
});
