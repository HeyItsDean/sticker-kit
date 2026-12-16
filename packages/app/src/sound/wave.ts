// The picture a soundbite has in grids: a coloured pad with the shape of the sound drawn on it. The colour comes from the
// sound itself, so every pad looks its own. If the sound can't be read where this runs, a made-up shape stands in.

import type { MediaInfo } from '@stickerkit/core';
import { decodeSound } from './codec';
import { peaksOf } from './process';

const SIZE = 256;
const BARS = 28;

/** A number from the first bytes of the file, to choose a colour and a stand-in shape that stay the same for the same sound. */
function seedOf(bytes: Uint8Array): number {
  let seed = 2166136261;
  const step = Math.max(1, Math.floor(bytes.length / 512));
  for (let i = 0; i < bytes.length; i += step) seed = Math.imul(seed ^ bytes[i], 16777619) >>> 0;
  return seed;
}

function standIn(seed: number): Float32Array {
  const out = new Float32Array(BARS);
  let s = seed || 1;
  for (let i = 0; i < BARS; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const swell = Math.sin((i / (BARS - 1)) * Math.PI);
    out[i] = 0.18 + 0.82 * swell * (0.35 + 0.65 * (s / 0xffffffff));
  }
  return out;
}

export function hueOf(bytes: Uint8Array): number {
  return seedOf(bytes) % 360;
}

/** Draws the pad: a rounded gradient square with the bars centred on it. */
export async function drawPad(peaks: Float32Array, hue: number): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createLinearGradient(0, 0, SIZE, SIZE);
  gradient.addColorStop(0, `hsl(${hue} 72% 54%)`);
  gradient.addColorStop(1, `hsl(${(hue + 40) % 360} 70% 38%)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, SIZE, SIZE);
  // The brightest peak fills most of the pad, so a quiet sound still reads.
  const top = Math.max(0.05, ...peaks);
  const gap = 4;
  const width = (SIZE * 0.78 - gap * (peaks.length - 1)) / peaks.length;
  const left = SIZE * 0.11;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  for (let i = 0; i < peaks.length; i++) {
    const h = Math.max(8, (peaks[i] / top) * SIZE * 0.42);
    const x = left + i * (width + gap);
    ctx.beginPath();
    ctx.roundRect(x, SIZE * 0.4 - h / 2, width, h, width / 2);
    ctx.fill();
  }
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  return new Uint8Array(await blob.arrayBuffer());
}

export async function soundThumbnail(bytes: Uint8Array, info: Pick<MediaInfo, 'mime'>): Promise<Uint8Array> {
  const hue = hueOf(bytes);
  let peaks: Float32Array;
  try {
    // Decoding a long sound for a picture is wasteful, so very big files get the stand-in.
    if (bytes.length > 6 * 1024 * 1024) throw new Error('big');
    peaks = peaksOf(await decodeSound(bytes, info.mime), BARS);
  } catch {
    peaks = standIn(seedOf(bytes));
  }
  return drawPad(peaks, hue);
}
