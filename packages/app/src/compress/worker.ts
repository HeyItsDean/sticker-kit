// Runs the heavy encoding off the main thread, so the screen stays smooth while a picture is squeezed.
import type { GifEdit } from '../gifedit';
import { renderAnimation, webpFromFrames, type Rendered } from './pipeline';
import type { Frame } from './frames';
import { analyseContent } from './analyze';
import { fitStill, encodeStill, encodeBest, encodeAvif, withQuality, hasAlpha, type AvifResult, type StillFit, type StillOut, type StillResult } from './still';

export type Job =
  | { type: 'animation'; original: Uint8Array; edit: GifEdit }
  | { type: 'still'; rgba: Uint8ClampedArray; width: number; height: number; out: StillOut; fit: StillFit | null }
  | { type: 'frames'; frames: Frame[]; width: number; height: number; repeats: number }
  | { type: 'avif'; rgba: Uint8ClampedArray; width: number; height: number; quality: number };

export interface Done {
  ok: true;
  animation?: Rendered;
  still?: StillResult & { fits: boolean };
  avif?: AvifResult;
}
export type Reply = { progress: number } | { estimate: number } | Done | { ok: false; error: string };

export async function run(job: Job, progress: (fraction: number) => void, estimate: (bytes: number) => void = () => {}): Promise<Reply> {
  try {
    if (job.type === 'animation') return { ok: true, animation: await renderAnimation(job.original, job.edit, { progress, estimate }) };
    if (job.type === 'frames') return { ok: true, animation: await webpFromFrames({ frames: job.frames, width: job.width, height: job.height, repeats: job.repeats }, { progress }) };
    const pixels = { rgba: job.rgba, width: job.width, height: job.height };
    if (job.type === 'avif') return { ok: true, avif: await encodeAvif(pixels, job.quality, analyseContent(job.rgba, job.width, job.height).kind) };
    if (job.fit) {
      const found = await fitStill(pixels, job.out, job.fit);
      if (!found) throw new Error('No format fits those limits');
      return { ok: true, still: { ...(await withQuality(pixels, found.result)), fits: found.fits } };
    }
    // Best fit: what the picture is made of decides how it is stored. Otherwise exactly what was asked for.
    if (job.out.format === 'keep') {
      return { ok: true, still: { ...(await withQuality(pixels, await encodeBest(pixels, job.out, estimate))), fits: true } };
    }
    const made = await encodeStill(pixels, job.out, job.out.format, 'final', { hint: analyseContent(job.rgba, job.width, job.height).kind === 'photo' ? 'photo' : 'graph' });
    return { ok: true, still: { ...(await withQuality(pixels, made)), fits: true } };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

self.onmessage = async (event: MessageEvent<Job>) => {
  const post = (message: Reply) => (self as unknown as Worker).postMessage(message);
  post(await run(event.data, (progress) => post({ progress }), (estimate) => post({ estimate })));
};

export { hasAlpha };
