// While a crop is being set, the stage zooms in on the kept part so the person sees what they are keeping, big.
// Plain numbers in and out, so it can be tested without a screen.

import type { Rect } from './edit';

export interface Zoom {
  /** How much bigger the picture is drawn, 1 meaning not at all. */
  scale: number;
  /** Where to slide it (in pixels, before scaling) so the kept part sits in the middle of the stage. */
  tx: number;
  ty: number;
}

export const NO_ZOOM: Zoom = { scale: 1, tx: 0, ty: 0 };
/** Never zoom further than this, so a tiny crop doesn't turn the picture into blocks. */
const MAX_SCALE = 8;
/** A margin of the crop's own size is kept around it, so its edges and corners stay easy to grab and drag outwards. */
const MARGIN = 0.18;

/**
 * Zoom for the crop `crop` (shares of the picture) on a picture drawn `view` pixels big in a stage `room` pixels big.
 * The kept part, plus a margin, fills as much of the stage as it can. The picture is never zoomed out.
 */
export function cropZoom(crop: Rect, view: { w: number; h: number }, room: { w: number; h: number }): Zoom {
  if (!view.w || !view.h || !room.w || !room.h) return NO_ZOOM;
  const keptW = Math.max(crop.w, 0.02) * view.w * (1 + MARGIN * 2);
  const keptH = Math.max(crop.h, 0.02) * view.h * (1 + MARGIN * 2);
  const scale = Math.min(MAX_SCALE, Math.max(1, Math.min(room.w / keptW, room.h / keptH)));
  if (scale <= 1.001) return NO_ZOOM;
  // The middle of the kept part, as a share of the picture, comes to the middle of the stage.
  const cx = crop.x + crop.w / 2;
  const cy = crop.y + crop.h / 2;
  return { scale, tx: -(cx - 0.5) * view.w, ty: -(cy - 0.5) * view.h };
}

/** The CSS for a zoom: scaled about the picture's middle, which is the stage's middle. */
export const zoomStyle = (zoom: Zoom): string | undefined => (zoom.scale === 1 ? undefined : `scale(${zoom.scale}) translate(${zoom.tx}px, ${zoom.ty}px)`);
