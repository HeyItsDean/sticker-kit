// Reading a sound out of a file (or a video, or a recording) and writing a soundbite back. Reading uses the browser's own
// decoder, and the video library (mediabunny, loaded only when needed) for a video's soundtrack. Writing is M4A (AAC),
// WebM (Opus) or WAV, whichever the device can make.

import { inspectSound } from '@stickerkit/core';
import { encodeWav, MAX_SECONDS, BITRATE, type Pcm, type SoundEdit, type SoundFormat, type SoundQuality } from './process';

const blobOf = (bytes: Uint8Array, type: string) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type });

export function pcmOf(buffer: AudioBuffer): Pcm {
  return { channels: Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).slice()), rate: buffer.sampleRate };
}

/** An AudioBuffer from plain numbers, to play or to hand to an encoder. */
export function bufferOf(pcm: Pcm): AudioBuffer {
  const length = Math.max(1, pcm.channels[0]?.length ?? 0);
  const buffer = new AudioBuffer({ numberOfChannels: Math.max(1, pcm.channels.length), length, sampleRate: pcm.rate });
  pcm.channels.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  return buffer;
}

/** Decodes with the browser. Works for MP3, M4A, WAV, OGG and whatever else this browser plays. */
async function viaBrowser(bytes: Uint8Array): Promise<Pcm> {
  const context = new OfflineAudioContext(2, 1, 48000);
  const buffer = await context.decodeAudioData(bytes.slice().buffer);
  return pcmOf(buffer);
}

/** Decodes the first soundtrack of an MP4, WebM or audio file with the video library. */
async function viaLibrary(bytes: Uint8Array, mime: string): Promise<Pcm> {
  const mb = await import('mediabunny');
  const input = new mb.Input({ source: new mb.BlobSource(blobOf(bytes, mime)), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('There is no sound in this file');
    const duration = Math.min(MAX_SECONDS, await input.computeDuration());
    const parts: AudioBuffer[] = [];
    for await (const { buffer } of new mb.AudioBufferSink(track).buffers(0, duration)) parts.push(buffer);
    if (!parts.length) throw new Error('There is no sound in this file');
    const rate = parts[0].sampleRate;
    const channels = parts[0].numberOfChannels;
    const length = parts.reduce((n, p) => n + p.length, 0);
    const out = Array.from({ length: channels }, () => new Float32Array(length));
    let at = 0;
    for (const part of parts) {
      for (let c = 0; c < channels; c++) out[c].set(part.getChannelData(Math.min(c, part.numberOfChannels - 1)), at);
      at += part.length;
    }
    return { channels: out, rate };
  } finally {
    input.dispose();
  }
}

/** The sound inside a file. `video` says to use the video library first, as a video's sound is not for the browser's audio decoder. */
export async function decodeSound(bytes: Uint8Array, mime: string, video = false): Promise<Pcm> {
  const first = video ? viaLibrary : (b: Uint8Array) => viaBrowser(b);
  const second = video ? (b: Uint8Array) => viaBrowser(b) : viaLibrary;
  try {
    return await first(bytes, mime);
  } catch (error) {
    try {
      return await second(bytes, mime);
    } catch {
      throw new Error(video ? (error as Error).message || 'This browser can’t read the sound in that video.' : 'This browser can’t read that sound. MP3, M4A, WAV and OGG usually work.');
    }
  }
}

/** What this device can write. WAV always works. */
export async function soundSupport(): Promise<Record<SoundFormat, boolean>> {
  if (typeof AudioEncoder === 'undefined') return { m4a: false, weba: false, wav: true };
  const { canEncodeAudio } = await import('mediabunny');
  const [aac, opus] = await Promise.all([canEncodeAudio('aac'), canEncodeAudio('opus')]);
  return { m4a: aac, weba: opus, wav: true };
}

export interface Written {
  bytes: Uint8Array;
  mime: 'audio/mp4' | 'audio/webm' | 'audio/wav';
  ext: 'm4a' | 'weba' | 'wav';
}

/** The best format this device can write, starting from the one asked for. */
export function formatFor(asked: SoundFormat, support: Record<SoundFormat, boolean>): SoundFormat {
  return support[asked] ? asked : support.m4a ? 'm4a' : support.weba ? 'weba' : 'wav';
}

export async function writeSound(pcm: Pcm, edit: Pick<SoundEdit, 'format' | 'quality'>, support?: Record<SoundFormat, boolean>): Promise<Written> {
  const format = formatFor(edit.format, support ?? (await soundSupport()));
  if (format === 'wav') return { bytes: encodeWav(pcm), mime: 'audio/wav', ext: 'wav' };
  const mb = await import('mediabunny');
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: format === 'm4a' ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(), target });
  const source = new mb.AudioBufferSource({ codec: format === 'm4a' ? 'aac' : 'opus', bitrate: BITRATE[edit.quality as SoundQuality] * (pcm.channels.length > 1 ? 1.6 : 1) });
  output.addAudioTrack(source);
  await output.start();
  await source.add(bufferOf(pcm));
  source.close();
  await output.finalize();
  if (!target.buffer) throw new Error('The sound came out empty');
  return format === 'm4a' ? { bytes: new Uint8Array(target.buffer), mime: 'audio/mp4', ext: 'm4a' } : { bytes: new Uint8Array(target.buffer), mime: 'audio/webm', ext: 'weba' };
}

const AUDIO_EXT = /\.(mp3|m4a|aac|wav|wave|ogg|oga|opus|flac|weba|amr|3gp|mka)$/i;

/** Is this a sound file by its name or type? A WebM or MP4 could be either, so those are looked at inside (see isSoundOnly). */
export const looksLikeSound = (file: { name: string; type: string }): boolean => file.type.startsWith('audio/') || AUDIO_EXT.test(file.name);

/** The soundbite a file becomes when it is first added: its sound at full length, in a format the library keeps. Short WAV, M4A and WebM sound is kept exactly as it is. */
export async function soundbiteFrom(bytes: Uint8Array, hint: { mime: string; video?: boolean }): Promise<Uint8Array> {
  const known = inspectSound(bytes);
  if (known && !hint.video && (known.mime !== 'audio/wav' || bytes.length < 8 * 1024 * 1024)) return bytes;
  const pcm = await decodeSound(bytes, hint.mime, !!hint.video);
  return (await writeSound(pcm, { format: 'm4a', quality: 'high' })).bytes;
}
