// Turning moving stickers into still ones. The sticker keeps its place, name, tags and collections; its moving original
// is kept behind it, so the animation can be brought back. Needs a browser to draw the frame.

import type { Library, Undo } from '@stickerkit/core';
import { firstFrame } from './gif';

export interface StillReport {
  changed: number;
  /** Already still, or gone: nothing to do. */
  skipped: number;
  failed: string[];
  undo: Undo;
}

/** Makes each moving sticker among `ids` a still picture: its first frame, with any transparency kept. */
export async function makeStill(
  lib: Library,
  ids: string[],
  onProgress: (done: number, total: number) => void = () => undefined,
): Promise<StillReport> {
  const undos: Undo[] = [];
  const failed: string[] = [];
  let changed = 0;
  let skipped = 0;

  for (const [index, id] of ids.entries()) {
    onProgress(index, ids.length);
    const sticker = await lib.db.stickers.get(id);
    if (!sticker || sticker.deletedAt !== null || !sticker.animated) {
      skipped++;
      continue;
    }
    try {
      const original = await lib.originalOf(id);
      if (!original) throw new Error('its original is missing');
      const bytes = await firstFrame(original.bytes, original.sticker.mime);
      undos.push(await lib.applyEdit(id, { bytes, recipe: { kind: 'still', edit: {} } }));
      changed++;
    } catch (error) {
      failed.push(`${sticker.name} (${(error as Error).message})`);
    }
  }
  onProgress(ids.length, ids.length);
  return {
    changed,
    skipped,
    failed,
    undo: async () => {
      for (const undo of undos.reverse()) await undo();
    },
  };
}

/** What to tell the person once it is done. */
export function describeStill({ changed, failed }: Pick<StillReport, 'changed' | 'failed'>): string {
  const done = changed === 0 ? 'Nothing was moving.' : changed === 1 ? 'Made 1 sticker still.' : `Made ${changed} stickers still.`;
  const kept = changed > 0 ? ' The moving originals are kept, so you can undo this.' : '';
  const problem = failed.length ? ` Couldn’t change ${failed[0]}${failed.length > 1 ? ` and ${failed.length - 1} more` : ''}.` : '';
  return done + kept + problem;
}
