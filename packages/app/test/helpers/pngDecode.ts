// Reads back a PNG written by this app or by oxipng (not interlaced), to check that no pixel changed.
import { unzlibSync } from 'fflate';

export function decodePng(bytes: Uint8Array): { width: number; height: number; rgba: Uint8ClampedArray } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let depth = 8;
  let type = 6;
  let plte: number[] = [];
  let trns: number[] = [];
  const idat: Uint8Array[] = [];
  for (let at = 8; at < bytes.length; ) {
    const length = dv.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (name === 'IHDR') {
      width = dv.getUint32(at + 8);
      height = dv.getUint32(at + 12);
      depth = body[8];
      type = body[9];
      if (body[12] !== 0) throw new Error('interlaced');
    }
    if (name === 'PLTE') plte = [...body];
    if (name === 'tRNS') trns = [...body];
    if (name === 'IDAT') idat.push(body);
    at += 12 + length;
  }
  const raw = unzlibSync(Uint8Array.from(idat.flatMap((p) => [...p])));
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]!;
  const bpp = Math.max(1, (channels * depth) >> 3);
  const row = Math.ceil((width * channels * depth) / 8);
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (row + 1)];
    for (let i = 0; i < row; i++) {
      const x = raw[y * (row + 1) + 1 + i];
      const a = i >= bpp ? out[y * row + i - bpp] : 0;
      const b = y ? out[(y - 1) * row + i] : 0;
      const c = i >= bpp && y ? out[(y - 1) * row + i - bpp] : 0;
      let v = x;
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * row + i] = v & 255;
    }
  }
  const sample = (y: number, n: number) => {
    if (depth === 8) return out[y * row + n];
    const per = 8 / depth;
    return (out[y * row + Math.floor(n / per)] >> (8 - depth - (n % per) * depth)) & ((1 << depth) - 1);
  };
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const s = (k: number) => sample(y, x * channels + k);
      if (type === 6) rgba.set([s(0), s(1), s(2), s(3)], o);
      else if (type === 2) rgba.set([s(0), s(1), s(2), 255], o);
      else if (type === 4) rgba.set([s(0), s(0), s(0), s(1)], o);
      else if (type === 0) {
        const v = (s(0) * 255) / ((1 << depth) - 1);
        rgba.set([v, v, v, 255], o);
      } else {
        const i = s(0);
        rgba.set([plte[i * 3], plte[i * 3 + 1], plte[i * 3 + 2], i < trns.length ? trns[i] : 255], o);
      }
    }
  }
  return { width, height, rgba };
}
