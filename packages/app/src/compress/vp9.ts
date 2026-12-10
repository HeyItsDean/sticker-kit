// VP9 video through WebCodecs: turns frames into a .webm with a real see-through channel, and turns a .webm back into
// frames. WebCodecs is the browser's own codec, so nothing is downloaded and nothing is added to the app. It is there
// in Chrome, Edge, the Android WebView and recent Firefox, and the check below says plainly when it isn't.
//
// VP9 itself has no alpha. Video stickers keep it the way ffmpeg's `yuva420p` and browsers do: a second VP9 picture, made
// of the alpha channel as if it were brightness, travels in each block (see webm.ts).

import { MAX_DECODED_BYTES, MAX_EDGE, MAX_PIXELS } from '@stickerkit/core';
import type { Frame } from './frames';
import { readWebm, writeWebm, type WebmFile, type WebmVideoFrame } from './webm';

/** BT.709 colours, 4:2:0, 8 bit, level 4.0: far more than a 512 px sticker needs, so every decoder accepts it. */
const CODEC = 'vp09.00.40.08.01.01.01.01.00';
const CODEC_PLAIN = 'vp09.00.40.08';

export interface Vp9Support {
  ok: boolean;
  /** For a person, when it isn't. */
  why: string;
  codec: string;
}

/** Whether this browser can make VP9 video, found by asking the encoder itself. */
export async function vp9Support(width = 512, height = 512): Promise<Vp9Support> {
  const g = globalThis as unknown as { VideoEncoder?: typeof VideoEncoder; VideoFrame?: typeof VideoFrame };
  if (!g.VideoEncoder || !g.VideoFrame) return { ok: false, codec: CODEC, why: 'This browser can’t make video stickers (it has no video encoder). Chrome, Edge and the Android app can.' };
  for (const codec of [CODEC, CODEC_PLAIN]) {
    try {
      const found = await g.VideoEncoder.isConfigSupported({ codec, width, height, bitrate: 200_000, framerate: 30 });
      if (found.supported) return { ok: true, why: '', codec };
    } catch {
      // Try the plainer name.
    }
  }
  return { ok: false, codec: CODEC, why: 'This device’s browser can’t make VP9 video, which video stickers need. Chrome, Edge and the Android app can.' };
}

// ---------------------------------------------------------------------------------------------
// Pixels

/** Where a pixel has no colour of its own (fully see-through), borrows the colour of its neighbours so edges don't darken. */
export function bleed(rgba: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  let src = rgba;
  let any = false;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] === 0) { any = true; break; }
  if (!any) return rgba;
  // Work on opaque-ness separately so spread colour isn't treated as real.
  let known = new Uint8Array(w * h);
  for (let i = 0; i < known.length; i++) known[i] = rgba[i * 4 + 3] > 0 ? 1 : 0;
  src = new Uint8ClampedArray(rgba);
  for (let pass = 0; pass < 6; pass++) {
    const next = new Uint8Array(known);
    const out = new Uint8ClampedArray(src);
    let changed = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (known[p]) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const q = ny * w + nx;
            if (!known[q]) continue;
            r += src[q * 4]; g += src[q * 4 + 1]; b += src[q * 4 + 2]; n++;
          }
        }
        if (n) {
          out[p * 4] = r / n; out[p * 4 + 1] = g / n; out[p * 4 + 2] = b / n;
          next[p] = 1;
          changed = true;
        }
      }
    }
    src = out;
    known = next;
    if (!changed) break;
  }
  return src;
}

/** Straight (not premultiplied) RGBA to an I420 picture, BT.709, limited range. Sizes must be even. */
export function rgbaToI420(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h + (w * h) / 2);
  const uAt = w * h;
  const vAt = uAt + (w * h) / 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      out[y * w + x] = Math.round(16 + 0.18259 * r + 0.61423 * g + 0.06201 * b);
    }
  }
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      let r = 0, g = 0, b = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = ((y + dy) * w + x + dx) * 4;
        r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2];
      }
      r /= 4; g /= 4; b /= 4;
      const c = (y / 2) * (w / 2) + x / 2;
      out[uAt + c] = Math.round(128 - 0.10064 * r - 0.33857 * g + 0.43922 * b);
      out[vAt + c] = Math.round(128 + 0.43922 * r - 0.39894 * g - 0.04027 * b);
    }
  }
  return out;
}

/** The alpha channel as the brightness of a grey picture, 0 to 255 as it is (no range squeeze), chroma neutral. */
export function alphaToI420(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h + (w * h) / 2);
  for (let i = 0; i < w * h; i++) out[i] = rgba[i * 4 + 3];
  out.fill(128, w * h);
  return out;
}

export const hasSeeThrough = (frames: Frame[]): boolean => frames.some((f) => { for (let i = 3; i < f.rgba.length; i += 4) if (f.rgba[i] < 255) return true; return false; });

// ---------------------------------------------------------------------------------------------
// Encoding

export interface Vp9Control {
  stopped?: () => boolean;
  progress?: (fraction: number) => void;
}

interface Chunk {
  data: Uint8Array;
  key: boolean;
  timestamp: number;
}

async function encodeStream(planes: (i: number) => Uint8Array, delays: number[], w: number, h: number, bitrate: number, fps: number, codec: string, control: Vp9Control, share: [number, number]): Promise<Chunk[]> {
  const chunks: Chunk[] = [];
  let failure: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, key: chunk.type === 'key', timestamp: chunk.timestamp });
    },
    error: (error) => void (failure = error),
  });
  encoder.configure({ codec, width: w, height: h, bitrate: Math.max(20_000, Math.round(bitrate)), framerate: fps, latencyMode: 'quality', bitrateMode: 'variable' });
  let clock = 0;
  try {
    for (let i = 0; i < delays.length; i++) {
      if (control.stopped?.()) throw new Error('Stopped');
      if (failure) throw failure;
      const frame = new VideoFrame(planes(i) as unknown as BufferSource, {
        format: 'I420',
        codedWidth: w,
        codedHeight: h,
        timestamp: Math.round(clock * 1000),
        duration: Math.round(delays[i] * 1000),
        colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
      });
      encoder.encode(frame, { keyFrame: i === 0 });
      frame.close();
      clock += delays[i];
      // Don't let the queue of waiting pictures grow without end.
      while (encoder.encodeQueueSize > 6 && !failure) await new Promise<void>((r) => encoder.addEventListener('dequeue', () => r(), { once: true }));
      control.progress?.(share[0] + ((share[1] - share[0]) * (i + 1)) / delays.length);
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  return chunks;
}

export interface Vp9Result {
  bytes: Uint8Array;
  /** False when the picture has no see-through pixels, so no second stream was written. */
  alpha: boolean;
}

/**
 * One .webm of these frames at a bitrate (bits a second for the colour picture; the alpha picture is cheap and gets a
 * fifth of it). Width and height must be even.
 */
export async function encodeVp9(frames: Frame[], width: number, height: number, bitrate: number, support: Vp9Support, control: Vp9Control = {}): Promise<Vp9Result> {
  if (width % 2 || height % 2) throw new Error('Video sizes must be even');
  const delays = frames.map((f) => Math.max(1, f.delay));
  const total = delays.reduce((n, d) => n + d, 0);
  const fps = Math.max(1, Math.min(60, Math.round((frames.length * 1000) / total)));
  const withAlpha = hasSeeThrough(frames);
  const colour = await encodeStream((i) => rgbaToI420(bleed(frames[i].rgba, width, height), width, height), delays, width, height, bitrate, fps, support.codec, control, [0, withAlpha ? 0.6 : 1]);
  const alpha = withAlpha ? await encodeStream((i) => alphaToI420(frames[i].rgba, width, height), delays, width, height, Math.max(20_000, bitrate / 5), fps, support.codec, control, [0.6, 1]) : null;
  if (colour.length !== frames.length || (alpha && alpha.length !== frames.length)) throw new Error('The video encoder dropped frames');
  let clock = 0;
  const out: WebmVideoFrame[] = colour.map((c, i) => {
    const frame = { timeMs: clock, durationMs: delays[i], key: c.key, data: c.data, alpha: alpha ? alpha[i].data : null };
    clock += delays[i];
    return frame;
  });
  return { bytes: writeWebm({ width, height, frames: out }), alpha: withAlpha };
}

// ---------------------------------------------------------------------------------------------
// Decoding

const MAX_DECODED = 300;

/** The frames of a VP9 .webm (with its see-through channel, if it has one) as plain pixels. */
export async function decodeVp9(file: WebmFile, control: Vp9Control = {}): Promise<{ frames: Frame[]; width: number; height: number }> {
  const g = globalThis as unknown as { VideoDecoder?: typeof VideoDecoder };
  if (!g.VideoDecoder) throw new Error('This browser can’t open video stickers (it has no video decoder)');
  const track = file.tracks.find((t) => t.type === 1)!;
  const codec = track.codec === 'V_VP9' ? 'vp09.00.40.08' : track.codec === 'V_VP8' ? 'vp8' : '';
  if (!codec) throw new Error(`Only VP8 and VP9 video can be opened, this is ${track.codec.replace('V_', '')}`);
  if (file.frames.length > MAX_DECODED) throw new Error('Too many frames to open');
  const { width, height } = track;
  if (width > MAX_EDGE || height > MAX_EDGE || width * height > MAX_PIXELS || width * height * 4 * file.frames.length > MAX_DECODED_BYTES) throw new Error('Too big to open safely');

  const decodeAll = async (pick: (f: WebmVideoFrame) => Uint8Array | null, take: (frame: VideoFrame) => Uint8ClampedArray | Uint8Array): Promise<(Uint8ClampedArray | Uint8Array)[]> => {
    const out: (Uint8ClampedArray | Uint8Array)[] = [];
    let failure: Error | null = null;
    const decoder = new VideoDecoder({ output: (frame) => { try { out.push(take(frame)); } finally { frame.close(); } }, error: (e) => void (failure = e) });
    decoder.configure({ codec, codedWidth: width, codedHeight: height });
    try {
      for (const [i, f] of file.frames.entries()) {
        if (control.stopped?.()) throw new Error('Stopped');
        const data = pick(f);
        if (!data) throw new Error('A frame has no picture');
        decoder.decode(new EncodedVideoChunk({ type: f.key ? 'key' : 'delta', timestamp: Math.round(f.timeMs * 1000), data }));
        while (decoder.decodeQueueSize > 8 && !failure) await new Promise<void>((r) => decoder.addEventListener('dequeue', () => r(), { once: true }));
        control.progress?.((i + 1) / file.frames.length / 2);
      }
      await decoder.flush();
      if (failure) throw failure;
    } finally {
      if (decoder.state !== 'closed') decoder.close();
    }
    return out;
  };

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const colour = await decodeAll(
    (f) => f.data,
    (frame) => {
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(frame, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height).data;
    },
  );
  const hasAlpha = track.alphaMode && file.frames.every((f) => f.alpha);
  const alpha = hasAlpha
    ? await decodeAll(
        (f) => f.alpha,
        (frame) => {
          // The first plane is the picture's brightness, which here is the alpha channel itself.
          const buffer = new Uint8Array(frame.allocationSize());
          frame.copyTo(buffer);
          // copyTo packs the visible picture tightly (the decoder's own rows may be padded wider).
          const stride = frame.visibleRect?.width ?? frame.displayWidth;
          const plane = new Uint8Array(width * height);
          for (let y = 0; y < height; y++) plane.set(buffer.subarray(y * stride, y * stride + width), y * width);
          return plane;
        },
      )
    : null;
  if (colour.length !== file.frames.length || (alpha && alpha.length !== file.frames.length)) throw new Error('Some frames could not be decoded');
  const frames: Frame[] = colour.map((pixels, i) => {
    const rgba = new Uint8ClampedArray(pixels);
    if (alpha) for (let p = 0; p < width * height; p++) rgba[p * 4 + 3] = alpha[i][p];
    return { rgba, delay: Math.max(10, Math.round(file.frames[i].durationMs)) };
  });
  return { frames, width, height };
}

/** Reads a .webm and decodes it. Null when it isn't a WebM at all. */
export async function openWebm(bytes: Uint8Array, control: Vp9Control = {}): Promise<{ frames: Frame[]; width: number; height: number } | null> {
  const file = readWebm(bytes);
  return file ? decodeVp9(file, control) : null;
}
