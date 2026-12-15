// Editing a video sticker: trim, resize, re-encode, and the soundtrack (volume, remove, replace or mix in a new sound).
// Everything runs on the device with WebCodecs through mediabunny, loaded only when a video is opened.
// When nothing about the picture changes, its packets are copied over as they are, so it stays sharp and is quick.

import type { Mime } from '@stickerkit/core';
import { FULL, type Rect } from '../edit';

export type SoundMode = 'keep' | 'mute' | 'replace' | 'mix';
export type VideoQuality = 'keep' | 'high' | 'balanced' | 'small';
export type VideoFormat = 'mp4' | 'webm';

export interface VideoEdit {
  /** Seconds. `to` is null for the end of the video. */
  from: number;
  to: number | null;
  /** Longest side in pixels, never more than the video has. Null keeps the size. */
  /** The part of each picture kept, as fractions of the whole. */
  crop: Rect;
  maxSide: number | null;
  quality: VideoQuality;
  format: VideoFormat;
  sound: {
    mode: SoundMode;
    /** The video's own sound, 0 to 2 (200 %). */
    volume: number;
    /** The added sound, 0 to 2. */
    addedVolume: number;
    /** Name of the added file, kept to show what was used. The audio itself is not stored. */
    addedName?: string;
    /** Hash of the added sound file, kept in the library so the edit can be opened again with it. */
    addedHash?: string;
  };
}

export const NEUTRAL_VIDEO: VideoEdit = {
  from: 0,
  to: null,
  crop: FULL,
  maxSide: null,
  quality: 'keep',
  format: 'mp4',
  sound: { mode: 'keep', volume: 1, addedVolume: 1 },
};

export const VIDEO_SIZES: { label: string; value: number | null }[] = [
  { label: 'Original', value: null },
  { label: '720 px', value: 720 },
  { label: '512 px', value: 512 },
  { label: '384 px', value: 384 },
  { label: '256 px', value: 256 },
];

export const VIDEO_QUALITIES: { id: VideoQuality; label: string; note: string }[] = [
  { id: 'keep', label: 'Keep', note: 'Copies the picture untouched when nothing else changes: fastest and sharpest.' },
  { id: 'high', label: 'High', note: 'Re-encodes with plenty of detail.' },
  { id: 'balanced', label: 'Balanced', note: 'Re-encodes for a good size without visible loss. A good default for chats.' },
  { id: 'small', label: 'Small', note: 'Re-encodes as small as looks acceptable. Best for tight size limits.' },
];

export const isNeutralVideo = (edit: VideoEdit): boolean =>
  edit.from === 0 && edit.to === null && isFullCrop(edit.crop) && edit.maxSide === null && edit.quality === 'keep' && edit.sound.mode === 'keep' && edit.sound.volume === 1;

export const isFullCrop = (c: Rect) => c.x === 0 && c.y === 0 && c.w === 1 && c.h === 1;

const finite = (value: unknown, fallback: number, low: number, high: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;

/** An edit read back from storage (or an older version): each part checked, the rest taken from the defaults. */
export function normaliseVideoEdit(raw: unknown): VideoEdit {
  const saved = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const sound = (saved.sound && typeof saved.sound === 'object' ? saved.sound : {}) as Record<string, unknown>;
  const from = finite(saved.from, 0, 0, 3600);
  const crop = (saved.crop && typeof saved.crop === 'object' ? saved.crop : {}) as Record<string, unknown>;
  const cx = finite(crop.x, 0, 0, 1);
  const cy = finite(crop.y, 0, 0, 1);
  const addedHash = typeof sound.addedHash === 'string' && /^[0-9a-f]{64}$/.test(sound.addedHash) ? sound.addedHash : undefined;
  const mode = (['keep', 'mute', 'replace', 'mix'] as const).find((m) => m === sound.mode) ?? 'keep';
  return {
    from,
    to: typeof saved.to === 'number' && Number.isFinite(saved.to) && saved.to > from ? Math.min(3600, saved.to) : null,
    crop: { x: cx, y: cy, w: finite(crop.w, 1, 0.02, 1 - cx), h: finite(crop.h, 1, 0.02, 1 - cy) },
    maxSide: typeof saved.maxSide === 'number' && saved.maxSide >= 16 ? Math.min(4096, Math.round(saved.maxSide)) : null,
    quality: (['keep', 'high', 'balanced', 'small'] as const).find((q) => q === saved.quality) ?? 'keep',
    format: saved.format === 'webm' ? 'webm' : 'mp4',
    // A replace or mix only stands if the sound it used is still kept; older edits did not keep it.
    sound: {
      mode: (mode === 'replace' || mode === 'mix') && !addedHash ? 'keep' : mode,
      volume: finite(sound.volume, 1, 0, 2),
      addedVolume: finite(sound.addedVolume, 1, 0, 2),
      ...(addedHash && { addedHash }),
      ...(typeof sound.addedName === 'string' && { addedName: sound.addedName.slice(0, 200) }),
    },
  };
}

/** What this device can write. MP4 (H.264 and AAC) is what chat apps want; WebM (VP9 and Opus) is the fallback. */
export async function videoSupport(): Promise<{ mp4: boolean; webm: boolean }> {
  if (typeof VideoEncoder === 'undefined') return { mp4: false, webm: false };
  const { canEncodeVideo, canEncodeAudio } = await import('mediabunny');
  const [avc, aac, vp9, opus] = await Promise.all([canEncodeVideo('avc'), canEncodeAudio('aac'), canEncodeVideo('vp9'), canEncodeAudio('opus')]);
  return { mp4: avc && aac, webm: vp9 && opus };
}

export interface VideoFacts {
  width: number;
  height: number;
  duration: number;
  hasAudio: boolean;
}

const blobOf = (bytes: Uint8Array, mime: string) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });

/** Size, length and sound of a video, read from the file. */
export async function readVideo(bytes: Uint8Array, mime: Mime): Promise<VideoFacts> {
  const { Input, BlobSource, ALL_FORMATS } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(blobOf(bytes, mime)), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error('There is no picture in this video');
    const audio = await input.getPrimaryAudioTrack();
    return { width: video.displayWidth, height: video.displayHeight, duration: await input.computeDuration(), hasAudio: !!audio };
  } finally {
    input.dispose();
  }
}

/** The crop in whole, even pixels of the picture, as video encoders need. */
export function cropPixels(crop: Rect, width: number, height: number): { left: number; top: number; width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const w = Math.min(even(width), even(crop.w * width));
  const h = Math.min(even(height), even(crop.h * height));
  const left = Math.min(Math.max(0, Math.round((crop.x * width) / 2) * 2), Math.max(0, Math.floor(width) - w));
  const top = Math.min(Math.max(0, Math.round((crop.y * height) / 2) * 2), Math.max(0, Math.floor(height) - h));
  return { left, top, width: w, height: h };
}

/** The picture size of the result: capped at `maxSide` (never enlarged), and even, as video encoders need. */
export function videoOutputSize(width: number, height: number, maxSide: number | null): [number, number] {
  const scale = maxSide ? Math.min(1, maxSide / Math.max(width, height)) : 1;
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return [even(width), even(height)];
}

/** What the end of the edit is, in seconds: its own end, or the video's. */
export const endOf = (edit: VideoEdit, duration: number) => Math.min(duration, edit.to ?? duration);

export interface RenderOptions {
  source: Uint8Array;
  mime: Mime;
  edit: VideoEdit;
  /** A sound file to put in, when the edit replaces or mixes in a sound. */
  added?: Uint8Array;
  onProgress?(share: number): void;
  signal?: AbortSignal;
}

export interface Rendered {
  bytes: Uint8Array;
  mime: 'video/mp4' | 'video/webm';
  ext: 'mp4' | 'webm';
}

const AUDIO_RATE = 48000;

/** The finished soundtrack as one buffer: the video's own sound and/or the added one, at their volumes, over the kept range. */
async function soundtrack(
  input: import('mediabunny').Input,
  from: number,
  to: number,
  edit: VideoEdit,
  added: Uint8Array | undefined,
): Promise<AudioBuffer | null> {
  const { AudioBufferSink } = await import('mediabunny');
  const { mode, volume, addedVolume } = edit.sound;
  const useOwn = mode === 'keep' || mode === 'mix';
  const useAdded = (mode === 'replace' || mode === 'mix') && !!added;
  const length = Math.max(1, Math.ceil((to - from) * AUDIO_RATE));
  const context = new OfflineAudioContext(2, length, AUDIO_RATE);

  // Louder than the original can clip, so anything boosted goes through a soft limiter.
  const master = context.createGain();
  const boosted = (useOwn ? volume : 0) > 1 || (useAdded ? addedVolume : 0) > 1;
  let tail: AudioNode = master;
  if (boosted) {
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.1;
    master.connect(limiter);
    tail = limiter;
  }
  tail.connect(context.destination);
  // A few milliseconds of fade at each end so a cut never clicks.
  const fade = Math.min(0.03, (to - from) / 4);
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(1, fade);
  master.gain.setValueAtTime(1, Math.max(fade, to - from - fade));
  master.gain.linearRampToValueAtTime(0, to - from);

  let any = false;
  const own = useOwn ? await input.getPrimaryAudioTrack() : null;
  if (own) {
    const gain = context.createGain();
    gain.gain.value = volume;
    gain.connect(master);
    for await (const { buffer, timestamp } of new AudioBufferSink(own).buffers(from, to)) {
      const play = context.createBufferSource();
      play.buffer = buffer;
      play.connect(gain);
      const at = timestamp - from;
      if (at >= 0) play.start(at);
      else if (-at < buffer.duration) play.start(0, -at);
      any = true;
    }
  }
  if (useAdded) {
    const decoder = new AudioContext();
    try {
      const buffer = await decoder.decodeAudioData(added!.slice().buffer);
      const gain = context.createGain();
      gain.gain.value = addedVolume;
      gain.connect(master);
      const play = context.createBufferSource();
      play.buffer = buffer;
      play.connect(gain);
      play.start(0);
      any = true;
    } finally {
      void decoder.close();
    }
  }
  return any ? context.startRendering() : null;
}

/** Makes the edited video. Throws a sentence a person can read when the device can't do it. */
export async function renderVideo({ source, mime, edit, added, onProgress, signal }: RenderOptions): Promise<Rendered> {
  const support = await videoSupport();
  if (!support.mp4 && !support.webm) throw new Error('This browser can’t edit video. Try Chrome, Edge or the Android app.');
  const format: VideoFormat = support[edit.format] ? edit.format : support.mp4 ? 'mp4' : 'webm';

  const mb = await import('mediabunny');
  const input = new mb.Input({ source: new mb.BlobSource(blobOf(source, mime)), formats: mb.ALL_FORMATS });
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: format === 'mp4' ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(), target });
  let conversion: import('mediabunny').Conversion | undefined;
  const stop = () => void conversion?.cancel();
  signal?.addEventListener('abort', stop);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('There is no picture in this video');
    const duration = await input.computeDuration();
    const from = Math.min(edit.from, Math.max(0, duration - 0.1));
    const to = Math.max(from + 0.1, endOf(edit, duration));
    const trimmed = from > 0 || to < duration;
    const cropped = !isFullCrop(edit.crop) ? cropPixels(edit.crop, track.displayWidth, track.displayHeight) : undefined;
    const [baseW, baseH] = cropped ? [cropped.width, cropped.height] : [track.displayWidth, track.displayHeight];
    const [width, height] = videoOutputSize(baseW, baseH, edit.maxSide);
    const resize = width !== Math.round(baseW) || height !== Math.round(baseH);
    const quality = { keep: mb.QUALITY_MEDIUM, high: mb.QUALITY_HIGH, balanced: mb.QUALITY_MEDIUM, small: mb.QUALITY_LOW }[edit.quality];
    const recode = resize || !!cropped || edit.quality !== 'keep';
    const video: import('mediabunny').ConversionVideoOptions = {
      codec: format === 'mp4' ? 'avc' : 'vp9',
      ...(cropped && { crop: cropped }),
      ...(resize && { width, height, fit: 'contain' as const }),
      ...(recode && { quality }),
    };
    const audioCodec = format === 'mp4' ? 'aac' : 'opus';
    const common = { input, output, trim: trimmed ? { start: from, end: to } : undefined, copy: recode ? (false as const) : {} };
    const rewrite = edit.sound.mode !== 'keep' || edit.sound.volume !== 1;

    if (!rewrite) {
      conversion = await mb.Conversion.init({ ...common, video, audio: { codec: audioCodec, bitrate: 96_000 } });
    } else if (edit.sound.mode === 'mute') {
      conversion = await mb.Conversion.init({ ...common, video, audio: { discard: true } });
    } else {
      // The picture is converted by the library; the soundtrack is mixed here and added beside it.
      conversion = await mb.Conversion.init({ ...common, video, audio: { discard: true }, composable: true });
    }
    if (!conversion.isValid) throw new Error('This video can’t be converted here');
    if (onProgress) conversion.onProgress = (share) => onProgress(Math.min(0.95, share));

    if (rewrite && edit.sound.mode !== 'mute') {
      const mixed = await soundtrack(input, from, to, edit, added);
      const audio = mixed ? new mb.AudioBufferSource({ codec: audioCodec, bitrate: 96_000 }) : null;
      if (audio) output.addAudioTrack(audio);
      await output.start();
      await conversion.execute();
      if (audio && mixed) {
        await audio.add(mixed);
        audio.close();
      }
      await output.finalize();
    } else {
      await conversion.execute();
    }
    onProgress?.(1);
    const bytes = target.buffer ? new Uint8Array(target.buffer) : null;
    if (!bytes) throw new Error('The edited video came out empty');
    return { bytes, mime: format === 'mp4' ? 'video/mp4' : 'video/webm', ext: format };
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
    input.dispose();
  }
}
