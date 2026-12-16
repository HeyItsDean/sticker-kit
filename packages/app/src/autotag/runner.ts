// Tagging a library: which stickers, one at a time, with progress, cancel and a quiet way to carry on later.
// Pictures are read from this device's own library and never sent anywhere.

import type { Library, Sticker } from '@stickerkit/core';
import { release, start, tagPicture } from './client';
import { pictureInput } from './imagePrep';

/** Written into `autoBy` so a newer pipeline can tell what an older one did. Bump when results should be redone. */
export const PIPELINE = 'clip-b32@1';
export const UNREADABLE = 'unreadable';

export interface Progress {
  done: number;
  total: number;
  failed: number;
  /** True while the models are being made ready, which takes a while the very first time. */
  preparing?: boolean;
  /** Set when the emoji model could not be used and the built-in emoji were used instead. */
  emojiNote?: string;
}

/** Stickers the pipeline has not looked at, not deleted. Edited ones are included; their picture is what it is now. */
export const untagged = (stickers: Sticker[], again = false) => stickers.filter((s) => s.deletedAt === null && (again || !s.autoBy) && !s.mime.startsWith('audio/'));

/**
 * Tags one sticker. Words go to `autoTags`; emoji to `autoEmoji` and, when the person has chosen none, to `emoji`
 * (the field sticker packs read). Words and emoji the person already wrote are never replaced.
 */
export async function tagSticker(lib: Library, sticker: Sticker, force = false): Promise<boolean> {
  // A sound has no picture to read.
  if (sticker.mime.startsWith('audio/')) return false;
  const thumb = await lib.thumb(sticker.hash);
  const file = thumb ? null : await lib.file(sticker.id);
  const bytes = thumb ?? file?.bytes;
  if (!bytes) return false;
  const mime = thumb ? 'image/webp' : sticker.mime;
  let pixels: Float32Array;
  try {
    pixels = await pictureInput(bytes, mime);
  } catch {
    // A picture this device cannot decode (some videos). Marked, so it is not tried again on every change.
    await lib.setMeta(sticker.id, { autoBy: UNREADABLE });
    return false;
  }
  const found = await tagPicture(pixels);
  const changes: Parameters<Library['setMeta']>[1] = { autoTags: found.tags, autoEmoji: found.emoji, autoBy: PIPELINE };
  if (!sticker.emoji?.length || (force && sticker.autoBy && sticker.emoji.join() === sticker.autoEmoji?.slice(0, 3).join())) changes.emoji = found.emoji.slice(0, 3);
  await lib.setMeta(sticker.id, changes);
  return true;
}

/** Runs through `stickers` in order. Resolves when finished or cancelled; `signal` stops it between stickers. */
export async function tagAll(lib: Library, stickers: Sticker[], onProgress: (p: Progress) => void, signal: AbortSignal): Promise<Progress> {
  const progress: Progress = { done: 0, total: stickers.length, failed: 0 };
  onProgress({ ...progress, preparing: true });
  const status = await start();
  if (!status.emoji && status.emojiError) progress.emojiNote = 'The emoji model could not be used, so the built-in emoji were used.';
  onProgress({ ...progress });
  for (const sticker of stickers) {
    if (signal.aborted) break;
    try {
      if (!(await tagSticker(lib, sticker))) progress.failed++;
    } catch {
      progress.failed++;
    }
    progress.done++;
    onProgress({ ...progress });
  }
  release();
  return progress;
}
