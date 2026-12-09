// Cutting a subject out of its background, as arithmetic on a mask. No screen and no model in here, so it is tested on its own.
//
// A mask is one byte per pixel: 255 keeps the pixel, 0 removes it, and anything between is a soft edge.
// The cutout is the picture's own transparency multiplied by the mask, so a mask can always be undone.

export type Mask = Uint8ClampedArray;

export const newMask = (width: number, height: number): Mask => new Uint8ClampedArray(width * height).fill(255);

/** Distance between two colours, 0 to 441. Plain RGB distance is enough for flat sticker backgrounds. */
function distance(a: Uint8ClampedArray, i: number, r: number, g: number, b: number): number {
  const dr = a[i] - r;
  const dg = a[i + 1] - g;
  const db = a[i + 2] - b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** Tolerance runs 0 to 1 on the slider. This turns it into a colour distance. */
export const toleranceDistance = (tolerance: number) => Math.max(0, Math.min(1, tolerance)) * 160;

/**
 * Remove a colour. Starting from the seeds, spreads across pixels close to the seed colour.
 * `contiguous` stops at the picture's own edges, so a white eye inside a white background survives.
 * Returns a keep-mask: 0 where the colour was removed, 255 elsewhere.
 */
export function colourKeep(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  seeds: { x: number; y: number }[],
  tolerance: number,
  contiguous: boolean,
): Mask {
  const keep = newMask(width, height);
  if (!seeds.length) return keep;
  const limit = toleranceDistance(tolerance);
  const near = (index: number, [r, g, b]: number[]) => pixels[index * 4 + 3] === 0 || distance(pixels, index * 4, r, g, b) <= limit;

  // The colour to remove is the average of the seeds, so a few taps on a gradient do the right thing.
  let r = 0, g = 0, b = 0;
  for (const seed of seeds) {
    const i = (clamp(seed.y, height) * width + clamp(seed.x, width)) * 4;
    r += pixels[i];
    g += pixels[i + 1];
    b += pixels[i + 2];
  }
  const colour = [r / seeds.length, g / seeds.length, b / seeds.length];

  if (!contiguous) {
    for (let i = 0; i < width * height; i++) if (near(i, colour)) keep[i] = 0;
    return keep;
  }

  const stack: number[] = [];
  for (const seed of seeds) stack.push(clamp(seed.y, height) * width + clamp(seed.x, width));
  while (stack.length) {
    const index = stack.pop()!;
    if (keep[index] === 0 || !near(index, colour)) continue;
    keep[index] = 0;
    const x = index % width;
    if (x > 0) stack.push(index - 1);
    if (x < width - 1) stack.push(index + 1);
    if (index >= width) stack.push(index - width);
    if (index < width * (height - 1)) stack.push(index + width);
  }
  return keep;
}

/** The picture's border pixels as seeds: removing "what touches the edge" is the quickest way to clear a flat background. */
export function edgeSeeds(width: number, height: number, step = 8): { x: number; y: number }[] {
  const seeds: { x: number; y: number }[] = [];
  for (let x = 0; x < width; x += step) seeds.push({ x, y: 0 }, { x, y: height - 1 });
  for (let y = 0; y < height; y += step) seeds.push({ x: 0, y }, { x: width - 1, y });
  return seeds;
}

/**
 * Remove whatever the border looks like. Each border colour that turns out common is removed on its own,
 * so a photo with a sky gradient behind it works as well as a flat white backdrop.
 */
export function edgeKeep(pixels: Uint8ClampedArray, width: number, height: number, tolerance: number): Mask {
  const keep = newMask(width, height);
  const groups: { colour: number[]; seeds: { x: number; y: number }[] }[] = [];
  const limit = toleranceDistance(tolerance);
  for (const seed of edgeSeeds(width, height)) {
    const i = (seed.y * width + seed.x) * 4;
    const home = groups.find((group) => distance(pixels, i, group.colour[0], group.colour[1], group.colour[2]) <= limit);
    if (home) home.seeds.push(seed);
    else groups.push({ colour: [pixels[i], pixels[i + 1], pixels[i + 2]], seeds: [seed] });
  }
  // A colour that only shows up once or twice on the border is likely the subject touching the edge.
  const common = groups.filter((group) => group.seeds.length >= 3);
  for (const group of common) {
    const part = colourKeep(pixels, width, height, group.seeds.slice(0, 1), tolerance, true);
    for (let i = 0; i < keep.length; i++) if (part[i] === 0) keep[i] = 0;
  }
  return keep;
}

/** Both masks have to agree to keep a pixel, so cutting twice cuts more. */
export function intersect(a: Mask, b: Mask): Mask {
  const out = new Uint8ClampedArray(a.length);
  for (let i = 0; i < a.length; i++) out[i] = (a[i] * b[i]) / 255;
  return out;
}

/** Paint with a round brush. `restore` puts pixels back, otherwise they are erased. Soft brushes fade at the rim. */
export function paint(mask: Mask, width: number, height: number, x: number, y: number, radius: number, restore: boolean, softness = 0.35): void {
  const r = Math.max(1, radius);
  const x0 = Math.max(0, Math.floor(x - r));
  const x1 = Math.min(width - 1, Math.ceil(x + r));
  const y0 = Math.max(0, Math.floor(y - r));
  const y1 = Math.min(height - 1, Math.ceil(y + r));
  const hard = r * (1 - softness);
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const d = Math.hypot(px - x, py - y);
      if (d > r) continue;
      const strength = d <= hard ? 1 : 1 - (d - hard) / (r - hard || 1);
      const i = py * width + px;
      mask[i] = restore ? Math.max(mask[i], strength * 255) : Math.min(mask[i], (1 - strength) * 255);
    }
  }
}

/** Paint along a stroke, so a quick drag does not leave gaps between samples. */
export function stroke(mask: Mask, width: number, height: number, from: { x: number; y: number }, to: { x: number; y: number }, radius: number, restore: boolean): void {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(length / Math.max(1, radius / 3)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    paint(mask, width, height, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, radius, restore);
  }
}

function blur(source: Mask, width: number, height: number, radius: number): Mask {
  if (radius < 1) return source;
  const r = Math.round(radius);
  const pass = (input: Mask, horizontal: boolean): Mask => {
    const out = new Uint8ClampedArray(input.length);
    const lines = horizontal ? height : width;
    const length = horizontal ? width : height;
    for (let line = 0; line < lines; line++) {
      const at = (k: number) => (horizontal ? line * width + k : k * width + line);
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += input[at(Math.min(length - 1, Math.max(0, k)))];
      for (let k = 0; k < length; k++) {
        out[at(k)] = sum / (2 * r + 1);
        sum += input[at(Math.min(length - 1, k + r + 1))] - input[at(Math.max(0, k - r))];
      }
    }
    return out;
  };
  return pass(pass(source, true), false);
}

/** Move the edge in (positive) or out (negative) by whole pixels. Used to trim the halo a cutout leaves. */
export function grow(mask: Mask, width: number, height: number, pixels: number): Mask {
  const steps = Math.abs(Math.round(pixels));
  let current = mask;
  const shrinking = pixels > 0;
  for (let s = 0; s < steps; s++) {
    const next = new Uint8ClampedArray(current.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        let value = current[i];
        const around = [
          x > 0 ? current[i - 1] : current[i],
          x < width - 1 ? current[i + 1] : current[i],
          y > 0 ? current[i - width] : current[i],
          y < height - 1 ? current[i + width] : current[i],
        ];
        for (const n of around) value = shrinking ? Math.min(value, n) : Math.max(value, n);
        next[i] = value;
      }
    }
    current = next;
  }
  return current;
}

export interface Refine {
  /** Pixels to trim off the edge. Negative grows it. */
  trim: number;
  /** 0 for a crisp edge up to 1 for a soft one. */
  soften: number;
}

export const NO_REFINE: Refine = { trim: 0, soften: 0 };

/** The mask as it is applied: trimmed, then softened. Always starts from the raw mask, so the sliders never pile up. */
export function refined(mask: Mask, width: number, height: number, how: Refine): Mask {
  const trimmed = how.trim ? grow(mask, width, height, how.trim) : mask;
  const radius = how.soften * Math.max(1, Math.min(width, height) * 0.012);
  return radius >= 1 ? blur(trimmed, width, height, radius) : trimmed;
}

/** True if the mask removes anything at all. */
export const cuts = (mask: Mask): boolean => mask.some((v) => v < 255);

/** Writes the mask into the pixels' own transparency. Pixels are RGBA and the mask is the same size. */
export function applyMask(pixels: Uint8ClampedArray, mask: Mask): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixels);
  for (let i = 0; i < mask.length; i++) out[i * 4 + 3] = (pixels[i * 4 + 3] * mask[i]) / 255;
  return out;
}

/**
 * Keeps only the largest connected piece of the subject. A model often leaves specks in the background,
 * and one big subject is almost always what a sticker wants.
 */
export function largestPiece(mask: Mask, width: number, height: number, floor = 128): Mask {
  const label = new Int32Array(mask.length);
  const sizes: number[] = [0];
  let count = 0;
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] < floor || label[start]) continue;
    count++;
    sizes[count] = 0;
    stack.push(start);
    label[start] = count;
    while (stack.length) {
      const index = stack.pop()!;
      sizes[count]++;
      const x = index % width;
      const neighbours = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, index >= width ? index - width : -1, index < width * (height - 1) ? index + width : -1];
      for (const n of neighbours) {
        if (n >= 0 && mask[n] >= floor && !label[n]) {
          label[n] = count;
          stack.push(n);
        }
      }
    }
  }
  if (count <= 1) return mask;
  let best = 1;
  for (let k = 2; k <= count; k++) if (sizes[k] > sizes[best]) best = k;
  const out = new Uint8ClampedArray(mask.length);
  // Soft pixels next to the kept piece stay, so its edge keeps the model's own softness.
  const keptNear = (i: number, x: number, y: number) =>
    label[i] === best ||
    (mask[i] > 0 &&
      ((x > 0 && label[i - 1] === best) || (x < width - 1 && label[i + 1] === best) || (y > 0 && label[i - width] === best) || (y < height - 1 && label[i + width] === best)));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (keptNear(y * width + x, x, y)) out[y * width + x] = mask[y * width + x];
  return out;
}

function clamp(n: number, size: number) {
  return Math.max(0, Math.min(size - 1, Math.round(n)));
}
