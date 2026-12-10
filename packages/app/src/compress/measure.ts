// How close a squeezed picture looks to the one it came from: SSIM (structural similarity, 1 is identical) and PSNR, worked
// out on a small sample so it costs a few milliseconds. See-through areas are laid over mid grey on both sides, and the
// transparency itself counts too, so a picture can't score well by losing its soft edges.

import { resize } from '../gifedit';

export interface Quality {
  /** 0 to 1. */
  ssim: number;
  /** Decibels. Infinity when nothing differs. */
  psnr: number;
}

const SIDE = 192;

function luma(rgba: Uint8ClampedArray, n: number): Float32Array {
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const r = rgba[i * 4] * a + 128 * (1 - a);
    const g = rgba[i * 4 + 1] * a + 128 * (1 - a);
    const b = rgba[i * 4 + 2] * a + 128 * (1 - a);
    out[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    out[n + i] = rgba[i * 4 + 3];
  }
  return out;
}

function ssimPlane(a: Float32Array, b: Float32Array, off: number, w: number, h: number, range: number): { ssim: number; se: number } {
  const c1 = (0.01 * range) ** 2;
  const c2 = (0.03 * range) ** 2;
  let total = 0;
  let windows = 0;
  let se = 0;
  for (let y = 0; y + 8 <= h; y += 4) {
    for (let x = 0; x + 8 <= w; x += 4) {
      let ma = 0;
      let mb = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        const k = off + (y + j) * w + x + i;
        ma += a[k];
        mb += b[k];
      }
      ma /= 64;
      mb /= 64;
      let va = 0;
      let vb = 0;
      let cov = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        const k = off + (y + j) * w + x + i;
        va += (a[k] - ma) ** 2;
        vb += (b[k] - mb) ** 2;
        cov += (a[k] - ma) * (b[k] - mb);
      }
      va /= 63;
      vb /= 63;
      cov /= 63;
      total += ((2 * ma * mb + c1) * (2 * cov + c2)) / ((ma * ma + mb * mb + c1) * (va + vb + c2));
      windows++;
    }
  }
  for (let k = 0; k < w * h; k++) se += (a[off + k] - b[off + k]) ** 2;
  return { ssim: windows ? total / windows : 1, se };
}

/** One pair of pictures of the same size. */
export function compare(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, height: number): Quality {
  const longest = Math.max(width, height);
  let w = width;
  let h = height;
  let x = a;
  let y = b;
  if (longest > SIDE) {
    w = Math.max(8, Math.round((width * SIDE) / longest));
    h = Math.max(8, Math.round((height * SIDE) / longest));
    x = resize(a, width, height, w, h);
    y = resize(b, width, height, w, h);
  }
  const n = w * h;
  const la = luma(x, n);
  const lb = luma(y, n);
  const colour = ssimPlane(la, lb, 0, w, h, 255);
  const alpha = ssimPlane(la, lb, n, w, h, 255);
  // Colour dominates; the see-through plane pulls the score down only when edges were damaged.
  const ssim = Math.min(1, colour.ssim * 0.8 + alpha.ssim * 0.2);
  const mse = (colour.se + alpha.se) / (2 * n);
  return { ssim, psnr: mse === 0 ? Infinity : 10 * Math.log10(255 ** 2 / mse) };
}

/** Average over several pairs (frames of a moving picture). */
export function average(list: Quality[]): Quality | null {
  if (!list.length) return null;
  const finite = list.map((q) => (q.psnr === Infinity ? 99 : q.psnr));
  const psnr = finite.reduce((s, v) => s + v, 0) / list.length;
  return { ssim: list.reduce((s, q) => s + q.ssim, 0) / list.length, psnr: psnr >= 99 ? Infinity : psnr };
}

/** Plain words for a person. */
export function qualityLabel(q: Quality | null): string {
  if (!q) return '';
  if (q.psnr === Infinity) return 'Identical to the original';
  if (q.ssim >= 0.985) return 'Looks the same';
  if (q.ssim >= 0.95) return 'Very close';
  if (q.ssim >= 0.9) return 'Good';
  if (q.ssim >= 0.8) return 'Visibly softer';
  return 'Rough';
}

/** Which frames of `count` to look at: first, last and a few between. */
export function sampleIndexes(count: number, most = 4): number[] {
  if (count <= most) return Array.from({ length: count }, (_, i) => i);
  return [...new Set(Array.from({ length: most }, (_, i) => Math.round((i * (count - 1)) / (most - 1))))];
}
