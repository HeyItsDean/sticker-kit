import { isVideoMime, jpegOrientation, type Thumbnailer } from '@stickerkit/core';
import { toBlob } from './platform';

const EDGE = 256;

/**
 * A small still picture for the grid. Also the resting frame for animated
 * stickers, which only move on hover or focus. Works in a service worker.
 */
export const makeThumbnail: Thumbnailer = async (bytes, info) => {
  if (info.mime.startsWith('audio/')) {
    const { soundThumbnail } = await import('./sound/wave');
    return soundThumbnail(bytes, info);
  }
  if (isVideoMime(info.mime)) {
    // A video's picture for the grid is one frame near the start; a device that can't decode it gets a plain card.
    const { videoFrame, videoCard } = await import('./video/frames');
    return videoFrame(bytes, info.mime, { side: EDGE, type: 'image/webp', quality: 0.85, second: 0.1 }).catch(() => videoCard(EDGE));
  }
  const scale = Math.min(1, EDGE / Math.max(info.width, info.height));
  // Small stills are already their own thumbnail.
  if (!info.animated && scale === 1 && bytes.length < 100_000) return null;
  // Browsers differ on whether decoding turns a photo by its EXIF note, so ask for the raw picture and turn it here.
  // Only the quarter turns change a picture's shape, so only those can be told apart from a browser that already turned it.
  let orientation = info.mime === 'image/jpeg' ? jpegOrientation(bytes) : 1;
  if (orientation < 5) orientation = 1;
  const bitmap = await createImageBitmap(toBlob(bytes, info.mime), orientation > 1 ? { imageOrientation: 'none' } : undefined);
  // Some browsers still turn the picture even when asked not to. If the decoded shape already differs from the
  // file header's, it has been turned, so don't turn it twice.
  const turned = bitmap.width === info.height && bitmap.height === info.width && info.width !== info.height;
  if (turned || orientation === 1) orientation = 1;
  const sideways = orientation >= 5;
  const [w, h] = sideways ? [bitmap.height, bitmap.width] : [bitmap.width, bitmap.height];
  const fit = Math.min(1, EDGE / Math.max(w, h));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(w * fit)), Math.max(1, Math.round(h * fit)));
  const [bw, bh] = [bitmap.width, bitmap.height];
  // Where the raw picture's corners land for each of the eight EXIF turns: [a, b, c, d, e, f] of a canvas transform.
  const turns: Record<number, number[]> = {
    1: [1, 0, 0, 1, 0, 0],
    2: [-1, 0, 0, 1, bw, 0],
    3: [-1, 0, 0, -1, bw, bh],
    4: [1, 0, 0, -1, 0, bh],
    5: [0, 1, 1, 0, 0, 0],
    6: [0, 1, -1, 0, bh, 0],
    7: [0, -1, -1, 0, bh, bw],
    8: [0, -1, 1, 0, 0, bw],
  };
  const [a, b2, c, d, e, f] = (turns[orientation] ?? turns[1]).map((n) => n);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(a * fit, b2 * fit, c * fit, d * fit, e * fit, f * fit);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  return new Uint8Array(await blob.arrayBuffer());
};
