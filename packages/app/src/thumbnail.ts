import type { Thumbnailer } from '@stickerkit/core';
import { toBlob } from './platform';

const EDGE = 256;

/**
 * A small still picture for the grid. Also the resting frame for animated
 * stickers, which only move on hover or focus. Works in a service worker.
 */
export const makeThumbnail: Thumbnailer = async (bytes, info) => {
  const scale = Math.min(1, EDGE / Math.max(info.width, info.height));
  // Small stills are already their own thumbnail.
  if (!info.animated && scale === 1 && bytes.length < 100_000) return null;
  const bitmap = await createImageBitmap(toBlob(bytes, info.mime));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(info.width * scale)),
    Math.max(1, Math.round(info.height * scale)),
  );
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  return new Uint8Array(await blob.arrayBuffer());
};
