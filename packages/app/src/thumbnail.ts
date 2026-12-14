import { isVideoMime, type Thumbnailer } from '@stickerkit/core';
import { toBlob } from './platform';

const EDGE = 256;

/**
 * A small still picture for the grid. Also the resting frame for animated
 * stickers, which only move on hover or focus. Works in a service worker.
 */
export const makeThumbnail: Thumbnailer = async (bytes, info) => {
  if (isVideoMime(info.mime)) {
    // A video's picture for the grid is one frame near the start; a device that can't decode it gets a plain card.
    const { videoFrame, videoCard } = await import('./video/frames');
    return videoFrame(bytes, info.mime, { side: EDGE, type: 'image/webp', quality: 0.85, second: 0.1 }).catch(() => videoCard(EDGE));
  }
  const scale = Math.min(1, EDGE / Math.max(info.width, info.height));
  // Small stills are already their own thumbnail.
  if (!info.animated && scale === 1 && bytes.length < 100_000) return null;
  // A phone photo carries a turn flag. Most browsers decode the picture upright, so the bitmap's own size is the one to
  // use (sizing from the file header squashed these). A decoder that leaves it sideways is turned by hand here.
  const turn = exifOrientation(bytes, info.mime);
  const bitmap = await createImageBitmap(toBlob(bytes, info.mime));
  const sideways = turn >= 5 && info.width !== info.height && bitmap.width === info.width && bitmap.height === info.height;
  const w = sideways ? bitmap.height : bitmap.width;
  const h = sideways ? bitmap.width : bitmap.height;
  const fit = Math.min(1, EDGE / Math.max(w, h));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(w * fit)), Math.max(1, Math.round(h * fit)));
  const ctx = canvas.getContext('2d')!;
  if (sideways) {
    // The standard's four turns that swap the sides, as a matrix taking the stored picture to the upright one.
    const m = ({ 5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, 1, 0], 7: [0, -1, -1, 0, 1, 1], 8: [0, -1, 1, 0, 0, 1] } as Record<number, number[]>)[turn]!;
    ctx.setTransform(canvas.width * m[0]!, canvas.height * m[1]!, canvas.width * m[2]!, canvas.height * m[3]!, canvas.width * m[4]!, canvas.height * m[5]!);
    ctx.scale(1 / bitmap.width, 1 / bitmap.height);
    ctx.drawImage(bitmap, 0, 0);
  } else {
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  return new Uint8Array(await blob.arrayBuffer());
};

/** The turn flag (1 to 8) of a JPEG or WebP photo; 1 when there is none. */
export function exifOrientation(bytes: Uint8Array, mime: string): number {
  try {
    let at = -1;
    if (mime === 'image/jpeg') {
      let i = 2;
      while (i + 4 < bytes.length && bytes[i] === 0xff) {
        const marker = bytes[i + 1]!;
        const size = (bytes[i + 2]! << 8) | bytes[i + 3]!;
        if (marker === 0xe1 && bytes[i + 4] === 0x45 && bytes[i + 5] === 0x78) {
          at = i + 10;
          break;
        }
        if (marker === 0xda) break;
        i += 2 + size;
      }
    } else if (mime === 'image/webp') {
      let i = 12;
      while (i + 8 < bytes.length) {
        const size = bytes[i + 4]! | (bytes[i + 5]! << 8) | (bytes[i + 6]! << 16) | (bytes[i + 7]! << 24);
        if (String.fromCharCode(bytes[i]!, bytes[i + 1]!, bytes[i + 2]!, bytes[i + 3]!) === 'EXIF') {
          at = i + 8 + (bytes[i + 8] === 0x45 && bytes[i + 9] === 0x78 ? 6 : 0);
          break;
        }
        i += 8 + size + (size & 1);
      }
    }
    if (at < 0 || at + 8 > bytes.length) return 1;
    const little = bytes[at] === 0x49;
    const u16 = (o: number) => (little ? bytes[o]! | (bytes[o + 1]! << 8) : (bytes[o]! << 8) | bytes[o + 1]!);
    const u32 = (o: number) => (little ? (u16(o) | (u16(o + 2) << 16)) >>> 0 : ((u16(o) << 16) | u16(o + 2)) >>> 0);
    const first = at + u32(at + 4);
    const count = u16(first);
    for (let n = 0; n < count; n++) {
      const entry = first + 2 + n * 12;
      if (u16(entry) === 0x0112) {
        const value = u16(entry + 8);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
  } catch {
    // Unreadable: treat it as upright.
  }
  return 1;
}
