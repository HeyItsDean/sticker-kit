// Writing PNG and animated PNG (APNG), by hand. Two ways to store the colours: all of them (RGBA), or a palette
// of up to 256 chosen colours, which is how pngquant makes pictures much smaller. APNG frames after the first only
// store the part of the picture that changed.

import { zlibSync } from 'fflate';
import { CLEAR, applyColors, buildPalette, type Dither } from './palette';
import type { Frame } from './frames';

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, ...parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(12 + length);
  out.set(be32(length));
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  out.set(be32(crc(out.subarray(4, 8 + length))), 8 + length);
  return out;
}

/** PNG's row filters. For each row the one that leaves the smallest numbers is used, which helps the compressor. */
function filtered(raw: Uint8Array, width: number, height: number, bpp: number, adaptive: boolean): Uint8Array {
  const row = width * bpp;
  const out = new Uint8Array((row + 1) * height);
  const candidates = adaptive ? [0, 1, 2, 3, 4] : [0];
  const trial = new Uint8Array(row);
  for (let y = 0; y < height; y++) {
    let best = 0;
    let bestScore = Infinity;
    let bestRow: Uint8Array | null = null;
    for (const f of candidates) {
      let score = 0;
      for (let i = 0; i < row; i++) {
        const a = i >= bpp ? raw[y * row + i - bpp] : 0;
        const b = y ? raw[(y - 1) * row + i] : 0;
        const c = i >= bpp && y ? raw[(y - 1) * row + i - bpp] : 0;
        const x = raw[y * row + i];
        let v: number;
        if (f === 0) v = x;
        else if (f === 1) v = x - a;
        else if (f === 2) v = x - b;
        else if (f === 3) v = x - ((a + b) >> 1);
        else {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
        v &= 255;
        trial[i] = v;
        score += v < 128 ? v : 256 - v;
        if (score >= bestScore) break;
      }
      if (score < bestScore) {
        bestScore = score;
        best = f;
        bestRow = bestRow ?? new Uint8Array(row);
        bestRow.set(trial);
      }
    }
    out[y * (row + 1)] = best;
    out.set(bestRow!, y * (row + 1) + 1);
  }
  return out;
}

export interface PngOptions {
  /** Colours in the palette. 0 stores every colour (RGBA). */
  colors: number;
  dither: Dither;
  /** Colours this close to the previous frame's count as unchanged (animated only). */
  smoothing: number;
  /** -1 plays once, 0 forever, otherwise repeats after the first play. */
  repeats: number;
  /** Palette only: pixels less opaque than this (1 to 255) are see-through. Default 128. */
  alphaCutoff?: number;
  /** Called for each frame with the pixels exactly as the file will show them (used to measure quality). */
  shown?: (index: number, rgba: Uint8ClampedArray) => void;
}

const SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

interface Piece {
  x: number;
  y: number;
  w: number;
  h: number;
  /** One byte per pixel (palette) or four (RGBA), for the rectangle only. */
  data: Uint8Array;
}

function crop(src: Uint8Array | Uint8ClampedArray, width: number, bpp: number, x: number, y: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * bpp);
  for (let r = 0; r < h; r++) out.set(src.subarray(((y + r) * width + x) * bpp, ((y + r) * width + x + w) * bpp), r * w * bpp);
  return out;
}

/**
 * A still with at most 256 different colours-with-opacity stored as a palette PNG that keeps every pixel exactly, soft edges
 * included (each palette entry carries its own opacity). Line art and flat cartoons are often this few. Null when there are more.
 */
function exactPalettePng(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array | null {
  const index = new Map<number, number>();
  const entries: number[][] = [];
  const pixels = new Uint8Array(width * height);
  for (let i = 0; i < pixels.length; i++) {
    const a = rgba[i * 4 + 3];
    // Fully see-through pixels all look the same, whatever colour they hide.
    const key = a === 0 ? 0 : ((rgba[i * 4] << 24) | (rgba[i * 4 + 1] << 16) | (rgba[i * 4 + 2] << 8) | a) >>> 0;
    let at = index.get(key);
    if (at === undefined) {
      if (entries.length === 256) return null;
      at = entries.length;
      index.set(key, at);
      entries.push(a === 0 ? [0, 0, 0, 0] : [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], a]);
    }
    pixels[i] = at;
  }
  // Entries that are not fully opaque go first, so the opacity table only has to list them.
  const order = entries.map((_, i) => i).sort((x, y) => (entries[x][3] === 255 ? 1 : 0) - (entries[y][3] === 255 ? 1 : 0));
  const remap = new Uint8Array(entries.length);
  order.forEach((from, to) => (remap[from] = to));
  for (let i = 0; i < pixels.length; i++) pixels[i] = remap[pixels[i]];
  const sorted = order.map((i) => entries[i]);
  const clear = sorted.filter((e) => e[3] !== 255).length;
  const head = Uint8Array.from([...be32(width), ...be32(height), 8, 3, 0, 0, 0]);
  const parts: Uint8Array[] = [SIGNATURE, chunk('IHDR', head), chunk('PLTE', Uint8Array.from(sorted.flatMap((e) => [e[0], e[1], e[2]])))];
  if (clear) parts.push(chunk('tRNS', Uint8Array.from(sorted.slice(0, clear).map((e) => e[3]))));
  parts.push(chunk('IDAT', zlibSync(filtered(pixels, width, height, 1, false), { level: 9, mem: 9 })), chunk('IEND'));
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of parts) {
    out.set(x, at);
    at += x.length;
  }
  return out;
}

/** One or more frames as PNG (one frame) or APNG (several). */
export function encodePng(frames: Frame[], width: number, height: number, o: PngOptions): Uint8Array {
  const moving = frames.length > 1;
  // A plain still with few enough colours is stored as an exact palette: the same pixels in a smaller file.
  if (!moving && o.colors === 0) {
    const exact = exactPalettePng(frames[0].rgba, width, height);
    if (exact) {
      o.shown?.(0, frames[0].rgba);
      return exact;
    }
  }
  const indexed = o.colors > 0;
  const palette = indexed ? buildPalette(frames, Math.min(255, o.colors - 1), o.alphaCutoff) : null;
  const bpp = indexed ? 1 : 4;
  const tolerance = o.smoothing * o.smoothing * 3;

  // What each frame looks like in its stored form, with unchanged-looking pixels carried over from before.
  const stored: Uint8Array[] = [];
  const pieces: Piece[] = [];
  frames.forEach((f, k) => {
    const now: Uint8Array = indexed ? applyColors(f.rgba, width, height, palette!, o.dither) : new Uint8Array(f.rgba.buffer, f.rgba.byteOffset, f.rgba.length);
    const before = k ? stored[k - 1] : null;
    let current = now;
    if (before && tolerance) {
      current = now.slice();
      const n = width * height;
      for (let i = 0; i < n; i++) {
        let near = true;
        if (indexed) {
          const a = palette!.colors[now[i]];
          const b = palette!.colors[before[i]];
          near = now[i] === before[i] || (now[i] !== CLEAR && before[i] !== CLEAR && (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 <= tolerance * 3);
        } else {
          near = true;
          for (let c = 0; c < 4; c++) if (Math.abs(now[i * 4 + c] - before[i * 4 + c]) > o.smoothing) near = false;
        }
        if (near) for (let c = 0; c < bpp; c++) current[i * bpp + c] = before[i * bpp + c];
      }
    }
    stored.push(current);
    if (o.shown) {
      if (palette) {
        const px = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < width * height; i++) {
          const c = palette.colors[current[i]];
          px[i * 4] = c[0];
          px[i * 4 + 1] = c[1];
          px[i * 4 + 2] = c[2];
          px[i * 4 + 3] = current[i] === CLEAR ? 0 : 255;
        }
        o.shown(k, px);
      } else o.shown(k, new Uint8ClampedArray(current.buffer.slice(current.byteOffset, current.byteOffset + current.length)));
    }
    let [x0, y0, x1, y1] = [0, 0, width, height];
    if (before) {
      x0 = width;
      y0 = height;
      x1 = 0;
      y1 = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * bpp;
          let differs = false;
          for (let c = 0; c < bpp; c++) if (current[i + c] !== before[i + c]) differs = true;
          if (differs) {
            if (x < x0) x0 = x;
            if (x + 1 > x1) x1 = x + 1;
            if (y < y0) y0 = y;
            if (y + 1 > y1) y1 = y + 1;
          }
        }
      }
      // Nothing changed: a single pixel keeps the frame (and its time) in the file.
      if (x1 <= x0) [x0, y0, x1, y1] = [0, 0, 1, 1];
    }
    pieces.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, data: crop(current, width, bpp, x0, y0, x1 - x0, y1 - y0) });
  });

  const head = Uint8Array.from([...be32(width), ...be32(height), 8, indexed ? 3 : 6, 0, 0, 0]);
  const parts: Uint8Array[] = [SIGNATURE, chunk('IHDR', head)];
  if (palette) {
    const entries = palette.colors;
    parts.push(chunk('PLTE', Uint8Array.from(entries.flat())));
    // Entry 0 is clear; everything else is solid, so only the first value is stored.
    parts.push(chunk('tRNS', Uint8Array.from([0])));
  }
  if (moving) parts.push(chunk('acTL', Uint8Array.from([...be32(frames.length), ...be32(o.repeats < 0 ? 1 : o.repeats === 0 ? 0 : o.repeats + 1)])));
  let sequence = 0;
  pieces.forEach((p, k) => {
    const packed = zlibSync(filtered(p.data, p.w, p.h, bpp, !indexed), { level: 9, mem: 9 });
    if (moving) {
      const delay = Math.max(1, Math.min(65535, Math.round(frames[k].delay)));
      parts.push(chunk('fcTL', Uint8Array.from([...be32(sequence++), ...be32(p.w), ...be32(p.h), ...be32(p.x), ...be32(p.y), delay >> 8, delay & 255, 3, 232, 0, 0])));
    }
    if (k === 0) parts.push(chunk('IDAT', packed));
    else parts.push(chunk('fdAT', Uint8Array.from(be32(sequence++)), packed));
  });
  parts.push(chunk('IEND'));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
