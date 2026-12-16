// The one place a sticker is made ready for a platform at share time. The library keeps one master per sticker (a
// still picture, a moving picture, or a video with sound); this turns that master into what the platform takes.
// Pictures go through makeFor and the limits in profiles.json. A video goes out as the file it is, because its sound
// must survive and WhatsApp builds its own sound sticker from a video. Telegram can't carry sound, so it is told.

import type { Library, Sticker } from '@stickerkit/core';
import { qualityOf } from '../compress/qaClient';
import { masterOf } from '../compress/master';
import { safeFileName, type StickerFile } from '../platform';
import type { Platform, formatName } from './profiles';
import { makeFor, type Run } from './export';

export type Converted =
  | { ok: true; file: StickerFile; /** The format it was made in, for the message. Absent for a video sent as it is. */ format?: Parameters<typeof formatName>[0]; /** Replaces the usual "what to do next" hint where the platform needs a special one. */ nextStep?: string; warning?: string }
  | { ok: false; message: string };

export const isVideoSticker = (sticker: Pick<Sticker, 'mime'>): boolean => sticker.mime.startsWith('video/');
export const isSoundbite = (sticker: Pick<Sticker, 'mime'>): boolean => sticker.mime.startsWith('audio/');

/** How a video sticker is finished on each platform. Null means the normal hint for how it was handed over. */
export function videoNextStep(platformId: string): string | null {
  if (platformId === 'whatsapp') return 'In WhatsApp tap the sticker button, then Create, and pick this video. It makes the sound sticker.';
  if (platformId === 'telegram') return 'Sent as a video. Telegram stickers can’t carry sound.';
  return null;
}

/** What is left to do after a soundbite is handed over, where it is not the usual "pick the app". */
export function soundNextStep(platformId: string): string | null {
  if (platformId === 'telegram') return 'Sent as an audio file. Telegram stickers can’t be sound, so send it in a chat.';
  if (platformId === 'signal') return 'Sent as an audio file. Attach it in a Signal chat.';
  return null;
}

export async function convertFor(lib: Library, sticker: Sticker, platform: Platform, run: Run): Promise<Converted> {
  // A soundbite goes out as the audio file it is. No platform has a sound "sticker", so it is sent like any attachment.
  if (isSoundbite(sticker)) {
    const file = await lib.file(sticker.id);
    if (!file) return { ok: false, message: 'Not in your library any more' };
    return {
      ok: true,
      file: { name: sticker.name, mime: sticker.mime, animated: false, fileName: safeFileName(sticker.name, sticker.ext), bytes: file.bytes },
      nextStep: soundNextStep(platform.id) ?? undefined,
    };
  }
  if (isVideoSticker(sticker)) {
    const file = await lib.file(sticker.id);
    if (!file) return { ok: false, message: 'Not in your library any more' };
    const ext = sticker.ext || (sticker.mime === 'video/webm' ? 'webm' : 'mp4');
    return {
      ok: true,
      file: { name: sticker.name, mime: sticker.mime, animated: true, fileName: safeFileName(sticker.name, ext), bytes: file.bytes },
      nextStep: videoNextStep(platform.id) ?? undefined,
      warning: sticker.hasAudio ? undefined : 'This video has no sound.',
    };
  }
  const master = await masterOf(lib, sticker);
  if (!master) return { ok: false, message: 'Not in your library any more' };
  const lottie = (await lib.vectorOf(sticker.id)) ?? undefined;
  const made = await makeFor({ name: sticker.name, bytes: master.bytes, animated: master.animated || sticker.animated, lottie }, platform, run, qualityOf);
  if (!made.bytes || made.level === 'skip') return { ok: false, message: `${platform.label} can’t take this one: ${made.note}` };
  if (made.level === 'fail') return { ok: false, message: `Couldn’t fit it for ${platform.label}: ${made.note}` };
  return {
    ok: true,
    file: {
      name: sticker.name,
      mime: made.mime as StickerFile['mime'],
      animated: made.report?.facts?.animated ?? sticker.animated,
      fileName: safeFileName(sticker.name, made.ext),
      bytes: made.bytes,
    },
    format: made.report?.facts?.format,
    warning: made.level === 'warn' ? made.note : undefined,
  };
}
