// Pictures out of a video sticker: the resting frame for the grid, a small thumbnail, and the first frame as a PNG.
// Needs a browser that can decode the video (WebCodecs); callers fall back to a plain card when it can't.

import type { Mime } from '@stickerkit/core';

const toBlob = (bytes: Uint8Array, mime: string) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });

/** One frame, `second` seconds in, scaled to at most `side` pixels on its longest side, as a picture of `type`. */
export async function videoFrame(bytes: Uint8Array, mime: Mime, options: FrameOptions = {}): Promise<Uint8Array> {
  // On a page the browser's own player is the best decoder: it plays whatever this device plays, and needs no extra code.
  if (typeof document !== 'undefined') return elementFrame(bytes, mime, options);
  return codecFrame(bytes, mime, options);
}

interface FrameOptions {
  side?: number;
  type?: 'image/png' | 'image/webp';
  quality?: number;
  second?: number;
}

async function elementFrame(bytes: Uint8Array, mime: Mime, options: FrameOptions): Promise<Uint8Array> {
  const url = URL.createObjectURL(toBlob(bytes, mime));
  const element = document.createElement('video');
  element.muted = true;
  element.preload = 'auto';
  element.playsInline = true;
  try {
    await new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('This device can’t play this kind of video')), 8000);
      element.onerror = () => fail(new Error('This device can’t play this kind of video'));
      element.onloadeddata = () => {
        clearTimeout(timer);
        ok();
      };
      element.src = url;
    });
    const second = Math.min(options.second ?? 0, Math.max(0, (element.duration || 0) - 0.05));
    if (second > 0) {
      await new Promise<void>((ok) => {
        element.onseeked = () => ok();
        element.currentTime = second;
      });
    }
    const width = element.videoWidth;
    const height = element.videoHeight;
    if (!width || !height) throw new Error('Couldn’t read a picture from this video');
    const scale = Math.min(1, (options.side ?? Math.max(width, height)) / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext('2d')!.drawImage(element, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, options.type ?? 'image/png', options.quality));
    if (!blob) throw new Error('Couldn’t make a picture');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    element.removeAttribute('src');
    element.load();
    URL.revokeObjectURL(url);
  }
}

async function codecFrame(bytes: Uint8Array, mime: Mime, options: FrameOptions): Promise<Uint8Array> {
  const { Input, BlobSource, ALL_FORMATS, CanvasSink } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(toBlob(bytes, mime)), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('No picture in this video');
    if (!(await track.canDecode())) throw new Error('This device can’t play this kind of video');
    const side = options.side ?? Math.max(track.displayWidth, track.displayHeight);
    const scale = Math.min(1, side / Math.max(track.displayWidth, track.displayHeight));
    const sink = new CanvasSink(track, {
      width: Math.max(1, Math.round(track.displayWidth * scale)),
      height: Math.max(1, Math.round(track.displayHeight * scale)),
      alpha: true,
    });
    const start = await track.getFirstTimestamp();
    const frame = await sink.getCanvas(Math.max(start, options.second ?? 0));
    if (!frame) throw new Error('Couldn’t read a picture from this video');
    const canvas = frame.canvas as OffscreenCanvas | HTMLCanvasElement;
    const blob =
      'convertToBlob' in canvas
        ? await canvas.convertToBlob({ type: options.type ?? 'image/png', quality: options.quality })
        : await new Promise<Blob | null>((ok) => (canvas as HTMLCanvasElement).toBlob(ok, options.type ?? 'image/png', options.quality));
    if (!blob) throw new Error('Couldn’t make a picture');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    input.dispose();
  }
}

/** A plain dark card with a play mark, for a video this device can't decode. Works in a worker. */
export async function videoCard(side = 256): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(side, side);
  const draw = canvas.getContext('2d')!;
  draw.fillStyle = '#2b2f3a';
  draw.fillRect(0, 0, side, side);
  draw.fillStyle = 'rgba(255,255,255,0.85)';
  draw.beginPath();
  draw.moveTo(side * 0.4, side * 0.3);
  draw.lineTo(side * 0.72, side * 0.5);
  draw.lineTo(side * 0.4, side * 0.7);
  draw.closePath();
  draw.fill();
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })).arrayBuffer());
}
