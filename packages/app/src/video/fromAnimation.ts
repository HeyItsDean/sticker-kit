// Turns a moving picture (GIF or animated WebP) into a silent video, so a sound can be added to it in the video editor.
// Video has no see-through, so the picture goes on a white background. The original sticker is left as it is.

import { eachFrameOf, inspectAnimation } from '../compress/frames';
import { videoSupport, type Rendered } from './edit';

/** The longest a sound sticker can be here, in milliseconds. WhatsApp plays them in short loops. */
const MAX_MS = 30_000;

export async function animationToVideo(bytes: Uint8Array, signal?: AbortSignal): Promise<Rendered> {
  const info = inspectAnimation(bytes);
  if (!info) throw new Error('This animation can’t be taken apart here');
  const support = await videoSupport();
  if (!support.mp4 && !support.webm) throw new Error('This browser can’t make video. Try Chrome, Edge or the Android app.');
  const format = support.mp4 ? 'mp4' : 'webm';
  // Video sizes must be even.
  const width = Math.max(2, info.width - (info.width % 2));
  const height = Math.max(2, info.height - (info.height % 2));

  const mb = await import('mediabunny');
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: format === 'mp4' ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(), target });
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  const source = new mb.CanvasSource(canvas, { codec: format === 'mp4' ? 'avc' : 'vp9', bitrate: mb.QUALITY_HIGH });
  output.addVideoTrack(source);
  await output.start();
  let time = 0;
  for await (const frame of eachFrameOf(bytes)) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (time * 1000 >= MAX_MS) break;
    const picture = new OffscreenCanvas(info.width, info.height);
    picture.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(frame.rgba), info.width, info.height), 0, 0);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(picture, 0, 0);
    const seconds = Math.max(0.02, frame.delay / 1000);
    await source.add(time, seconds);
    time += seconds;
  }
  source.close();
  await output.finalize();
  if (!target.buffer) throw new Error('The video came out empty');
  return { bytes: new Uint8Array(target.buffer), mime: format === 'mp4' ? 'video/mp4' : 'video/webm', ext: format };
}
