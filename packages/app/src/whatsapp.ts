// Turning a collection into WhatsApp sticker packs. WhatsApp's rules (https://github.com/WhatsApp/stickers):
// a pack holds 3 to 30 stickers, each a 512 × 512 WebP of at most 100 KB, with a 96 × 96 icon, and a pack
// is either all still or all animated. Pure planning is here and tested; the picture work needs a browser.

import type { Sticker } from '@stickerkit/core';
import type { PlatformWhatsApp, WhatsAppManifest } from './platform';

export const MIN_PER_PACK = 3;
export const MAX_PER_PACK = 30;
const SIDE = 512;
const MARGIN = 16;
const MAX_BYTES = 100 * 1024;
const TRAY_SIDE = 96;
const TRAY_MAX_BYTES = 50 * 1024;
export const DEFAULT_EMOJI = '🙂';

export interface PackPlan {
  id: string;
  name: string;
  stickers: Sticker[];
}

export interface PackPlans {
  packs: PackPlan[];
  /** Animated stickers left out: WhatsApp keeps still and animated packs apart, and these are made into still ones. */
  animated: number;
  /** True when there are not enough still stickers for even one pack. */
  tooFew: boolean;
}

const safe = (text: string) => text.replace(/[^A-Za-z0-9_-]/g, '_');

/** The names a pack's id and display name take. A collection that does not fit in one pack becomes "Name 1", "Name 2", and so on. */
export function planPacks(collection: { id: string; name: string }, stickers: Sticker[]): PackPlans {
  const still = stickers.filter((s) => !s.animated);
  const animated = stickers.length - still.length;
  if (still.length < MIN_PER_PACK) return { packs: [], animated, tooFew: true };

  const count = Math.ceil(still.length / MAX_PER_PACK);
  // Spread evenly, so the last pack is never left with one or two.
  const base = Math.floor(still.length / count);
  const extra = still.length % count;
  const packs: PackPlan[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const size = base + (i < extra ? 1 : 0);
    packs.push({
      id: `sk-${safe(collection.id)}-${i + 1}`.slice(0, 100),
      name: Array.from(count === 1 ? collection.name : `${collection.name} ${i + 1}`).slice(0, 128).join(''),
      stickers: still.slice(at, at + size),
    });
    at += size;
  }
  return { packs, animated, tooFew: false };
}

/** A short fingerprint of what a pack is made from. It changes when a sticker is added, removed or replaced, or the name or publisher changes. */
export function packStamp(plan: PackPlan, publisher: string): string {
  let hash = 0x811c9dc5;
  for (const char of [plan.name, publisher, ...plan.stickers.map((s) => `${s.id}:${s.hash}`)].join('|')) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------------------------
// Pictures. Need a browser or WebView.

function canvasOf(side: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  return [canvas, canvas.getContext('2d')!];
}

const blobOf = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Couldn’t encode the picture'))), type, quality));

/** The picture centred in a square, as large as fits inside `inner`. */
function squared(bitmap: ImageBitmap, side: number, inner: number): HTMLCanvasElement {
  const [canvas, ctx] = canvasOf(side);
  const scale = Math.min(inner / bitmap.width, inner / bitmap.height);
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, (side - w) / 2, (side - h) / 2, w, h);
  return canvas;
}

/** A 512 × 512 WebP under 100 KB. Quality drops first, then the picture shrinks a little, until it fits. */
export async function toWhatsAppWebp(bytes: Uint8Array, mime: string): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }));
  try {
    for (let inner = SIDE - MARGIN * 2; inner >= 256; inner = Math.round(inner * 0.88)) {
      const canvas = squared(bitmap, SIDE, inner);
      for (const quality of [0.92, 0.82, 0.7, 0.55, 0.4]) {
        const blob = await blobOf(canvas, 'image/webp', quality);
        if (blob.type !== 'image/webp') throw new Error('This device can’t make WebP pictures');
        if (blob.size <= MAX_BYTES) return new Uint8Array(await blob.arrayBuffer());
      }
    }
    throw new Error('A sticker is too detailed to fit WhatsApp’s 100 KB limit');
  } finally {
    bitmap.close();
  }
}

/** The 96 × 96 icon WhatsApp shows for the pack. */
export async function toTrayIcon(bytes: Uint8Array, mime: string): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }));
  try {
    const canvas = squared(bitmap, TRAY_SIDE, TRAY_SIDE - 8);
    const png = await blobOf(canvas, 'image/png');
    if (png.size <= TRAY_MAX_BYTES) return new Uint8Array(await png.arrayBuffer());
    return new Uint8Array(await (await blobOf(canvas, 'image/webp', 0.8)).arrayBuffer());
  } finally {
    bitmap.close();
  }
}

export interface FileSource {
  file(id: string): Promise<{ sticker: Sticker; bytes: Uint8Array } | null>;
}

/**
 * Makes the pack's images and description and stores them where WhatsApp will read them.
 * Does not ask WhatsApp to add anything: that is a separate step the person confirms.
 */
export async function writePack(
  wa: PlatformWhatsApp,
  source: FileSource,
  plan: PackPlan,
  collectionId: string,
  publisher: string,
  onProgress: (done: number, total: number) => void = () => undefined,
): Promise<WhatsAppManifest> {
  const stickers: WhatsAppManifest['stickers'] = [];
  const keep: string[] = [];
  let tray = 'tray.png';

  for (let i = 0; i < plan.stickers.length; i++) {
    onProgress(i, plan.stickers.length);
    const stored = await source.file(plan.stickers[i].id);
    if (!stored) throw new Error(`“${plan.stickers[i].name}” is missing from the library`);
    const webp = await toWhatsAppWebp(stored.bytes, stored.sticker.mime);
    // The file name carries the sticker's content, so a changed sticker is a new file and WhatsApp cannot show a stale one.
    const file = `s${String(i + 1).padStart(2, '0')}-${stored.sticker.hash.slice(0, 10).replace(/[^A-Za-z0-9]/g, '')}.webp`;
    await wa.writeFile(plan.id, file, webp);
    keep.push(file);
    stickers.push({ file, emojis: [DEFAULT_EMOJI] });
    if (i === 0) {
      const icon = await toTrayIcon(stored.bytes, stored.sticker.mime);
      tray = `tray-${stored.sticker.hash.slice(0, 10).replace(/[^A-Za-z0-9]/g, '')}.png`;
      await wa.writeFile(plan.id, tray, icon);
      keep.push(tray);
    }
  }
  onProgress(plan.stickers.length, plan.stickers.length);

  const manifest: WhatsAppManifest = {
    identifier: plan.id,
    name: plan.name,
    publisher: publisher.trim() || 'Sticker Kit',
    tray,
    // A new number on every change is what tells WhatsApp the images are different.
    version: String(Date.now()),
    stamp: packStamp(plan, publisher.trim() || 'Sticker Kit'),
    collectionId,
    stickers,
  };
  await wa.save(manifest, keep);
  return manifest;
}
