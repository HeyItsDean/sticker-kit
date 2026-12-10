// Writing WebP, still or moving, with libwebp. Moving ones keep only the part of each frame that changed
// (like libwebp's own animation tool), so a sticker whose background does not move costs very little per frame.

import { buildWebp, stillParts, type NewFrame } from './webp';
import { webp, type WebpOptions } from './webpCodec';
import { breathe, type Frame } from './frames';

export interface WebpSettings {
  lossless: boolean;
  /** 1 to 100. Lossy: how good it looks. Lossless: how hard it tries to be small. */
  quality: number;
  /** Lossless only: 0 keeps every pixel, lower numbers allow tiny changes for a smaller file. 100 is exact. */
  nearLossless: number;
  /** 0 fastest, 6 smallest. */
  effort: number;
  /** -1 plays once, 0 forever, otherwise repeats after the first play. */
  repeats: number;
  /** What the picture is, so libwebp can tune for it: flat artwork ('graph'), a photograph, or nothing in particular. */
  hint?: 'graph' | 'photo' | 'default';
  /** Moving only: each frame is stored lossy or lossless, whichever is smaller (what libwebp's animation tool calls min_size). */
  mixed?: boolean;
}

export function optionsFor(s: WebpSettings, _hasAlpha: boolean): WebpOptions {
  const hint = s.hint === 'graph' ? 3 : s.hint === 'photo' ? 2 : 0;
  if (s.lossless) {
    // For lossless files "quality" is how hard the encoder tries, not how good it looks, so it is always high for the kept file.
    return { lossless: 1, quality: s.effort >= 6 ? 100 : 70, method: s.effort, near_lossless: s.nearLossless, exact: 0, use_delta_palette: 0, image_hint: hint };
  }
  return {
    lossless: 0,
    quality: s.quality,
    // Method 6 is libwebp's slowest and smallest; the quick tries made while searching use less.
    method: s.effort,
    sns_strength: 70,
    filter_strength: 40,
    filter_sharpness: 0,
    // Soft edges stay soft: the see-through layer is stored at full quality, as the guide recommends.
    alpha_quality: 100,
    alpha_filtering: 2,
    alpha_compression: 1,
    use_sharp_yuv: 1,
    exact: 0,
    image_hint: hint === 3 ? 0 : hint,
  };
}

/** The smallest box (even-numbered corner, as WebP needs) holding every pixel that differs by more than `tolerance`. */
function changed(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, height: number, tolerance: number): [number, number, number, number] | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      // Two see-through pixels are the same whatever their hidden colour is.
      if (a[i + 3] === 0 && b[i + 3] === 0) continue;
      if (Math.abs(a[i] - b[i]) > tolerance || Math.abs(a[i + 1] - b[i + 1]) > tolerance || Math.abs(a[i + 2] - b[i + 2]) > tolerance || Math.abs(a[i + 3] - b[i + 3]) > tolerance) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  x0 &= ~1;
  y0 &= ~1;
  return [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

const hasAlpha = (rgba: Uint8ClampedArray) => {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 255) return true;
  return false;
};

function rect(rgba: Uint8ClampedArray, width: number, x: number, y: number, w: number, h: number): Uint8ClampedArray {
  if (x === 0 && w === width && y === 0) return rgba.subarray(0, w * h * 4) as Uint8ClampedArray;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) out.set(rgba.subarray(((y + r) * width + x) * 4, ((y + r) * width + x + w) * 4), r * w * 4);
  return out;
}

/** One still picture as a WebP file. */
export async function encodeWebpStill(rgba: Uint8ClampedArray, width: number, height: number, s: WebpSettings): Promise<Uint8Array> {
  const codec = await webp();
  return codec.encode({ data: rgba, width, height }, optionsFor(s, hasAlpha(rgba)));
}

export async function encodeWebpMoving(frames: Frame[], width: number, height: number, s: WebpSettings, stopped?: () => boolean): Promise<Uint8Array> {
  if (frames.length === 1) return encodeWebpStill(frames[0].rgba, width, height, s);
  const codec = await webp();
  const tolerance = s.lossless ? (s.nearLossless < 100 ? Math.round((100 - s.nearLossless) / 12) : 0) : s.quality >= 90 ? 2 : s.quality >= 70 ? 4 : 7;
  const alpha = frames.some((f) => hasAlpha(f.rgba));
  const settings = optionsFor(s, alpha);
  // The lossless side of a mixed frame only has to be good enough to tell which is smaller, so it uses a quicker setting.
  const lossless = s.mixed && !s.lossless ? optionsFor({ ...s, lossless: true, nearLossless: 100, effort: Math.min(s.effort, 4) }, alpha) : null;
  const out: NewFrame[] = [];
  // What the viewer is looking at, as far as we know: the last pixels written, kept to compare the next frame against.
  const shown = new Uint8ClampedArray(frames[0].rgba.length);
  for (const [k, frame] of frames.entries()) {
    if (stopped?.()) throw new Error('Stopped');
    let box: [number, number, number, number] | null = [0, 0, width, height];
    if (k) box = changed(shown, frame.rgba, width, height, tolerance) ?? [0, 0, 1, 1];
    const [x, y, w, h] = box;
    const pixels = rect(frame.rgba, width, x, y, w, h);
    let encoded = await codec.encode({ data: pixels as Uint8ClampedArray, width: w, height: h }, settings);
    if (lossless) {
      const exact = await codec.encode({ data: pixels as Uint8ClampedArray, width: w, height: h }, lossless);
      if (exact.length < encoded.length) encoded = exact;
    }
    const part = stillParts(encoded);
    out.push({ x, y, width: w, height: h, duration: frame.delay, blend: false, dispose: false, data: part.data, hasAlpha: part.hasAlpha });
    for (let r = 0; r < h; r++) shown.set(frame.rgba.subarray(((y + r) * width + x) * 4, ((y + r) * width + x + w) * 4), ((y + r) * width + x) * 4);
    await breathe();
  }
  return buildWebp(width, height, s.repeats < 0 ? 1 : s.repeats === 0 ? 0 : s.repeats + 1, out);
}
