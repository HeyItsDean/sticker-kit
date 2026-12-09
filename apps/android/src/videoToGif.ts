import { applyPalette, GIFEncoder, quantize } from 'gifenc';

/** Messaging apps send their GIFs as short silent videos. These keep the converted copy small. */
export const MAX_SECONDS = 10;
export const MAX_WIDTH = 360;
export const FRAMES_PER_SECOND = 12;

export const isVideo = (mime: string) => mime.toLowerCase().startsWith('video/');

/** Plays a video file in a hidden element and waits until it can be read frame by frame. */
function load(blob: Blob): Promise<{ video: HTMLVideoElement; release(): void }> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const release = () => {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  };
  return new Promise((resolve, reject) => {
    video.onloadeddata = () => resolve({ video, release });
    video.onerror = () => {
      release();
      reject(new Error('This video can’t be played here'));
    };
    video.src = url;
  });
}

const seek = (video: HTMLVideoElement, time: number) =>
  new Promise<void>((resolve, reject) => {
    video.onseeked = () => resolve();
    video.onerror = () => reject(new Error('Couldn’t read the video'));
    video.currentTime = time;
  });

/** Turns a short video, such as a GIF shared from WhatsApp, into a real animated GIF. */
export async function videoToGif(blob: Blob): Promise<Blob> {
  const { video, release } = await load(blob);
  try {
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? Math.min(video.duration, MAX_SECONDS) : 1;
    const scale = Math.min(1, MAX_WIDTH / (video.videoWidth || MAX_WIDTH));
    const width = Math.max(2, Math.round((video.videoWidth || MAX_WIDTH) * scale));
    const height = Math.max(2, Math.round((video.videoHeight || MAX_WIDTH) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No room to draw the video');

    const encoder = GIFEncoder();
    const count = Math.max(1, Math.floor(duration * FRAMES_PER_SECOND));
    const delay = Math.round(1000 / FRAMES_PER_SECOND);
    for (let i = 0; i < count; i++) {
      // Stay just inside the end so the last seek lands on a real frame.
      await seek(video, Math.min((i / FRAMES_PER_SECOND), Math.max(0, duration - 0.001)));
      context.drawImage(video, 0, 0, width, height);
      const { data } = context.getImageData(0, 0, width, height);
      const palette = quantize(data, 256);
      encoder.writeFrame(applyPalette(data, palette), width, height, { palette, delay });
    }
    encoder.finish();
    return new Blob([encoder.bytes() as BlobPart], { type: 'image/gif' });
  } finally {
    release();
  }
}
