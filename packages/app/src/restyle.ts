// Giving a whole collection the same outline. Each sticker is drawn again from its own original, with its own
// crop, text and cutout kept, so only the outline changes and nothing piles up. Needs a browser.

import type { Library, Undo } from '@stickerkit/core';
import { toPngBytes } from './edit';
import { fromRecipe, isPlain, previewSize, renderPicture, toRecipe } from './recipe';
import type { OutlineChoice } from './components/OutlineControls';

export interface RestyleReport {
  changed: number;
  /** Moving pictures: an outline can't be drawn on those. */
  skippedMoving: number;
  failed: string[];
  undo: Undo;
}

export async function restyleOutline(
  lib: Library,
  ids: string[],
  choice: OutlineChoice,
  onProgress: (done: number, total: number) => void = () => undefined,
): Promise<RestyleReport> {
  const undos: Undo[] = [];
  const failed: string[] = [];
  let changed = 0;
  let skippedMoving = 0;

  for (const [index, id] of ids.entries()) {
    onProgress(index, ids.length);
    const sticker = await lib.db.stickers.get(id);
    if (!sticker || sticker.deletedAt !== null) continue;
    if (sticker.animated) {
      skippedMoving++;
      continue;
    }
    try {
      const original = await lib.originalOf(id);
      if (!original) throw new Error('its original is missing');
      const bitmap = await createImageBitmap(new Blob([original.bytes as Uint8Array<ArrayBuffer>], { type: original.sticker.mime }));
      try {
        const start = fromRecipe(sticker.recipe, previewSize(bitmap.width, bitmap.height));
        const next = { ...start, edit: { ...start.edit, ...choice } };
        // A moving original with no edit left is still a still sticker, not the moving picture again.
        if (isPlain(next) && !original.animated) {
          const undo = await lib.revert(id);
          if (undo) {
            undos.push(undo);
            changed++;
          }
        } else {
          undos.push(await lib.applyEdit(id, { bytes: await toPngBytes(renderPicture(bitmap, next)), recipe: toRecipe(next, original.animated) }));
          changed++;
        }
      } finally {
        bitmap.close();
      }
    } catch (error) {
      failed.push(`${sticker.name} (${(error as Error).message})`);
    }
  }
  onProgress(ids.length, ids.length);
  return {
    changed,
    skippedMoving,
    failed,
    undo: async () => {
      for (const undo of undos.reverse()) await undo();
    },
  };
}
