// Bringing sound into the library: a sound file, the soundtrack of a video, or a recording from the microphone. Whatever the
// source, what is kept is a plain soundbite file (see codec.ts soundbiteFrom), so the rest of the app never has to care.

import { inspectSound, MAX_FILE_BYTES, type ImportOptions, type ImportReport, type Library } from '@stickerkit/core';
import { looksLikeSound, soundbiteFrom } from './codec';

const skipped = (name: string, reason: string): ImportReport => ({ added: [], existing: [], skipped: [{ name, reason }] });

export interface SoundSource {
  name: string;
  folder?: string;
  bytes: Uint8Array;
  /** The file's type, for the decoder. */
  mime: string;
  /** Take the sound out of a video. */
  video?: boolean;
}

/** Adds one sound (or a video's sound) to the library. Never throws for a bad file: it says why it was skipped. */
export async function importSound(lib: Library, file: SoundSource, options: ImportOptions): Promise<ImportReport> {
  if (file.bytes.length > MAX_FILE_BYTES) return skipped(file.name, 'Larger than 25 MB');
  try {
    const bytes = await soundbiteFrom(file.bytes, { mime: file.mime, video: file.video });
    const kind = inspectSound(bytes);
    if (!kind) return skipped(file.name, 'Couldn’t read the sound');
    const name = file.name.replace(/\.[^.]*$/, '') || 'Soundbite';
    return await lib.add([{ name: `${name}.${kind.ext}`, folder: file.folder, bytes }], options);
  } catch (error) {
    return skipped(file.name, (error as Error).message || 'Couldn’t be opened');
  }
}

/** Is this file only sound (an MP3, an M4A, an audio WebM) rather than a picture or a video? */
export function isSoundFile(file: { name: string; type: string }, head?: Uint8Array): boolean {
  if (file.type.startsWith('video/')) return false;
  if (looksLikeSound(file)) return true;
  return !!head && !!inspectSound(head);
}
