// Takes private details out of a picture or video without touching its pixels: camera and location (EXIF/GPS), embedded
// text, XMP, editing history, thumbnails, maker notes, trailing bytes after the picture ends. Each format keeps an
// ALLOW list of what shows it correctly (colour profile, animation, transparency, loop count, JPEG orientation); anything
// not on the list goes, so a chunk we have never heard of cannot carry something private through.

import type { MediaInfo } from './media';
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { stripWav } from './audio';
import { stripVideo } from './strip-video';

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

/** Optional PNG chunks kept for display. Every required chunk (capital first letter) is kept too. Everything else goes:
 * text, time, EXIF, C2PA/credentials, vendor blocks, thumbnails. */
const PNG_KEEP = new Set(['gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'bKGD', 'tRNS', 'hIST', 'cICP', 'mDCv', 'cLLi', 'acTL', 'fcTL', 'fdAT']);

function png(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let dropped = false;
  for (let at = 8; at + 12 <= b.length; ) {
    const length = be32(b, at);
    const end = at + 12 + length;
    if (end > b.length) return b;
    const type = ascii(b, at + 4, 4);
    const required = type.charCodeAt(0) < 0x61;
    if (required || PNG_KEEP.has(type)) parts.push(b.subarray(at, end));
    else dropped = true;
    at = end;
    if (type === 'IEND') {
      // Anything after the end of the picture is not part of it.
      if (at < b.length) dropped = true;
      break;
    }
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

const isAscii = (b: Uint8Array, at: number, text: string) => ascii(b, at, text.length) === text;

/** The turn a JPEG's EXIF note asks for, 1 to 8 (1 when there is none or it is not a JPEG). */
export function jpegOrientation(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return 1;
    const end = at + 2 + be16(b, at + 2);
    if (end > b.length) return 1;
    if (marker === 0xe1 && isAscii(b, at + 4, 'Exif')) return exifOrientation(b, at + 4, end);
    at = end;
  }
  return 1;
}

function jpeg(b: Uint8Array): Uint8Array {
  if (b[0] !== 0xff || b[1] !== 0xd8) return b;
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation = 1;
  let changed = false;
  let at = 2;
  while (at + 2 <= b.length) {
    if (b[at] !== 0xff) return b;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      changed = true;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(b.subarray(at, at + 2));
      at += 2;
      // Appended data after the end of the picture (second images, thumbnails, vendor blocks) is cut off.
      if (at < b.length) changed = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(b.subarray(at, at + 2));
      at += 2;
      continue;
    }
    if (at + 4 > b.length) return b;
    const end = at + 2 + be16(b, at + 2);
    if (end > b.length) return b;
    if (marker === 0xe1 && isAscii(b, at + 4, 'Exif')) orientation = exifOrientation(b, at + 4, end);
    let keep = true;
    if (marker === 0xe0) {
      // JFIF header stays, but its small embedded thumbnail does not. JFXX (extension thumbnails) goes.
      if (isAscii(b, at + 4, 'JFIF\0') && end - at >= 18) {
        const header = b.slice(at, at + 18);
        header[2] = 0;
        header[3] = 16;
        header[16] = 0;
        header[17] = 0;
        if (end - at !== 18 || b[at + 16] || b[at + 17]) changed = true;
        parts.push(header);
        keep = false;
        at = end;
        continue;
      }
      keep = false;
    } else if (marker === 0xe2) keep = isAscii(b, at + 4, 'ICC_PROFILE\0'); // not MPF or FlashPix
    else if (marker === 0xee) keep = isAscii(b, at + 4, 'Adobe');
    else if (marker === 0xfe || (marker >= 0xe1 && marker <= 0xef)) keep = false; // comments, EXIF, XMP, Photoshop, vendors
    if (keep) parts.push(b.subarray(at, end));
    else changed = true;
    at = end;
    if (marker === 0xda) {
      // The compressed picture runs until the next real marker.
      const from = at;
      while (at + 1 < b.length && !(b[at] === 0xff && b[at + 1] !== 0 && b[at + 1] !== 0xff && !(b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7))) at++;
      if (at + 1 >= b.length) at = b.length;
      parts.push(b.subarray(from, at));
    }
  }
  if (!changed) return b;
  if (orientation !== 1) parts.splice(1, 0, orientationOnly(orientation));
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
  // The picture ends at the trailer byte; anything after it is cut off.
  if (b[at] !== 0x3b) return b;
  if (at + 1 < b.length) dropped = true;
  if (!dropped) return b;
  parts.push(b.subarray(at, at + 1));
  return join(parts);
}

/** WebP chunks that build the picture. EXIF, XMP and anything unknown go. */
const WEBP_KEEP = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

function webp(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  const limit = Math.min(b.length, 8 + le32(b, 4));
  let dropped = b.length > limit + 1;
  for (let at = 12; at + 8 <= limit; ) {
    const size = le32(b, at + 4);
    const end = at + 8 + size + (size & 1);
    if (end > limit + 1) return b;
    if (WEBP_KEEP.has(ascii(b, at, 4))) parts.push(b.slice(at, Math.min(end, limit)));
    else dropped = true;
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
      case 'video/mp4':
      case 'video/webm':
        return stripVideo(bytes, info.mime);
      case 'audio/mp4':
        return stripVideo(bytes, 'video/mp4');
      case 'audio/webm':
        return stripVideo(bytes, 'video/webm');
      case 'audio/wav':
        return stripWav(bytes);
      default:
        return bytes;
    }
  } catch {
    // A file that can't be walked is kept as it is rather than lost.
  }
  return bytes;
}

/**
 * A Lottie animation (JSON, or gzipped as a .tgs) without its author, description, keywords, theme colour and generator
 * notes. The drawing is untouched. Anything that is not readable Lottie JSON comes back unchanged.
 */
export function stripLottie(bytes: Uint8Array): Uint8Array {
  try {
    const zipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
    const text = strFromU8(zipped ? gunzipSync(bytes) : bytes);
    const json = JSON.parse(text);
    if (typeof json !== 'object' || json === null || typeof json.meta !== 'object' || json.meta === null) return bytes;
    for (const key of ['a', 'd', 'k', 'tc', 'g', 'author', 'description', 'keywords', 'generator']) delete json.meta[key];
    const out = strToU8(JSON.stringify(json));
    return zipped ? gzipSync(out) : out;
  } catch {
    return bytes;
  }
}
