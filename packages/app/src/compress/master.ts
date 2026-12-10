// Which file to squeeze from. A picture is never squeezed from a file that was itself squeezed: that would stack one lossy
// pass on another and the result looks worse than it needs to. When a sticker was only ever compressed, its untouched
// original is the master. When it was also edited (cropped, cut out, retimed), the edit can't be replayed from here in
// every case, so the edited file is the best master there is and it is used as it is.

import type { Library, Sticker } from '@stickerkit/core';
import { isNeutral } from '../edit';
import { isNeutralGif, normaliseGifEdit } from '../gifedit';
import { normaliseEdit, normaliseRefine } from '../recipe';
import { NEUTRAL_OUTPUT } from './options';

export interface Master {
  bytes: Uint8Array;
  animated: boolean;
  /** True when this is the sticker's untouched original. False for a sticker that was edited, or never changed. */
  fromOriginal: boolean;
}

/** True when the recipe changes nothing about the picture itself (it may still say how it was stored). */
export function onlyCompressed(recipe: Sticker['recipe']): boolean {
  if (!recipe) return true;
  if (recipe.kind === 'gif') {
    const edit = normaliseGifEdit(recipe.edit);
    return isNeutralGif({ ...edit, out: NEUTRAL_OUTPUT });
  }
  if (recipe.kind === 'picture') {
    const refine = normaliseRefine(recipe.refine);
    return !recipe.mask && isNeutral(normaliseEdit(recipe.edit)) && refine.trim === 0 && refine.soften === 0;
  }
  // 'still': made from a moving picture, so the file is not the original picture.
  return false;
}

/** The best file to squeeze this sticker from. */
export async function masterOf(lib: Library, sticker: Sticker): Promise<Master | null> {
  if (sticker.source && onlyCompressed(sticker.recipe)) {
    const original = await lib.originalOf(sticker.id);
    if (original) return { bytes: original.bytes, animated: original.animated, fromOriginal: true };
  }
  const file = await lib.file(sticker.id);
  return file ? { bytes: file.bytes, animated: sticker.animated, fromOriginal: false } : null;
}
