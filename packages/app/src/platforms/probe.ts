// Reads the facts a platform checks (format, size, timing, see-through) straight from a file's own bytes, without
// decoding any pictures. Works the same in a worker, on the main thread and in tests.

import { GifReader } from 'omggif';
import { parseWebp } from '../compress/webp';
import { readWebm } from '../compress/webm';
import { readTgs } from '../lottie/tgs';
import type { FileFormat } from './profiles';

export interface Probe {
  /** What the bytes really are, whatever the file is called. */
  format: Extract<FileFormat, 'png' | 'apng' | 'webp' | 'gif' | 'jpeg' | 'webm' | 'tgs'>;
  width: number;
  height: number;
  bytes: number;
  animated: boolean;
  frames: number;
  /** Whole playing time in milliseconds. 0 for a still. */
  durationMs: number;
  /** The shortest frame in milliseconds. 0 for a still. */
  minFrameMs: number;
  /** Times it plays: 0 forever, null for a still. */
  plays: number | null;
  /** True when the file has a see-through channel or colour. */
  hasAlpha: boolean;
  /** Video: the codec name as the file states it (V_VP9). */
  codec?: string;
  /** Video: true when the file carries a sound track. */
  audio?: boolean;
  /** Vector (.tgs): what in it the platform can't play, in words. */
  unsupported?: string[];
}

const be32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

function png(b: Uint8Array): Probe | null {
  if (b.length < 33 || be32(b, 0) !== 0x89504e47 || be32(b, 4) !== 0x0d0a1a0a || ascii(b, 12, 4) !== 'IHDR') return null;
  const width = be32(b, 16);
  const height = be32(b, 20);
  const colorType = b[25];
  let alpha = colorType === 4 || colorType === 6;
  let frames = 1;
  let plays = 1;
  const delays: number[] = [];
  let ended = false;
  for (let at = 8; at + 12 <= b.length; ) {
    const length = be32(b, at);
    const type = ascii(b, at + 4, 4);
    if (at + 12 + length > b.length) return null;
    if (type === 'tRNS') alpha = true;
    if (type === 'acTL' && length >= 8) {
      frames = be32(b, at + 8);
      plays = be32(b, at + 12);
    }
    if (type === 'fcTL' && length >= 26) {
      const den = be16(b, at + 8 + 22) || 100;
      delays.push((be16(b, at + 8 + 20) * 1000) / den);
    }
    if (type === 'IEND') {
      ended = true;
      break;
    }
    at += 12 + length;
  }
  if (!ended) return null;
  const animated = frames > 1 && delays.length > 0;
  return {
    format: animated ? 'apng' : 'png',
    width,
    height,
    bytes: b.length,
    animated,
    frames: animated ? frames : 1,
    durationMs: animated ? Math.round(delays.reduce((n, d) => n + d, 0)) : 0,
    minFrameMs: animated ? Math.round(Math.min(...delays)) : 0,
    plays: animated ? plays : null,
    hasAlpha: alpha,
  };
}

function gif(b: Uint8Array): Probe | null {
  if (ascii(b, 0, 3) !== 'GIF') return null;
  try {
    const reader = new GifReader(b as unknown as number[]);
    const frames = reader.numFrames();
    if (!frames) return null;
    const loop = reader.loopCount();
    const delays: number[] = [];
    let alpha = false;
    for (let i = 0; i < frames; i++) {
      const info = reader.frameInfo(i);
      // Browsers play a delay under 20 ms as 100 ms.
      delays.push(info.delay < 2 ? 100 : info.delay * 10);
      if (info.transparent_index !== null) alpha = true;
    }
    const animated = frames > 1;
    return {
      format: 'gif',
      width: reader.width,
      height: reader.height,
      bytes: b.length,
      animated,
      frames,
      durationMs: animated ? delays.reduce((n, d) => n + d, 0) : 0,
      minFrameMs: animated ? Math.min(...delays) : 0,
      plays: animated ? (loop === null ? 1 : loop === 0 ? 0 : loop + 1) : null,
      hasAlpha: alpha,
    };
  } catch {
    return null;
  }
}

function webp(b: Uint8Array): Probe | null {
  const file = parseWebp(b);
  if (!file) return null;
  const delays = file.frames.map((f) => Math.max(1, f.duration));
  return {
    format: 'webp',
    width: file.width,
    height: file.height,
    bytes: b.length,
    animated: file.animated && file.frames.length > 1,
    frames: file.frames.length,
    durationMs: file.animated ? delays.reduce((n, d) => n + d, 0) : 0,
    minFrameMs: file.animated ? Math.min(...delays) : 0,
    plays: file.animated ? file.loop : null,
    hasAlpha: file.frames.some((f) => f.hasAlpha),
  };
}

function jpeg(b: Uint8Array): Probe | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (at + 9 > b.length) return null;
      return { format: 'jpeg', width: be16(b, at + 7), height: be16(b, at + 5), bytes: b.length, animated: false, frames: 1, durationMs: 0, minFrameMs: 0, plays: null, hasAlpha: false };
    }
    if (marker === 0xda) return null;
    at += 2 + be16(b, at + 2);
  }
  return null;
}

function webm(b: Uint8Array): Probe | null {
  const file = readWebm(b);
  if (!file) return null;
  const video = file.tracks.find((t) => t.type === 1)!;
  const gaps = file.frames.slice(1).map((f, i) => f.timeMs - file.frames[i].timeMs).filter((g) => g > 0);
  return {
    format: 'webm',
    width: video.width,
    height: video.height,
    bytes: b.length,
    animated: file.frames.length > 1,
    frames: file.frames.length,
    durationMs: file.durationMs,
    minFrameMs: Math.round(gaps.length ? Math.min(...gaps) : 0),
    plays: 0,
    // Claimed and really there: the track says so and every picture carries its alpha picture.
    hasAlpha: video.alphaMode && file.frames.every((f) => f.alpha),
    codec: video.codec,
    audio: file.tracks.some((t) => t.type === 2),
  };
}

function tgs(b: Uint8Array): Probe | null {
  const file = readTgs(b);
  if (!file) return null;
  const { facts } = file;
  return {
    format: 'tgs',
    width: Math.round(facts.width),
    height: Math.round(facts.height),
    bytes: b.length,
    animated: true,
    frames: facts.frames,
    durationMs: facts.durationMs,
    minFrameMs: Math.round(1000 / facts.fps),
    plays: 0,
    hasAlpha: true,
    unsupported: file.features,
  };
}

/** What a sticker file really is, or null when it is not a complete PNG, APNG, GIF, WebP, JPEG, WebM video or TGS. */
export function probe(bytes: Uint8Array): Probe | null {
  const found = png(bytes) ?? gif(bytes) ?? webp(bytes) ?? jpeg(bytes) ?? webm(bytes) ?? tgs(bytes);
  return found && found.width > 0 && found.height > 0 ? found : null;
}
