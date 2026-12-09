// Putting a mask onto a picture. Needs a browser or WebView.

import { refined, type Mask, type Refine } from './mask';

type Drawable = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return [canvas, canvas.getContext('2d', { willReadFrequently: true })!];
}

/** The picture's pixels at the mask's size, which is where every cutout method looks for colours. */
export function pixelsOf(source: Drawable, width: number, height: number): Uint8ClampedArray {
  const [, ctx] = canvasOf(width, height);
  ctx.drawImage(source, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

function maskCanvas(mask: Mask, width: number, height: number): HTMLCanvasElement {
  const [canvas, ctx] = canvasOf(width, height);
  const image = ctx.createImageData(width, height);
  for (let i = 0; i < mask.length; i++) image.data[i * 4 + 3] = mask[i];
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/**
 * The picture with the mask cut out of it, at the picture's own size.
 * The mask may be smaller than the picture (it was made from a preview); the canvas scales it smoothly.
 */
export function cutOut(source: Drawable, mask: Mask, width: number, height: number, how: Refine): HTMLCanvasElement {
  const [canvas, ctx] = canvasOf(source.width, source.height);
  ctx.drawImage(source, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(maskCanvas(refined(mask, width, height, how), width, height), 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** The cutout over a faint copy of what was removed, so a brush can see what it is bringing back. */
export function withGhost(source: Drawable, cut: HTMLCanvasElement): HTMLCanvasElement {
  const [canvas, ctx] = canvasOf(cut.width, cut.height);
  ctx.globalAlpha = 0.3;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  ctx.globalAlpha = 1;
  ctx.drawImage(cut, 0, 0);
  return canvas;
}
