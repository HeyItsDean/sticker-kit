import { inspectSound, isSoundMime } from './audio';
import { inspectVideo } from './video';

export type Mime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'video/mp4' | 'video/webm' | 'audio/mp4' | 'audio/webm' | 'audio/wav';
export type Ext = 'png' | 'jpg' | 'gif' | 'webp' | 'mp4' | 'webm' | 'm4a' | 'weba' | 'wav';

export interface MediaInfo {
  mime: Mime;
  ext: Ext;
  width: number;
  height: number;
  animated: boolean;
  /** Video stickers: whether the file carries a soundtrack. Always true for a soundbite. */
  hasAudio?: boolean;
  /** Videos and soundbites, when the file says how long it runs. */
  durationMs?: number;
}

/**
 * Identifies a sticker file from its bytes. Returns null for anything that is
 * not a complete PNG, JPEG, GIF, WebP, MP4 or WebM, whatever its file name claims.
 */
export function inspectMedia(bytes: Uint8Array): MediaInfo | null {
  const info = png(bytes) ?? gif(bytes) ?? webp(bytes) ?? jpeg(bytes) ?? video(bytes) ?? sound(bytes);
  // A soundbite has no picture, so its size is 0 × 0.
  return info && ((info.width > 0 && info.height > 0) || isSoundMime(info.mime)) ? info : null;
}

const ascii = (b: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...b.subarray(at, at + length));

const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const be32 = (b: Uint8Array, at: number) => be16(b, at) * 0x10000 + be16(b, at + 2);
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le24 = (b: Uint8Array, at: number) => le16(b, at) | (b[at + 2] << 16);
const le32 = (b: Uint8Array, at: number) => le16(b, at) + le16(b, at + 2) * 0x10000;

/** A short video sticker. It always counts as moving; `hasAudio` says whether it has sound. */
function video(b: Uint8Array): MediaInfo | null {
  const v = inspectVideo(b);
  if (!v) return null;
  return {
    mime: v.mime,
    ext: v.ext,
    width: v.width,
    height: v.height,
    animated: true,
    hasAudio: v.hasAudio,
    ...(v.durationMs !== null && { durationMs: v.durationMs }),
  };
}

/** A soundbite: sound only, kept as WAV, M4A or an audio WebM. No picture, so width and height are 0. */
function sound(b: Uint8Array): MediaInfo | null {
  const s = inspectSound(b);
  if (!s) return null;
  return { mime: s.mime, ext: s.ext, width: 0, height: 0, animated: false, hasAudio: true, ...(s.durationMs !== null && { durationMs: s.durationMs }) };
}

export const isVideoMime = (mime: string): boolean => mime === 'video/mp4' || mime === 'video/webm';

function png(b: Uint8Array): MediaInfo | null {
  if (b.length < 33 || be32(b, 0) !== 0x89504e47 || be32(b, 4) !== 0x0d0a1a0a) return null;
  if (ascii(b, 12, 4) !== 'IHDR') return null;
  let frames = 1;
  let hasPixels = false;
  for (let at = 8; at + 12 <= b.length; ) {
    const length = be32(b, at);
    const type = ascii(b, at + 4, 4);
    if (at + 12 + length > b.length) return null;
    if (type === 'acTL' && length >= 8) frames = be32(b, at + 8);
    if (type === 'IDAT') hasPixels = true;
    if (type === 'IEND') {
      if (!hasPixels) return null;
      return { mime: 'image/png', ext: 'png', width: be32(b, 16), height: be32(b, 20), animated: frames > 1 };
    }
    at += 12 + length;
  }
  return null;
}

function gif(b: Uint8Array): MediaInfo | null {
  const magic = ascii(b, 0, 6);
  if (b.length < 14 || (magic !== 'GIF87a' && magic !== 'GIF89a')) return null;
  const tableSize = (flags: number) => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
  // Data is stored as length-prefixed sub-blocks ending with a zero length.
  const skipSubBlocks = (at: number): number => {
    while (at < b.length) {
      if (b[at] === 0) return at + 1;
      at += b[at] + 1;
    }
    return -1;
  };

  let at = 13 + tableSize(b[10]);
  let frames = 0;
  while (at < b.length && b[at] !== 0x3b && frames < 2) {
    if (b[at] === 0x21) {
      at = skipSubBlocks(at + 2);
    } else if (b[at] === 0x2c && at + 10 < b.length) {
      at = skipSubBlocks(at + 10 + tableSize(b[at + 9]) + 1);
      if (at !== -1) frames++;
    } else {
      break;
    }
    if (at === -1) break;
  }
  if (frames === 0) return null;
  return { mime: 'image/gif', ext: 'gif', width: le16(b, 6), height: le16(b, 8), animated: frames > 1 };
}

function webp(b: Uint8Array): MediaInfo | null {
  if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
  if (le32(b, 4) + 8 > b.length) return null;
  const base = { mime: 'image/webp', ext: 'webp' } as const;
  switch (ascii(b, 12, 4)) {
    case 'VP8X':
      return { ...base, width: le24(b, 24) + 1, height: le24(b, 27) + 1, animated: (b[20] & 0x02) !== 0 };
    case 'VP8L': {
      if (b[20] !== 0x2f) return null;
      const bits = le32(b, 21);
      return { ...base, width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, animated: false };
    }
    case 'VP8 ':
      if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
      return { ...base, width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff, animated: false };
    default:
      return null;
  }
}

function jpeg(b: Uint8Array): MediaInfo | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let size: { width: number; height: number } | null = null;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const length = be16(b, at + 2);
    // SOF0-SOF15, excluding DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (at + 9 > b.length) return null;
      size = { height: be16(b, at + 5), width: be16(b, at + 7) };
    }
    if (marker === 0xda) break;
    at += 2 + length;
  }
  if (!size) return null;
  // A complete file ends its image data with an end-of-image marker.
  for (let i = b.length - 2; i > at; i--) {
    if (b[i] === 0xff && b[i + 1] === 0xd9) return { mime: 'image/jpeg', ext: 'jpg', ...size, animated: false };
  }
  return null;
}

/**
 * Could these bytes be a Lottie animation (plain JSON, gzipped JSON as in .tgs, or a .lottie zip)? Only a look at the first
 * bytes, to tell an animation kept beside a sticker from junk. The app checks it properly before drawing it.
 */
export function looksLikeVector(b: Uint8Array): boolean {
  if (b.length > 18 && b[0] === 0x1f && b[1] === 0x8b) return true;
  if (b.length > 30 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return true;
  for (let i = 0; i < Math.min(b.length, 8); i++) {
    const c = b[i];
    if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || (i === 0 && c === 0xef) || (i === 1 && c === 0xbb) || (i === 2 && c === 0xbf)) continue;
    return c === 0x7b;
  }
  return false;
}
