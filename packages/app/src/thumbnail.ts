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
  const bitmap = await createImageBitmap(toBlob(bytes, info.mime));
  // Size from the decoded picture, not the file header: a phone photo stored sideways and turned by its EXIF
  // orientation decodes with width and height swapped, and drawing it into the header's shape squashes it.
  const fit = Math.min(1, EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(bitmap.width * fit)),
    Math.max(1, Math.round(bitmap.height * fit)),
  );
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  return new Uint8Array(await blob.arrayBuffer());
};
