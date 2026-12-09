// Outlines round a sticker's shape, worked out from exact distances rather than by stamping the picture round and round.
// Stamping leaves ragged, fuzzy edges. Measuring the distance from every pixel to the subject gives a clean edge
// that is smooth at any thickness. Pure arithmetic, so it is tested on its own.

export type OutlineStyle = 'sticker' | 'line' | 'double' | 'shadow' | 'glow';

export const OUTLINE_STYLES: { id: OutlineStyle; label: string }[] = [
  { id: 'sticker', label: 'Sticker' },
  { id: 'line', label: 'Line' },
  { id: 'double', label: 'Double' },
  { id: 'shadow', label: 'Shadow' },
  { id: 'glow', label: 'Glow' },
];

/** How far a style reaches past the band, as a share of the band's thickness. */
const REACH: Record<OutlineStyle, number> = { sticker: 0, line: 0, double: 0, shadow: 0.9, glow: 0.4 };

/** The band's thickness and the total margin to leave round the picture, in pixels. */
export function outlineSizes(width: number, height: number, outline: number, style: OutlineStyle = 'sticker'): { band: number; pad: number } {
  if (outline <= 0) return { band: 0, pad: 0 };
  const band = Math.max(2, Math.round(Math.min(width, height) * outline));
  return { band, pad: band + Math.ceil(band * REACH[style]) };
}

const FAR = 1e20;

/** Squared distance from every pixel to the nearest pixel where `feature` is set (Felzenszwalb and Huttenlocher, exact). */
function distanceSquared(feature: Uint8Array, width: number, height: number): Float64Array {
  const out = new Float64Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = feature[i] ? 0 : FAR;
  const size = Math.max(width, height);
  const f = new Float64Array(size);
  const d = new Float64Array(size);
  const v = new Int32Array(size);
  const z = new Float64Array(size + 1);

  const pass = (start: number, stride: number, count: number) => {
    for (let q = 0; q < count; q++) f[q] = out[start + q * stride];
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < count; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < count; q++) {
      while (z[k + 1] < q) k++;
      const dq = q - v[k];
      d[q] = dq * dq + f[v[k]];
    }
    for (let q = 0; q < count; q++) out[start + q * stride] = d[q];
  };

  for (let x = 0; x < width; x++) pass(x, width, height);
  for (let y = 0; y < height; y++) pass(y * width, 1, width);
  return out;
}

/** Distance in pixels from each pixel to the nearest feature pixel. Large where there is no feature at all. */
export function distances(feature: Uint8Array, width: number, height: number): Float32Array {
  const squared = distanceSquared(feature, width, height);
  const out = new Float32Array(squared.length);
  for (let i = 0; i < out.length; i++) out[i] = squared[i] >= FAR ? 1e9 : Math.sqrt(squared[i]);
  return out;
}

/** Closing: swell the shape by `k` pixels and shrink it back, which fills thin gaps and holes without changing its size. */
export function close(shape: Uint8Array, width: number, height: number, k: number): Uint8Array {
  if (k < 1) return shape;
  const near = distances(shape, width, height);
  const swollen = new Uint8Array(shape.length);
  for (let i = 0; i < shape.length; i++) swollen[i] = near[i] <= k ? 1 : 0;
  const empty = new Uint8Array(shape.length);
  for (let i = 0; i < shape.length; i++) empty[i] = swollen[i] ? 0 : 1;
  // An edge of the picture is not "empty": the shape may touch it, and must not be eaten there.
  const far = distances(empty, width, height);
  const out = new Uint8Array(shape.length);
  for (let i = 0; i < shape.length; i++) out[i] = far[i] > k || shape[i] ? 1 : 0;
  return out;
}

/** Share of a pixel covered when its centre is `inside` pixels inside an edge. Gives a one-pixel soft rim, so edges are smooth but not blurry. */
const cover = (inside: number) => Math.max(0, Math.min(1, inside + 0.5));

export interface OutlineSpec {
  style: OutlineStyle;
  /** Band thickness in pixels. */
  band: number;
  /** Colour as 0–255 red, green, blue. */
  colour: [number, number, number];
  /** Colour of the thin outer line on the Double style. */
  line: [number, number, number];
  /** Fill small gaps and holes so the edge is one clean shape. */
  smooth: boolean;
}

/** Threshold for "part of the subject". Faint fringes of a soft edge do not push the outline outward. */
const SOLID = 40;

/**
 * Builds the outline layer. `alpha` is the picture's transparency, `width` × `height`; the layer is
 * (width + 2·pad) × (height + 2·pad) RGBA with the picture meant to be drawn on top at (pad, pad).
 */
export function buildOutline(alpha: Uint8ClampedArray, width: number, height: number, pad: number, spec: OutlineSpec): Uint8ClampedArray {
  const w = width + pad * 2;
  const h = height + pad * 2;
  const solid = new Uint8Array(w * h);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (alpha[y * width + x] > SOLID) solid[(y + pad) * w + x + pad] = 1;

  const shape = spec.smooth ? close(solid, w, h, Math.max(1, Math.round(spec.band * 0.5))) : solid;
  const d = distances(shape, w, h);
  const out = new Uint8ClampedArray(w * h * 4);
  const { band } = spec;

  // Paints `colour` at `alphaValue` (0–1) under whatever is already in the pixel.
  const under = (i: number, colour: [number, number, number], alphaValue: number) => {
    if (alphaValue <= 0) return;
    const existing = out[i * 4 + 3] / 255;
    const total = existing + alphaValue * (1 - existing);
    for (let c = 0; c < 3; c++) out[i * 4 + c] = (out[i * 4 + c] * existing + colour[c] * alphaValue * (1 - existing)) / total;
    out[i * 4 + 3] = total * 255;
  };

  const lineWidth = Math.max(1.5, band * 0.22);
  const shadowOffset = band * 0.3;
  const blur = band * 0.9;
  let shadow: Float32Array | undefined;
  if (spec.style === 'shadow') {
    const moved = new Uint8Array(w * h);
    const dx = Math.round(shadowOffset * 0.6);
    const dy = Math.round(shadowOffset);
    // The shadow falls from the whole sticker, band included, so it is cast by the band's own shape.
    for (let i = 0; i < moved.length; i++) {
      if (d[i] <= band) {
        const x = (i % w) + dx;
        const y = Math.floor(i / w) + dy;
        if (x >= 0 && x < w && y >= 0 && y < h) moved[y * w + x] = 1;
      }
    }
    shadow = distances(moved, w, h);
  }

  for (let i = 0; i < d.length; i++) {
    const dist = d[i];
    switch (spec.style) {
      case 'sticker':
        under(i, spec.colour, cover(band - dist));
        break;
      case 'line':
        // A thin stroke right against the edge, on the outside.
        under(i, spec.colour, cover(lineWidth - dist) * cover(dist + 0.5));
        break;
      case 'double': {
        const outerLine = cover(band - dist) * cover(dist - (band - lineWidth));
        under(i, spec.line, outerLine);
        under(i, spec.colour, cover(band - lineWidth - dist));
        break;
      }
      case 'shadow': {
        under(i, spec.colour, cover(band - dist));
        const s = shadow![i];
        if (s < blur) under(i, [0, 0, 0], 0.4 * (1 - s / blur) ** 2);
        break;
      }
      case 'glow': {
        const reach = band * (1 + REACH.glow);
        if (dist < reach) under(i, spec.colour, 0.9 * (1 - dist / reach) ** 2);
        break;
      }
    }
  }
  return out;
}

export function parseColour(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
