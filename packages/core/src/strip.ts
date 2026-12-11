// Takes private details out of a picture without touching its pixels: camera and location (EXIF/GPS), embedded text,
// editing history and thumbnails. What shows the picture correctly stays: colour profile, animation, transparency and,
// for a JPEG, which way up it goes.

import type { MediaInfo } from './media';

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const be32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le32 = (b: Uint8Array, at: number) => (le16(b, at) + le16(b, at + 2) * 0x10000) >>> 0;

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The pieces a PNG keeps for display. Text, time, EXIF, and the like are the ones that go. */
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);

function png(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let dropped = false;
  for (let at = 8; at + 12 <= b.length; ) {
    const length = be32(b, at);
    const end = at + 12 + length;
    if (end > b.length) return b;
    if (PNG_DROP.has(ascii(b, at + 4, 4))) dropped = true;
    else parts.push(b.subarray(at, end));
    at = end;
  }
  return dropped ? join(parts) : b;
}

/** A tiny EXIF block that says only which way up the picture is. Without it, a rotated photo would show sideways. */
function orientationOnly(orientation: number): Uint8Array {
  return Uint8Array.from([
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // APP1, length 34, "Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF, first directory at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation, SHORT
    0x00, 0x00, 0x00, 0x00, // no next directory
  ]);
}

/** The orientation an EXIF block states, 1 to 8, or 1. */
function exifOrientation(b: Uint8Array, start: number, end: number): number {
  const tiff = start + 6;
  if (end - tiff < 8) return 1;
  const little = b[tiff] === 0x49;
  const r16 = (at: number) => (little ? le16(b, at) : be16(b, at));
  const r32 = (at: number) => (little ? le32(b, at) : be32(b, at));
  const dir = tiff + r32(tiff + 4);
  if (dir + 2 > end) return 1;
  const n = r16(dir);
  for (let i = 0; i < n && dir + 2 + i * 12 + 12 <= end; i++) {
    const entry = dir + 2 + i * 12;
    if (r16(entry) === 0x0112) {
      const v = r16(entry + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

function jpeg(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation = 1;
  let dropped = false;
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xda) break;
    const end = at + 2 + be16(b, at + 2);
    if (end > b.length) return b;
    const isExif = marker === 0xe1 && ascii(b, at + 4, 4) === 'Exif';
    if (isExif) orientation = exifOrientation(b, at + 4, end);
    // Keep the JFIF header, colour profile (APP2), Adobe colour flag (APP14) and everything that builds the picture.
    const keep = marker === 0xe0 || marker === 0xe2 || marker === 0xee || !(marker === 0xe1 || marker === 0xed || marker === 0xfe || (marker > 0xe2 && marker <= 0xef));
    if (keep) parts.push(b.subarray(at, end));
    else dropped = true;
    at = end;
  }
  if (!dropped) return b;
  if (orientation !== 1) parts.splice(1, 0, orientationOnly(orientation));
  parts.push(b.subarray(at));
  return join(parts);
}

function gif(b: Uint8Array): Uint8Array {
  const table = (f: number) => (f & 0x80 ? 3 * (2 << (f & 7)) : 0);
  const skip = (at: number) => {
    while (at < b.length) {
      if (b[at] === 0) return at + 1;
      at += b[at] + 1;
    }
    return -1;
  };
  const parts: Uint8Array[] = [];
  let dropped = false;
  let at = 13 + table(b[10]);
  parts.push(b.subarray(0, at));
  while (at < b.length && b[at] !== 0x3b) {
    let end: number;
    if (b[at] === 0x21) {
      end = skip(at + 2);
      if (end === -1) return b;
      const label = b[at + 1];
      // Comments and plain text go. The loop count (NETSCAPE) stays, and so do timing and transparency.
      const app = label === 0xff ? ascii(b, at + 3, Math.min(b[at + 2], 11)) : '';
      const drop = label === 0xfe || label === 0x01 || (label === 0xff && app !== 'NETSCAPE2.0' && app !== 'ANIMEXTS1.0');
      if (drop) dropped = true;
      else parts.push(b.subarray(at, end));
    } else if (b[at] === 0x2c && at + 10 < b.length) {
      end = skip(at + 10 + table(b[at + 9]) + 1);
      if (end === -1) return b;
      parts.push(b.subarray(at, end));
    } else return b;
    at = end;
  }
  if (!dropped) return b;
  parts.push(b.subarray(at));
  return join(parts);
}

function webp(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let dropped = false;
  for (let at = 12; at + 8 <= b.length; ) {
    const size = le32(b, at + 4);
    const end = at + 8 + size + (size & 1);
    if (end > b.length + 1) return b;
    const kind = ascii(b, at, 4);
    if (kind === 'EXIF' || kind === 'XMP ') dropped = true;
    else parts.push(b.slice(at, Math.min(end, b.length)));
    at = end;
  }
  if (!dropped) return b;
  const body = join(parts);
  // The extended header says which chunks exist: clear the EXIF (bit 3) and XMP (bit 2) flags.
  if (ascii(body, 0, 4) === 'VP8X') body[8] &= ~0x0c;
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12));
  out.set(body, 12);
  const size = out.length - 8;
  out[4] = size & 0xff;
  out[5] = (size >>> 8) & 0xff;
  out[6] = (size >>> 16) & 0xff;
  out[7] = (size >>> 24) & 0xff;
  return out;
}

/** The same picture without its private details. Returns the bytes unchanged when there is nothing to take out. */
export function stripMetadata(bytes: Uint8Array, info: Pick<MediaInfo, 'mime'>): Uint8Array {
  try {
    switch (info.mime) {
      case 'image/png':
        return png(bytes);
      case 'image/jpeg':
        return jpeg(bytes);
      case 'image/gif':
        return gif(bytes);
      case 'image/webp':
        return webp(bytes);
      default:
        // Video files are kept as they are.
        return bytes;
    }
  } catch {
    // A file that can't be walked is kept as it is rather than lost.
  }
  return bytes;
}
