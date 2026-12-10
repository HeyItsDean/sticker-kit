// A small, bounded memory of recently shown pictures, so scrolling back doesn't read the database again, and a big library
// can't fill memory: the oldest are dropped when either limit is passed.

import type { Library, Mime, Sticker } from '@stickerkit/core';
import { firstFrame } from './gif';

class ByteCache<V extends { bytes: Uint8Array }> {
  private readonly items = new Map<string, V>();
  private total = 0;
  constructor(
    private readonly maxItems: number,
    private readonly maxBytes: number,
  ) {}
  get(key: string): V | undefined {
    const found = this.items.get(key);
    if (found) {
      // Most recently used goes last.
      this.items.delete(key);
      this.items.set(key, found);
    }
    return found;
  }
  set(key: string, value: V) {
    const old = this.items.get(key);
    if (old) this.total -= old.bytes.length;
    this.items.delete(key);
    this.items.set(key, value);
    this.total += value.bytes.length;
    for (const [oldest, dropped] of this.items) {
      if (this.items.size <= this.maxItems && this.total <= this.maxBytes) break;
      if (oldest === key) break;
      this.items.delete(oldest);
      this.total -= dropped.bytes.length;
    }
  }
  clear() {
    this.items.clear();
    this.total = 0;
  }
  get size() {
    return this.items.size;
  }
  get bytes() {
    return this.total;
  }
}

export interface Resting {
  bytes: Uint8Array;
  mime: Mime | 'image/webp' | 'image/png';
}

/** About 600 thumbnails or 24 MB. */
export const resting = new ByteCache<Resting>(600, 24 * 1024 * 1024);
/** The full files of the few stickers that are playing or pointed at. */
export const playing = new ByteCache<{ bytes: Uint8Array }>(12, 32 * 1024 * 1024);

const pending = new Map<string, Promise<Resting | null>>();

/** The still picture for the grid: the thumbnail if there is one, otherwise the file. */
export function restingPicture(lib: Library, sticker: Pick<Sticker, 'id' | 'hash' | 'mime' | 'animated'>): Promise<Resting | null> {
  const hit = resting.get(sticker.hash);
  if (hit) return Promise.resolve(hit);
  let load = pending.get(sticker.hash);
  if (!load) {
    load = (async () => {
      const thumb = await lib.thumb(sticker.hash);
      if (thumb) {
        const found: Resting = { bytes: thumb, mime: 'image/webp' };
        resting.set(sticker.hash, found);
        return found;
      }
      const bytes = (await lib.file(sticker.id))?.bytes;
      if (!bytes) return null;
      // A moving sticker with no thumbnail would play in the grid. Its first frame is its resting picture instead.
      let found: Resting = { bytes, mime: sticker.mime };
      if (sticker.animated) {
        try {
          found = { bytes: await firstFrame(bytes, sticker.mime), mime: 'image/png' };
        } catch {
          // Can't draw it here: show the file as it is.
        }
      }
      resting.set(sticker.hash, found);
      return found;
    })().finally(() => pending.delete(sticker.hash));
    pending.set(sticker.hash, load);
  }
  return load;
}

/** The sticker's own file, for playing it or dragging it out. */
export async function ownPicture(lib: Library, sticker: Pick<Sticker, 'id' | 'hash'>): Promise<Uint8Array | null> {
  const hit = playing.get(sticker.hash);
  if (hit) return hit.bytes;
  const file = await lib.file(sticker.id);
  if (!file) return null;
  playing.set(sticker.hash, { bytes: file.bytes });
  return file.bytes;
}
