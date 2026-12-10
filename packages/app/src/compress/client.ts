// Talks to the encoding worker. Only the newest job matters (people drag sliders), so starting one cancels the one before.
import type { GifEdit } from '../gifedit';
import type { Rendered } from './pipeline';
import type { StillFit, StillOut, StillResult } from './still';
import type { Done, Job, Reply } from './worker';

export interface Encoder {
  animation(original: Uint8Array, edit: GifEdit, onProgress?: (f: number) => void): Promise<Rendered>;
  still(pixels: { rgba: Uint8ClampedArray; width: number; height: number }, out: StillOut, fit?: StillFit | null): Promise<StillResult & { fits: boolean }>;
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

  const send = (job: Job, onProgress?: (f: number) => void): Promise<Done> => {
    cancel();
    return new Promise((resolve, reject) => {
      abort = reject;
      const finish = (reply: Reply) => {
        if ('progress' in reply) return onProgress?.(reply.progress);
        abort = null;
        if (reply.ok) resolve(reply);
        else reject(new Error(reply.error));
      };
      if (typeof Worker === 'undefined') {
        // No workers here (a very old WebView): the work runs on the main thread, giving the screen a turn between steps.
        void import('./worker').then(({ run }) => run(job, (f) => onProgress?.(f)).then(finish));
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
    async animation(original, edit, onProgress) {
      const reply = await send({ type: 'animation', original, edit }, onProgress);
      return reply.animation!;
    },
    async still(pixels, out, fit = null) {
      const reply = await send({ type: 'still', ...pixels, out, fit });
      return reply.still!;
    },
    cancel,
  };
}
