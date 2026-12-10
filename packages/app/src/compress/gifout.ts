// Writing a GIF the way a tool like gifsicle does: one shared palette, and after the first frame only the box that changed.
// Pixels that look the same as before are written as "see-through", which a GIF leaves as it was, and long runs of the
// same value squeeze to almost nothing. A sticker that moves over nothing shrinks a lot this way.
//
// A GIF cannot make a drawn pixel clear again except by wiping a whole box ("restore to background"), so for every frame
// the writer weighs the ways of getting there (leave it, wipe the last box, wipe the whole picture) and takes the cheapest.

import { CLEAR, applyColors, buildPalette, type Dither } from './palette';
import type { Frame } from './frames';

export interface GifOptions {
  colors: number;
  /** Pixels less opaque than this (1 to 255) are see-through. Default 128. */
  alphaCutoff?: number;
  dither: Dither;
  /** Colours closer than this to what is already on screen count as unchanged. 0 keeps every difference. */
  smoothing: number;
  /** -1 plays once, 0 forever, otherwise repeats after the first play. */
  repeats: number;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** GIF's flavour of LZW: codes grow from `min + 1` bits up to 12, and the table is cleared when it fills. */
function lzw(pixels: Uint8Array, min: number): number[] {
  const clear = 1 << min;
  const end = clear + 1;
  const out: number[] = [];
  let bits = 0;
  let acc = 0;
  let size = min + 1;
  let next = end + 1;
  let table = new Map<number, number>();
  const put = (code: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(acc & 255);
      acc >>>= 8;
      bits -= 8;
    }
  };
  put(clear);
  let prefix = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const c = pixels[i];
    const key = (prefix << 8) | c;
    const hit = table.get(key);
    if (hit !== undefined) {
      prefix = hit;
      continue;
    }
    put(prefix);
    if (next < 4096) {
      table.set(key, next++);
      if (next - 1 === 1 << size && size < 12) size++;
    } else {
      put(clear);
      table = new Map();
      next = end + 1;
      size = min + 1;
    }
    prefix = c;
  }
  put(prefix);
  put(end);
  if (bits > 0) out.push(acc & 255);
  return out;
}

const word = (n: number) => [n & 255, (n >> 8) & 255];

function boundsOf(a: Uint8Array, b: Uint8Array | null, width: number, height: number): Box | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (b ? a[i] !== b[i] : a[i] !== CLEAR) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

const area = (b: Box | null) => (b ? b.w * b.h : 1);

export function encodeGifSmall(frames: Frame[], width: number, height: number, o: GifOptions): Uint8Array {
  const palette = buildPalette(frames, o.colors - 1, o.alphaCutoff);
  const table = palette.colors;
  const tolerance = o.smoothing * o.smoothing * 9;
  const size = width * height;
  const want = frames.map((f) => applyColors(f.rgba, width, height, palette, o.dither));
  const full: Box = { x: 0, y: 0, w: width, h: height };

  // A GIF colour table has at least 4 entries (the smallest LZW code size is 2), even when a picture has two colours.
  let length = 4;
  while (length < table.length) length *= 2;
  const min = Math.max(2, Math.log2(length));
  const bytes: number[] = [...Array.from('GIF89a', (c) => c.charCodeAt(0)), ...word(width), ...word(height), 0x80 | (7 << 4) | (min - 1), 0, 0];
  for (let i = 0; i < length; i++) bytes.push(...(table[i] ?? [0, 0, 0]));
  if (o.repeats >= 0) bytes.push(0x21, 0xff, 11, ...Array.from('NETSCAPE2.0', (c) => c.charCodeAt(0)), 3, 1, ...word(o.repeats), 0);

  /** The frame as it will be shown, given what is on screen before it. Pixels near enough to what is there stay as they are. */
  const settle = (target: Uint8Array, before: Uint8Array): Uint8Array => {
    if (!tolerance) return target;
    const out = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      const t = target[i];
      const p = before[i];
      if (t !== p && t !== CLEAR && p !== CLEAR) {
        const a = table[t];
        const b = table[p];
        if ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 <= tolerance) {
          out[i] = p;
          continue;
        }
      }
      out[i] = t;
    }
    return out;
  };
  /** A frame can only be drawn if nothing has to go back to clear that isn't clear already. */
  const possible = (shown: Uint8Array, before: Uint8Array) => {
    for (let i = 0; i < size; i++) if (shown[i] === CLEAR && before[i] !== CLEAR) return false;
    return true;
  };

  interface Pending {
    shown: Uint8Array;
    before: Uint8Array;
    box: Box;
    delay: number;
  }
  const emit = (p: Pending, dispose: number) => {
    const { box, shown, before } = p;
    const data = new Uint8Array(box.w * box.h);
    for (let y = 0; y < box.h; y++) {
      for (let x = 0; x < box.w; x++) {
        const i = (box.y + y) * width + box.x + x;
        data[y * box.w + x] = shown[i] === before[i] ? CLEAR : shown[i];
      }
    }
    bytes.push(0x21, 0xf9, 4, (dispose << 2) | 1, ...word(Math.round(p.delay / 10)), CLEAR, 0);
    bytes.push(0x2c, ...word(box.x), ...word(box.y), ...word(box.w), ...word(box.h), 0, min);
    const packed = lzw(data, min);
    for (let i = 0; i < packed.length; i += 255) {
      const part = packed.slice(i, i + 255);
      bytes.push(part.length, ...part);
    }
    bytes.push(0);
  };

  const blank = new Uint8Array(size);
  let pending: Pending | null = null;
  frames.forEach((frame, k) => {
    if (!pending) {
      // The first frame draws onto a clear screen.
      const box = boundsOf(want[0], null, width, height) ?? { x: 0, y: 0, w: 1, h: 1 };
      pending = { shown: want[0], before: blank, box, delay: frame.delay };
      return;
    }
    const prev: Pending = pending;
    // The three ways to arrive at this frame.
    const keep = settle(want[k], prev.shown);
    const wiped = prev.shown.slice();
    for (let y = prev.box.y; y < prev.box.y + prev.box.h; y++) wiped.fill(CLEAR, y * width + prev.box.x, y * width + prev.box.x + prev.box.w);
    const afterWipe = settle(want[k], wiped);
    type Way = { dispose: number; widen: boolean; before: Uint8Array; shown: Uint8Array; cost: number };
    const ways: Way[] = [];
    if (possible(keep, prev.shown)) ways.push({ dispose: 1, widen: false, before: prev.shown, shown: keep, cost: area(boundsOf(keep, prev.shown, width, height)) });
    if (possible(afterWipe, wiped)) ways.push({ dispose: 2, widen: false, before: wiped, shown: afterWipe, cost: area(boundsOf(afterWipe, wiped, width, height)) });
    // Wiping the whole picture always works, at the price of the previous frame covering everything.
    ways.push({ dispose: 2, widen: true, before: blank, shown: want[k], cost: area(boundsOf(want[k], null, width, height)) + size / 8 });
    const way = ways.reduce((a, b) => (b.cost < a.cost ? b : a));
    if (way.widen) prev.box = full;
    emit(prev, way.dispose);
    pending = { shown: way.shown, before: way.before, box: boundsOf(way.shown, way.before, width, height) ?? { x: 0, y: 0, w: 1, h: 1 }, delay: frame.delay };
  });
  if (pending) emit(pending, 1);
  bytes.push(0x3b);
  return Uint8Array.from(bytes);
}

/** A GIF stores time in hundredths of a second. This rounds each frame, carrying the remainder forward so the total stays right. */
export function gifTimes(frames: Frame[]): Frame[] {
  let carry = 0;
  return frames.map((f) => {
    const want = f.delay + carry;
    // Browsers play anything under 2 hundredths as 10, so never go lower than 2.
    const cs = Math.max(2, Math.min(65535, Math.round(want / 10)));
    carry = want - cs * 10;
    return { rgba: f.rgba, delay: cs * 10 };
  });
}
