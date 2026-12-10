// Runs the heavy encoding off the main thread, so the screen stays smooth while a picture is squeezed.
import type { GifEdit } from '../gifedit';
import { renderAnimation, type Rendered } from './pipeline';
import { fitStill, encodeStill, hasAlpha, type StillFit, type StillOut, type StillResult } from './still';

export type Job =
  | { type: 'animation'; original: Uint8Array; edit: GifEdit }
  | { type: 'still'; rgba: Uint8ClampedArray; width: number; height: number; out: StillOut; fit: StillFit | null };

export interface Done {
  ok: true;
  animation?: Rendered;
  still?: StillResult & { fits: boolean };
}
export type Reply = { progress: number } | Done | { ok: false; error: string };

export async function run(job: Job, progress: (fraction: number) => void): Promise<Reply> {
  try {
    if (job.type === 'animation') return { ok: true, animation: await renderAnimation(job.original, job.edit, { progress }) };
    const pixels = { rgba: job.rgba, width: job.width, height: job.height };
    const format = job.out.format === 'keep' ? (hasAlpha(job.rgba) ? 'png' : 'webp') : job.out.format;
    if (job.fit) {
      const found = await fitStill(pixels, job.out, job.fit);
      if (!found) throw new Error('No format fits those limits');
      return { ok: true, still: { ...found.result, fits: found.fits } };
    }
    return { ok: true, still: { ...(await encodeStill(pixels, job.out, format)), fits: true } };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

self.onmessage = async (event: MessageEvent<Job>) => {
  const reply = await run(event.data, (progress) => (self as unknown as Worker).postMessage({ progress }));
  (self as unknown as Worker).postMessage(reply);
};
