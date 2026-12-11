// Turning an edit into something that can be stored with a sticker, and back. A sticker keeps its original,
// so any of this can be opened again and changed. Stored data may come from an older or newer version
// (or a backup), so everything read back is checked and filled in from the defaults.

import { decodeMask, encodeMask, type Recipe } from '@stickerkit/core';
import { cutOut } from './cutout/draw';
import { NO_REFINE, type Mask, type Refine } from './cutout/mask';
import { FULL, NEUTRAL_EDIT, isNeutral, render, type Edit, type Source } from './edit';
import { normaliseShape } from './shapes';
import { OUTLINE_STYLES, type OutlineStyle } from './outline';

/** Previews are drawn from a smaller copy so dragging stays smooth. The mask lives at this size. */
export const PREVIEW_SIDE = 1024;

export function previewSize(width: number, height: number): [number, number] {
  const scale = Math.min(1, PREVIEW_SIDE / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

const finite = (value: unknown, fallback: number, low = -Infinity, high = Infinity): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;

const colour = (value: unknown, fallback: string) => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback);

/** An edit read back from storage: each part checked, anything missing taken from the defaults. */
export function normaliseEdit(raw: unknown): Edit {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const crop = (saved.crop && typeof saved.crop === 'object' ? saved.crop : {}) as Record<string, unknown>;
  const text = (saved.text && typeof saved.text === 'object' ? saved.text : {}) as Record<string, unknown>;
  const x = finite(crop.x, 0, 0, 1);
  const y = finite(crop.y, 0, 0, 1);
  const d = NEUTRAL_EDIT.text;
  return {
    turns: ([0, 1, 2, 3] as const).find((n) => n === saved.turns) ?? 0,
    flipH: saved.flipH === true,
    flipV: saved.flipV === true,
    crop: { x, y, w: finite(crop.w, FULL.w, 0.01, 1 - x), h: finite(crop.h, FULL.h, 0.01, 1 - y) },
    shape: normaliseShape(saved.shape),
    outline: finite(saved.outline, 0, 0, 0.3),
    outlineColor: colour(saved.outlineColor, NEUTRAL_EDIT.outlineColor),
    outlineStyle: OUTLINE_STYLES.some((s) => s.id === saved.outlineStyle) ? (saved.outlineStyle as OutlineStyle) : NEUTRAL_EDIT.outlineStyle,
    outlineSmooth: saved.outlineSmooth !== false,
    text: {
      value: typeof text.value === 'string' ? text.value.slice(0, 80) : d.value,
      color: colour(text.color, d.color),
      size: finite(text.size, d.size, 0.04, 0.6),
      x: finite(text.x, d.x, 0, 1),
      y: finite(text.y, d.y, 0, 1),
    },
    maxSide: typeof saved.maxSide === 'number' && saved.maxSide >= 16 ? Math.min(8192, Math.round(saved.maxSide)) : null,
  };
}

export const normaliseRefine = (raw: unknown): Refine => {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { trim: Math.round(finite(saved.trim, 0, -3, 6)), soften: finite(saved.soften, 0, 0, 1) };
};

export interface PictureEdit {
  edit: Edit;
  /** What the cutout removes, at `maskSize`. null when nothing is cut. */
  mask: Mask | null;
  maskSize: [number, number];
  refine: Refine;
}

/** `fromMoving`: the original moves, so the sticker is a still made from it. That is recorded, so it is never turned back into the moving picture by accident. */
export function toRecipe({ edit, mask, maskSize, refine }: PictureEdit, fromMoving = false): Recipe {
  return {
    kind: fromMoving ? 'still' : 'picture',
    edit,
    refine,
    ...(mask && { mask: { width: maskSize[0], height: maskSize[1], runs: encodeMask(mask) } }),
  };
}

/** Nearest-neighbour: a mask only ever needs to land on the same preview size it came from, or close to it. */
export function resampleMask(mask: Mask, from: [number, number], to: [number, number]): Mask {
  if (from[0] === to[0] && from[1] === to[1]) return mask;
  const out = new Uint8ClampedArray(to[0] * to[1]);
  for (let y = 0; y < to[1]; y++) {
    const sy = Math.min(from[1] - 1, Math.floor(((y + 0.5) * from[1]) / to[1]));
    for (let x = 0; x < to[0]; x++) out[y * to[0] + x] = mask[sy * from[0] + Math.min(from[0] - 1, Math.floor(((x + 0.5) * from[0]) / to[0]))];
  }
  return out;
}

/** Reads a stored recipe. A recipe that is not for a picture, or is damaged, gives the plain defaults. */
export function fromRecipe(recipe: Recipe | undefined, previewAt: [number, number]): PictureEdit {
  const plain: PictureEdit = { edit: NEUTRAL_EDIT, mask: null, maskSize: previewAt, refine: NO_REFINE };
  if (!recipe || (recipe.kind !== 'picture' && recipe.kind !== 'still')) return plain;
  let mask: Mask | null = null;
  try {
    if (recipe.mask) {
      const { width, height, runs } = recipe.mask;
      if (width > 0 && height > 0 && width * height <= 4096 * 4096) {
        mask = resampleMask(decodeMask(runs, width * height), [width, height], previewAt);
      }
    }
  } catch {
    mask = null;
  }
  return { edit: normaliseEdit(recipe.edit), mask, maskSize: previewAt, refine: normaliseRefine(recipe.refine) };
}

/** True when the recipe changes nothing, so the sticker is just its original. */
export const isPlain = (state: Pick<PictureEdit, 'edit' | 'mask'>): boolean => isNeutral(state.edit) && state.mask === null;

/** The finished picture, from the original. */
export function renderPicture(original: Source, state: PictureEdit): HTMLCanvasElement {
  const source = state.mask ? cutOut(original, state.mask, state.maskSize[0], state.maskSize[1], state.refine) : original;
  return render(source, state.edit);
}
