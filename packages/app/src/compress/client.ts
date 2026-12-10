// Talks to the encoding worker. Only the newest job matters (people drag sliders), so starting one cancels the one before.
import type { GifEdit } from '../gifedit';
import type { Rendered } from './pipeline';
import type { Frame } from './frames';
import type { AvifResult, StillFit, StillOut, StillResult } from './still';
import type { Done, Job, Reply } from './worker';

export interface Encoder {
  /** `onEstimate` hears about how big the file will be, a moment before the real one is done. */
  animation(original: Uint8Array, edit: GifEdit, onProgress?: (f: number) => void, onEstimate?: (bytes: number) => void): Promise<Rendered>;
  still(pixels: { rgba: Uint8ClampedArray; width: number; height: number }, out: StillOut, fit?: StillFit | null, onEstimate?: (bytes: number) => void): Promise<StillResult & { fits: boolean }>;
  /** The same picture as AVIF, for websites. The encoder (about 3.5 MB) is fetched the first time. */
  avif(pixels: { rgba: Uint8ClampedArray; width: number; height: number }, quality: number): Promise<AvifResult>;
  /** Frames drawn rather than read from a file (Lottie, video) as an animated WebP. */
  frames(frames: Frame[], width: number, height: number, repeats: number, onProgress?: (f: number) => void): Promise<Rendered>;
  /** Stops whatever is running. */
  cancel(): void;
}

export function makeEncoder(): Encoder {
  let worker: Worker | null = null;
  let abort: ((error: Error) => void) | null = null;

  const cancel = () => {
    worker?.terminate();
    worker = null;
    abort?.(new Error('Stopped'));
    abort = null;
  };

  const send = (job: Job, onProgress?: (f: number) => void, onEstimate?: (bytes: number) => void): Promise<Done> => {
    cancel();
    return new Promise((resolve, reject) => {
      abort = reject;
      const finish = (reply: Reply) => {
        if ('progress' in reply) return onProgress?.(reply.progress);
        if ('estimate' in reply) return onEstimate?.(reply.estimate);
        abort = null;
        if (reply.ok) resolve(reply);
        else reject(new Error(reply.error));
      };
      if (typeof Worker === 'undefined') {
        // No workers here (a very old WebView): the work runs on the main thread, giving the screen a turn between steps.
        void import('./worker').then(({ run }) => run(job, (f) => onProgress?.(f), (b) => onEstimate?.(b)).then(finish));
        return;
      }
      const w = (worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
      w.onmessage = (event: MessageEvent<Reply>) => finish(event.data);
      w.onerror = () => {
        abort = null;
        reject(new Error('The compressor couldn’t start on this device'));
      };
      w.postMessage(job);
    });
  };

  return {
    async animation(original, edit, onProgress, onEstimate) {
      const reply = await send({ type: 'animation', original, edit }, onProgress, onEstimate);
      return reply.animation!;
    },
    async frames(frames, width, height, repeats, onProgress) {
      const reply = await send({ type: 'frames', frames, width, height, repeats }, onProgress);
      return reply.animation!;
    },
    async still(pixels, out, fit = null, onEstimate) {
      const reply = await send({ type: 'still', ...pixels, out, fit }, undefined, onEstimate);
      return reply.still!;
    },
    async avif(pixels, quality) {
      const reply = await send({ type: 'avif', ...pixels, quality });
      return reply.avif!;
    },
    cancel,
  };
}
