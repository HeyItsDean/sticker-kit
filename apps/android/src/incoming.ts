import { inspectVideo, safeFileName, type IncomingProblem } from '@stickerkit/app/platform';
import type { IncomingBatch, ShareReceiverPlugin } from './native';
import { isVideo, videoToGif } from './videoToGif';

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/apng': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  // WhatsApp and others send GIFs as short videos. Those without sound are converted to GIFs on arrival.
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/3gpp': 'gif',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
};

/**
 * A name for a shared file. Senders give names such as "IMG_2031.jpg", sometimes with folders in them,
 * sometimes nothing at all. The library names a sticker after its file, so make that readable.
 */
export function incomingName(raw: string | undefined, mime: string, position: number): string {
  const base = (raw ?? '').split(/[\\/]/).pop()!.trim();
  const dot = /\.([A-Za-z0-9]{1,8})$/.exec(base);
  const extension = dot?.[1]?.toLowerCase() ?? EXTENSIONS[mime.toLowerCase()] ?? 'bin';
  const stem = dot ? base.slice(0, dot.index) : base;
  return safeFileName(stem || (position === 0 ? 'Shared sticker' : `Shared sticker ${position + 1}`), extension);
}

export interface IncomingSource {
  takePending: ShareReceiverPlugin['takePending'];
  onShared(listener: () => void): Promise<{ remove(): Promise<void> }>;
  /** Reads a copy the native side made. */
  read(uri: string): Promise<Blob>;
  /** Deletes a batch's copies. */
  discard(dir: string): Promise<void>;
}

export interface Delivery {
  files: File[];
  skipped: IncomingProblem[];
}

/** Converts a shared video to a GIF. Replaceable so tests need no video decoder. */
let convert: (video: Blob) => Promise<Blob> = videoToGif;
export function setVideoConverter(fn: (video: Blob) => Promise<Blob>) {
  convert = fn;
}

async function open(batch: IncomingBatch, source: IncomingSource): Promise<Delivery> {
  const files: File[] = [];
  const skipped = [...batch.skipped];
  for (const [index, item] of batch.files.entries()) {
    const name = incomingName(item.name, item.mime, index);
    try {
      const bytes = await source.read(item.uri);
      // A video with sound stays a video sticker, so its sound is kept. One without (how chat apps send GIFs) becomes a GIF.
      if (isVideo(item.mime) && !inspectVideo(new Uint8Array(await bytes.arrayBuffer()))?.hasAudio) {
        const gif = await convert(bytes);
        files.push(new File([gif], safeFileName(name.replace(/\.[^.]+$/, ''), 'gif'), { type: 'image/gif' }));
      } else {
        files.push(new File([bytes], name, { type: item.mime }));
      }
    } catch {
      skipped.push({ name: item.name || name, reason: 'Couldn’t read it' });
    }
  }
  // The bytes now live in memory, so the copies on disk are no longer needed.
  await source.discard(batch.dir).catch(() => {});
  return { files, skipped };
}

/**
 * Passes on what other apps share. Anything waiting is delivered at once, and the native side
 * says "shared" whenever more arrives, which can be before the screen has started listening.
 */
export function watchIncoming(source: IncomingSource, handler: (files: File[], skipped: IncomingProblem[]) => void): () => void {
  let draining = false;
  let more = false;

  const drain = async () => {
    // Two calls at once must not each take half of a batch, so a second one waits its turn.
    if (draining) {
      more = true;
      return;
    }
    draining = true;
    try {
      do {
        more = false;
        const { batches } = await source.takePending();
        for (const batch of batches) {
          const { files, skipped } = await open(batch, source);
          if (files.length || skipped.length) handler(files, skipped);
        }
      } while (more);
    } catch {
      // Nothing can be done from here. The next share tries again.
    } finally {
      draining = false;
    }
  };

  const listening = source.onShared(() => void drain());
  void drain();
  return () => void listening.then((handle) => handle.remove()).catch(() => {});
}
