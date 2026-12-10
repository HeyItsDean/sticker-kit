// The two small pictures a pack needs, made in the browser: a poster (first frame) and the 96 × 96 pack icon.

import { toBlob } from '../platform';
import { toTrayIcon } from '../whatsapp';
import type { Pictures } from './build';

const POSTER_EDGE = 256;

async function poster(bytes: Uint8Array, mime: string): Promise<Uint8Array> {
  // Decoding a moving picture gives its first frame.
  const bitmap = await createImageBitmap(toBlob(bytes, mime));
  try {
    const scale = Math.min(1, POSTER_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Couldn’t make a poster picture');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

export const browserPictures: Pictures = { poster, tray: toTrayIcon };
