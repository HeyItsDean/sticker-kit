// What a sticker editor does to a picture. The maths here has no screen in it, so it is tested on its own.
// Everything is kept as fractions of the picture, so the same edit fits a preview and the full-size file.

import { buildOutline, outlineSizes, parseColour, type OutlineStyle } from './outline';
import { NO_SHAPE, applyShapeLayer, buildShapeLayer, type ShapeSpec } from './shapes';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

export interface TextLayer {
  value: string;
  color: string;
  /** Height of one line as a fraction of the picture's height. */
  size: number;
  /** Centre of the text, as fractions of the finished picture. */
  x: number;
  y: number;
}

export interface Edit {
  /** Quarter turns, clockwise. */
  turns: 0 | 1 | 2 | 3;
  flipH: boolean;
  flipV: boolean;
  /** The part kept, as fractions of the turned and flipped picture. */
  crop: Rect;
  /** The shape the picture is cut into (a circle, a postage stamp, a frame…), after the crop. */
  shape: ShapeSpec;
  /** Thickness of the die-cut border as a fraction of the shorter side. 0 for none. */
  outline: number;
  outlineColor: string;
  outlineStyle: OutlineStyle;
  /** Fill small gaps so the outline follows one clean shape. */
  outlineSmooth: boolean;
  text: TextLayer;
  /** Longest side of the result in pixels, or null to keep the size. */
  maxSide: number | null;
}

export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

export const NEUTRAL_EDIT: Edit = {
  turns: 0,
  flipH: false,
  flipV: false,
  crop: FULL,
  shape: NO_SHAPE,
  outline: 0,
  outlineColor: '#ffffff',
  outlineStyle: 'sticker',
  outlineSmooth: true,
  text: { value: '', color: '#ffffff', size: 0.16, x: 0.5, y: 0.82 },
  maxSide: null,
};

export const OUTLINES = [
  { label: 'None', value: 0 },
  { label: 'Thin', value: 0.02 },
  { label: 'Medium', value: 0.04 },
  { label: 'Thick', value: 0.07 },
  { label: 'Bold', value: 0.1 },
] as const;

export const SIZES = [
  { label: 'Original', value: null },
  { label: '512 px', value: 512 },
  { label: '256 px', value: 256 },
] as const;

export const ASPECTS = [
  { label: 'Free', ratio: null },
  { label: 'Square', ratio: 1 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '3:4', ratio: 3 / 4 },
  { label: '16:9', ratio: 16 / 9 },
] as const;

const MIN = 0.06;

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

export function isNeutral(edit: Edit): boolean {
  const { crop } = edit;
  return (
    edit.turns === 0 &&
    !edit.flipH &&
    !edit.flipV &&
    crop.x === 0 &&
    crop.y === 0 &&
    crop.w === 1 &&
    crop.h === 1 &&
    edit.shape.id === '' &&
    edit.outline === 0 &&
    edit.text.value.trim() === '' &&
    edit.maxSide === null
  );
}

/** Size of the picture after turning, in pixels. */
export function turnedSize(width: number, height: number, turns: number): [number, number] {
  return turns % 2 === 1 ? [height, width] : [width, height];
}

/** The largest rectangle with this shape (width over height, in pixels) that fits the picture, centred. */
export function largestRect(ratio: number | null, width: number, height: number): Rect {
  if (ratio === null) return FULL;
  let w = 1;
  let h = (width / ratio) / height;
  if (h > 1) {
    h = 1;
    w = (height * ratio) / width;
  }
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Slides the crop without resizing it, and keeps it inside the picture. */
export function moveRect(rect: Rect, dx: number, dy: number): Rect {
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, 1 - rect.w),
    y: clamp(rect.y + dy, 0, 1 - rect.h),
  };
}

/**
 * Dragging inside the crop. Zoomed in, the frame stays put on screen and the picture slides under the finger (so the
 * crop moves the opposite way in the picture); not zoomed, the frame itself follows the finger.
 * `dx`/`dy` are screen pixels moved since the drag began; `pictureW`/`pictureH` the picture's size on screen then.
 */
export function panRect(rect: Rect, dx: number, dy: number, pictureW: number, pictureH: number, pictureSlides: boolean): Rect {
  if (!pictureW || !pictureH) return rect;
  const sign = pictureSlides ? -1 : 1;
  return moveRect(rect, (sign * dx) / pictureW, (sign * dy) / pictureH);
}

/**
 * Drags one corner of the crop to a point. The opposite corner stays put. With a ratio the shape is kept;
 * without one the corner goes wherever the finger goes. Always stays inside the picture.
 */
export function dragCorner(rect: Rect, corner: Corner, to: { x: number; y: number }, width: number, height: number, ratio: number | null): Rect {
  const anchorX = corner.endsWith('w') ? rect.x + rect.w : rect.x;
  const anchorY = corner.startsWith('n') ? rect.y + rect.h : rect.y;
  const towardsRight = corner.endsWith('w') ? false : true;
  const towardsDown = corner.startsWith('n') ? false : true;
  const roomX = towardsRight ? 1 - anchorX : anchorX;
  const roomY = towardsDown ? 1 - anchorY : anchorY;

  let w = clamp(Math.abs(to.x - anchorX), 0, roomX);
  let h = clamp(Math.abs(to.y - anchorY), 0, roomY);

  if (ratio !== null) {
    // Fraction of width per fraction of height that keeps the shape.
    const k = (ratio * height) / width;
    h = w / k;
    if (h > roomY) {
      h = roomY;
      w = h * k;
    }
    // Too small to hold: grow from the minimum.
    const minH = Math.max(MIN, MIN / k);
    if (h < minH) {
      h = Math.min(minH, roomY);
      w = h * k;
    }
    if (w > roomX) {
      w = roomX;
      h = w / k;
    }
  } else {
    w = Math.max(w, Math.min(MIN, roomX));
    h = Math.max(h, Math.min(MIN, roomY));
  }

  return { x: towardsRight ? anchorX : anchorX - w, y: towardsDown ? anchorY : anchorY - h, w, h };
}


export type TurnAction = 'left' | 'right' | 'flipH' | 'flipV';

/** Where the crop sits after the picture is turned or mirrored on screen, so the same part stays chosen. */
export function turnRect(rect: Rect, action: TurnAction): Rect {
  const { x, y, w, h } = rect;
  if (action === 'right') return { x: 1 - (y + h), y: x, w: h, h: w };
  if (action === 'left') return { x: y, y: 1 - (x + w), w: h, h: w };
  if (action === 'flipH') return { x: 1 - (x + w), y, w, h };
  return { x, y: 1 - (y + h), w, h };
}

/**
 * The turns, flips and crop after an action as the person sees it on screen ("flip across" always mirrors left and right).
 * The crop turns with the picture instead of starting over.
 */
export function turnEdit(edit: Pick<Edit, 'turns' | 'flipH' | 'flipV' | 'crop'>, action: TurnAction): Pick<Edit, 'turns' | 'flipH' | 'flipV' | 'crop'> {
  const crop = turnRect(edit.crop, action);
  if (action === 'right') return { ...edit, turns: ((edit.turns + 1) % 4) as Edit['turns'], crop };
  if (action === 'left') return { ...edit, turns: ((edit.turns + 3) % 4) as Edit['turns'], crop };
  // A quarter-turned picture is mirrored the other way round in its own terms.
  const across = (action === 'flipH') === (edit.turns % 2 === 0);
  return across ? { ...edit, flipH: !edit.flipH, crop } : { ...edit, flipV: !edit.flipV, crop };
}

/** Result size when the longest side is limited. Never makes a picture bigger. */
export function fitSize(width: number, height: number, maxSide: number | null): [number, number] {
  if (!maxSide || Math.max(width, height) <= maxSide) return [width, height];
  const scale = maxSide / Math.max(width, height);
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

/** Padding the outline adds on every side, in pixels. */
export const outlinePadding = (width: number, height: number, outline: number, style: OutlineStyle = 'sticker'): number => outlineSizes(width, height, outline, style).pad;

/** Black or white, whichever reads better over this colour. */
export function contrastOf(hex: string): '#000000' | '#ffffff' {
  const n = parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#000000' : '#ffffff';
}

/** Name for the edited copy: "Cat" becomes "Cat edited", and editing that again keeps it so. */
export function editedName(name: string): string {
  return /\sedited$/.test(name) ? name : `${name} edited`;
}

// ---------------------------------------------------------------------------------------------
// Drawing. Needs a browser or WebView.

export type Source = ImageBitmap | HTMLImageElement | HTMLCanvasElement;
const FONT = "'Bricolage Grotesque Variable', system-ui, sans-serif";

function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return [canvas, canvas.getContext('2d')!];
}

/** The picture turned and flipped, whole. This is what the crop is measured against. */
export function turned(source: Source, edit: Pick<Edit, 'turns' | 'flipH' | 'flipV'>): HTMLCanvasElement {
  const [w, h] = turnedSize(source.width, source.height, edit.turns);
  const [canvas, ctx] = canvasOf(w, h);
  ctx.translate(w / 2, h / 2);
  ctx.rotate((edit.turns * Math.PI) / 2);
  ctx.scale(edit.flipH ? -1 : 1, edit.flipV ? -1 : 1);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

function drawText(ctx: CanvasRenderingContext2D, layer: TextLayer, width: number, height: number) {
  const lines = layer.value.split('\n').filter((line) => line.trim() !== '');
  if (!lines.length) return;
  const size = Math.max(8, layer.size * height);
  ctx.font = `800 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.2;
  ctx.strokeStyle = contrastOf(layer.color);
  ctx.fillStyle = layer.color;
  const lineHeight = size * 1.1;
  const top = layer.y * height - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, i) => {
    const y = top + i * lineHeight;
    ctx.strokeText(line, layer.x * width, y);
    ctx.fillText(line, layer.x * width, y);
  });
}

/** The finished picture: turned, cropped, outlined, lettered, and limited in size. */
export function render(source: Source, edit: Edit): HTMLCanvasElement {
  const base = turned(source, edit);
  const sx = Math.round(edit.crop.x * base.width);
  const sy = Math.round(edit.crop.y * base.height);
  const sw = Math.max(1, Math.round(edit.crop.w * base.width));
  const sh = Math.max(1, Math.round(edit.crop.h * base.height));
  const { band, pad } = outlineSizes(sw, sh, edit.outline, edit.outlineStyle);
  const [canvas, ctx] = canvasOf(sw + pad * 2, sh + pad * 2);

  // The crop, cut into its shape. The outline is then drawn round the shape, not round the box.
  let from: HTMLCanvasElement = base;
  let fx = sx;
  let fy = sy;
  const layer = buildShapeLayer(edit.shape, sw, sh);
  if (layer || pad > 0) {
    const [cropped, cropCtx] = canvasOf(sw, sh);
    cropCtx.drawImage(base, sx, sy, sw, sh, 0, 0, sw, sh);
    if (layer) {
      const image = cropCtx.getImageData(0, 0, sw, sh);
      applyShapeLayer(image.data, layer);
      cropCtx.putImageData(image, 0, 0);
    }
    from = cropped;
    fx = 0;
    fy = 0;
  }

  if (pad > 0) {
    // The outline is worked out from how far each pixel is from the subject, so its edge is exact.
    const { data } = from.getContext('2d')!.getImageData(0, 0, sw, sh);
    const alpha = new Uint8ClampedArray(sw * sh);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
    const colour = parseColour(edit.outlineColor);
    const outline = buildOutline(alpha, sw, sh, pad, {
      style: edit.outlineStyle,
      band,
      colour,
      line: contrastOf(edit.outlineColor) === '#000000' ? [24, 24, 30] : [255, 255, 255],
      smooth: edit.outlineSmooth,
    });
    const image = ctx.createImageData(canvas.width, canvas.height);
    image.data.set(outline);
    ctx.putImageData(image, 0, 0);
  }
  ctx.drawImage(from, fx, fy, sw, sh, pad, pad, sw, sh);
  drawText(ctx, edit.text, canvas.width, canvas.height);

  const [w, h] = fitSize(canvas.width, canvas.height, edit.maxSide);
  if (w === canvas.width && h === canvas.height) return canvas;
  const [small, smallCtx] = canvasOf(w, h);
  smallCtx.imageSmoothingQuality = 'high';
  smallCtx.drawImage(canvas, 0, 0, w, h);
  return small;
}

export const toPngBytes = (canvas: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer))) : reject(new Error('Couldn’t save the picture'))),
      'image/png',
    ),
  );
