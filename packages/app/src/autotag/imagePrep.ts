// Getting a sticker's picture ready for the image model. Needs a canvas, so it lives in the page, not the worker.

import { CLIP_SIDE, clipInput } from './engine';

/**
 * The whole picture, fitted into a white square (a sticker's edges often hold the point, so nothing is cropped),
 * as the floats CLIP wants. `bytes` is any picture the browser can decode; an animated one gives its first frame.
 */
export async function pictureInput(bytes: Uint8Array, mime: string): Promise<Float32Array> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = CLIP_SIDE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, CLIP_SIDE, CLIP_SIDE);
    ctx.imageSmoothingQuality = 'high';
    const fit = Math.min(CLIP_SIDE / bitmap.width, CLIP_SIDE / bitmap.height);
    const [w, h] = [bitmap.width * fit, bitmap.height * fit];
    ctx.drawImage(bitmap, (CLIP_SIDE - w) / 2, (CLIP_SIDE - h) / 2, w, h);
    return clipInput(ctx.getImageData(0, 0, CLIP_SIDE, CLIP_SIDE).data);
  } finally {
    bitmap.close();
  }
}
