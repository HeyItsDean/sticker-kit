// Limits that keep a hostile or broken file from exhausting memory, and the frame count the checks need.
// These are safety limits, not platform rules: a platform's own limits live in the app's profiles.

import type { MediaInfo } from './media';

/** Longest side, in pixels. Browsers refuse bigger canvases anyway. */
export const MAX_EDGE = 16384;
/** Pixels in one frame. 64 million is an 8000 × 8000 picture. */
export const MAX_PIXELS = 64_000_000;
/** Frames in a moving picture. */
export const MAX_FRAMES = 1500;
/** Longest video sticker, in milliseconds. Stickers are a few seconds; this only stops a whole film. */
export const MAX_VIDEO_MS = 60_000;
/** Longest soundbite, in milliseconds. They are snippets; this only stops a whole album. */
export const MAX_SOUND_MS = 300_000;
/** What every frame takes once decoded (width × height × 4 × frames). Stops a tiny file that unpacks into gigabytes. */
export const MAX_DECODED_BYTES = 1024 * 1024 * 1024;

const be32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le32 = (b: Uint8Array, at: number) => (le16(b, at) + le16(b, at + 2) * 0x10000) >>> 0;
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

/** How many frames a picture really holds, counted from its structure. A still is 1. */
export function countFrames(bytes: Uint8Array, info: Pick<MediaInfo, 'mime' | 'animated'>): number {
  if (!info.animated) return 1;
  if (info.mime === 'image/png') {
    for (let at = 8; at + 12 <= bytes.length; ) {
      const length = be32(bytes, at);
      const type = ascii(bytes, at + 4, 4);
      if (type === 'acTL' && length >= 8) return be32(bytes, at + 8);
      if (type === 'IDAT') break;
      at += 12 + length;
    }
    return 1;
  }
  if (info.mime === 'image/gif') {
    const flags = bytes[10];
    const table = (f: number) => (f & 0x80 ? 3 * (2 << (f & 7)) : 0);
    const skip = (at: number) => {
      while (at < bytes.length) {
        if (bytes[at] === 0) return at + 1;
        at += bytes[at] + 1;
      }
      return -1;
    };
    let at = 13 + table(flags);
    let frames = 0;
    while (at > 0 && at < bytes.length && bytes[at] !== 0x3b) {
      if (bytes[at] === 0x21) at = skip(at + 2);
      else if (bytes[at] === 0x2c && at + 10 < bytes.length) {
        at = skip(at + 10 + table(bytes[at + 9]) + 1);
        if (at !== -1) frames++;
        // Stop counting as soon as it is past the limit: there is no need to walk the rest.
        if (frames > MAX_FRAMES) return frames;
      } else break;
    }
    return frames;
  }
  if (info.mime === 'image/webp') {
    let frames = 0;
    for (let at = 12; at + 8 <= bytes.length; ) {
      const size = le32(bytes, at + 4);
      if (ascii(bytes, at, 4) === 'ANMF') frames++;
      at += 8 + size + (size & 1);
    }
    return frames;
  }
  return 1;
}

/** Why a picture is too big to take safely, in a few words, or null when it is fine. */
export function whyUnsafe(bytes: Uint8Array, info: MediaInfo): string | null {
  if (info.width > MAX_EDGE || info.height > MAX_EDGE) return `Wider or taller than ${MAX_EDGE.toLocaleString('en-US')} pixels`;
  if (info.width * info.height > MAX_PIXELS) return `More than ${MAX_PIXELS / 1_000_000} million pixels`;
  if (info.mime.startsWith('audio/')) return info.durationMs !== undefined && info.durationMs > MAX_SOUND_MS ? 'Longer than 5 minutes' : null;
  if (info.mime.startsWith('video/')) return info.durationMs !== undefined && info.durationMs > MAX_VIDEO_MS ? 'Longer than 60 seconds' : null;
  const frames = countFrames(bytes, info);
  if (frames > MAX_FRAMES) return `More than ${MAX_FRAMES.toLocaleString('en-US')} frames`;
  if (info.width * info.height * 4 * frames > MAX_DECODED_BYTES) return 'Would use too much memory to open';
  return null;
}
