// A look inside the sound files Sticker Kit keeps as soundbites: WAV, M4A (AAC in an MP4 with no picture) and Opus in a
// WebM with no picture. Only the headers are read, never the sound, so it is fast and safe on any bytes. Sound from other
// formats (MP3, OGG, FLAC, a video's soundtrack) is turned into one of these when it is imported, in the app.

import { inspectVideo } from './video';

export type SoundMime = 'audio/mp4' | 'audio/webm' | 'audio/wav';
export type SoundExt = 'm4a' | 'weba' | 'wav';

export interface SoundInfo {
  mime: SoundMime;
  ext: SoundExt;
  /** Null when the file does not say. */
  durationMs: number | null;
}

export const isSoundMime = (mime: string): boolean => mime.startsWith('audio/');

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le32 = (b: Uint8Array, at: number) => (le16(b, at) + le16(b, at + 2) * 0x10000) >>> 0;

export function inspectSound(bytes: Uint8Array): SoundInfo | null {
  try {
    const wave = wav(bytes);
    if (wave) return wave;
    const found = inspectVideo(bytes, true);
    if (!found || found.width !== 0 || !found.hasAudio) return null;
    return found.mime === 'video/mp4' ? { mime: 'audio/mp4', ext: 'm4a', durationMs: found.durationMs } : { mime: 'audio/webm', ext: 'weba', durationMs: found.durationMs };
  } catch {
    return null;
  }
}

function wav(b: Uint8Array): SoundInfo | null {
  if (b.length < 44 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WAVE') return null;
  let byteRate = 0;
  let size = -1;
  for (let at = 12; at + 8 <= b.length; ) {
    const id = ascii(b, at, 4);
    const length = le32(b, at + 4);
    if (id === 'fmt ' && at + 8 + 16 <= b.length) {
      const tag = le16(b, at + 8);
      if (tag !== 1 && tag !== 3 && tag !== 0xfffe) return null;
      byteRate = le32(b, at + 16);
    }
    if (id === 'data') {
      size = Math.min(length, b.length - (at + 8));
      break;
    }
    at += 8 + length + (length & 1);
  }
  if (byteRate <= 0 || size < 0) return null;
  return { mime: 'audio/wav', ext: 'wav', durationMs: Math.round((size / byteRate) * 1000) };
}

/** The same WAV with only the parts that make sound (format and data). Nothing else is kept: no title, artist, software or dates. */
export function stripWav(b: Uint8Array): Uint8Array {
  if (b.length < 44 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WAVE') return b;
  const keep: Uint8Array[] = [];
  for (let at = 12; at + 8 <= b.length; ) {
    const id = ascii(b, at, 4);
    const length = le32(b, at + 4);
    const end = Math.min(b.length, at + 8 + length);
    if (id === 'fmt ' || id === 'data') {
      const chunk = b.subarray(at, end);
      keep.push(chunk, new Uint8Array(length & 1));
    }
    at += 8 + length + (length & 1);
  }
  const body = keep.reduce((n, part) => n + part.length, 0);
  const out = new Uint8Array(12 + body);
  out.set(b.subarray(0, 12));
  const total = out.length - 8;
  out[4] = total & 255;
  out[5] = (total >>> 8) & 255;
  out[6] = (total >>> 16) & 255;
  out[7] = (total >>> 24) & 255;
  let at = 12;
  for (const part of keep) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
