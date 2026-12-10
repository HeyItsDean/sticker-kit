// Drawing a Lottie animation into plain frames. The player (lottie-web, the light canvas build with no expression support)
// is loaded only when an animation is opened, so nothing is paid for until then. It needs a canvas and the page, so this
// runs on the main thread; the encoding that follows goes to a worker.

import type { Frame } from '../compress/frames';
import { inspectLottie, sanitizeLottie, type Json } from './lottie';

export interface RenderOptions {
  /** Longest side of the pictures. */
  side: number;
  /** Most frames a second. */
  maxFps: number;
  /** Most frames in all. */
  maxFrames: number;
  /** Longest to play, in milliseconds. */
  maxMs: number;
  stopped?: () => boolean;
  progress?: (fraction: number) => void;
}

export interface Rendered {
  frames: Frame[];
  width: number;
  height: number;
}

/** A frame size and speed that keeps the whole animation inside a memory budget (all frames are held as pixels). */
export function renderPlan(durationMs: number, fps: number, want = 512): Pick<RenderOptions, 'side' | 'maxFps' | 'maxFrames' | 'maxMs'> {
  const maxMs = Math.min(durationMs, 30_000);
  const rate = Math.min(fps, 30);
  const frames = Math.max(1, Math.round((maxMs / 1000) * rate));
  const side = frames <= 100 ? want : frames <= 200 ? Math.min(want, 384) : Math.min(want, 256);
  return { side, maxFps: rate, maxFrames: Math.min(frames, 400), maxMs };
}

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Draws the animation frame by frame. Transparent where the artwork is. */
export async function renderLottie(source: Json, options: RenderOptions): Promise<Rendered> {
  const json = sanitizeLottie(source);
  const facts = inspectLottie(json);
  const scale = options.side / Math.max(facts.width, facts.height);
  const width = Math.max(2, Math.round(facts.width * scale));
  const height = Math.max(2, Math.round(facts.height * scale));
  const { default: lottie } = await import('lottie-web/build/player/lottie_light_canvas');

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  // The typings only describe the SVG player; the canvas one takes a drawing context instead of a container.
  const config = { renderer: 'canvas', loop: false, autoplay: false, animationData: json, rendererSettings: { context, clearCanvas: true, preserveAspectRatio: 'xMidYMid meet' } };
  const animation = lottie.loadAnimation(config as unknown as Parameters<typeof lottie.loadAnimation>[0]);
  try {
    const ms = Math.min(facts.durationMs, options.maxMs);
    const fps = Math.min(facts.fps, options.maxFps);
    const count = Math.max(1, Math.min(options.maxFrames, Math.round((ms / 1000) * fps)));
    const frames: Frame[] = [];
    for (let i = 0; i < count; i++) {
      if (options.stopped?.()) throw new Error('Stopped');
      animation.goToAndStop(facts.inPoint + (i * facts.fps) / fps, true);
      const pixels = context.getImageData(0, 0, width, height);
      const delay = Math.round(((i + 1) * 1000) / fps) - Math.round((i * 1000) / fps);
      frames.push({ rgba: pixels.data, delay: Math.max(10, delay) });
      options.progress?.((i + 1) / count);
      if (i % 6 === 5) await wait();
    }
    return { frames, width, height };
  } finally {
    animation.destroy();
  }
}
