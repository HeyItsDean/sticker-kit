// Making the finished moving picture from an original and an edit: take the frames apart, keep the chosen ones, crop,
// resize, change the speed, thin them out if asked, and store the result in the chosen format (searching for a size
// when one is wanted). Works for GIFs and animated WebPs, and runs in a worker.

import { cropFrame, outputSize, resize, type GifEdit } from '../gifedit';
import { shaper } from '../shapes';
import { check, EXT, MIME, encodeAs, fitInto, type Control, type Format, type Picture } from './encode';
import { breathe, eachFrameOf, inspectAnimation, thin, type Animation, type Frame } from './frames';
import { NEUTRAL_OUTPUT, isPlainOutput, type Output } from './options';
import { buildWebp, parseWebp } from './webp';
import { analyseFrames, type Content } from './analyze';
import type { Quality } from './measure';
import { estimateMoving, framesToMeasure, measureMoving } from './verify';
import type { WebpSettings } from './webpout';

export interface Rendered {
  bytes: Uint8Array;
  mime: (typeof MIME)[Format];
  ext: (typeof EXT)[Format];
  format: Format;
  width: number;
  height: number;
  frames: number;
  /** False when a wanted file size could not be reached. */
  fits: boolean;
  detail: string;
  /** How close the file looks to the picture it was made from. Null when it could not be measured. */
  quality?: Quality | null;
  /** What the picture is made of, as the encoder saw it. */
  content?: Content['kind'];
}

/**
 * Ways to store a WebP that suit what the picture is, for when nothing was chosen by hand. The smallest wins.
 * Flat artwork: lossless, or lossy and lossless frame by frame. Gradients: near-lossless too. Photographs: lossy only,
 * because lossless is never close for them and trying it only costs time.
 */
export function webpCandidates(content: Content, o: Output): Partial<WebpSettings>[] {
  if (o.lossless) return [{ hint: content.kind === 'photo' ? 'photo' : 'graph' }];
  switch (content.kind) {
    case 'pixel':
    case 'flat':
      return [{ lossless: true, nearLossless: 100, hint: 'graph' }, { mixed: true, hint: 'graph' }];
    case 'gradient':
      return [{ lossless: true, nearLossless: 60, hint: 'default' }, { mixed: true }];
    default:
      return [{ hint: 'photo' }];
  }
}

/** Sensible settings for a format when the person has not picked any: a conversion should just work and come out small. */
export function defaultsFor(format: Format, source: Animation): Output {
  const base = NEUTRAL_OUTPUT;
  // A lossy WebP was probably made around 75, so editing it at 75 does not make it bigger.
  if (format === 'webp') return { ...base, quality: source.kind === 'webp' ? 75 : 85, lossless: source.kind === 'webp' && source.lossless };
  if (format === 'gif') return { ...base, colors: 256, dither: source.kind === 'webp' ? 'diffuse' : 'none', smoothing: source.kind === 'webp' ? 2 : 0 };
  return { ...base, colors: 256, dither: 'none', lossless: false };
}

/** The settings to use, filling in defaults for the "as is" choices. */
export function resolve(out: Output, source: Animation): { format: Format; out: Output } {
  const format: Format = out.format === 'keep' ? source.kind : out.format;
  return { format, out: untouched(out) ? { ...defaultsFor(format, source), targetBytes: out.targetBytes } : out };
}

export const repeatsFor = (loops: GifEdit['loops'], original: number): number => {
  if (loops === 'keep') return original;
  if (loops === 'forever') return 0;
  return loops - 1 === 0 ? -1 : loops - 1;
};

/** The edit's frames: kept, in play order, cropped, resized and at the chosen speed. */
export async function collect(original: Uint8Array, edit: GifEdit, anim: Animation, control: Control = {}): Promise<Picture> {
  const last = Math.max(0, anim.count - 1);
  const from = Math.min(last, Math.max(0, edit.from));
  const to = Math.min(last, Math.max(from, edit.to ?? last));
  const [w, h] = outputSize(anim.width, anim.height, edit);
  let frames: Frame[] = [];
  const shape = shaper(edit.shape, w, h);
  for await (const f of eachFrameOf(original)) {
    if (f.index < from) continue;
    if (f.index > to) break;
    check(control);
    const cut = cropFrame(f.rgba, anim.width, anim.height, edit.crop);
    // A delay under 20 ms plays as 100 in browsers for GIF, so GIFs keep that rule; WebP keeps what it says (at least 10 ms).
    const base = anim.kind === 'gif' && f.delay < 20 ? 100 : Math.max(10, f.delay);
    const rgba = resize(cut.rgba, cut.width, cut.height, w, h);
    if (shape) shape(rgba);
    frames.push({ rgba, delay: Math.max(10, Math.round(base / edit.speed)) });
    control.progress?.(0.1 * ((f.index - from + 1) / (to - from + 1)));
    if (frames.length % 4 === 0) await breathe();
  }
  if (edit.reverse) frames = frames.reverse();
  return { frames, width: w, height: h, repeats: repeatsFor(edit.loops, anim.repeats) };
}

/** Changing only speed or repeats on a WebP rewrites its timing and leaves the pictures untouched. */
export function retimeWebp(original: Uint8Array, speed: number, loops: GifEdit['loops']): Uint8Array | null {
  const file = parseWebp(original);
  if (!file || !file.animated) return null;
  const anim = inspectAnimation(original)!;
  const repeats = repeatsFor(loops, anim.repeats);
  return buildWebp(
    file.width,
    file.height,
    repeats < 0 ? 1 : repeats === 0 ? 0 : repeats + 1,
    file.frames.map((f) => ({ ...f, duration: Math.max(10, Math.round(f.duration / speed)), hasAlpha: f.hasAlpha })),
  );
}

const onlyTiming = (edit: GifEdit) => JSON.stringify({ ...edit, speed: 1, loops: 'keep' }) === JSON.stringify({ ...edit, speed: 1, loops: 'keep', from: 0, to: null, reverse: false, crop: { x: 0, y: 0, w: 1, h: 1 }, maxSide: null, out: NEUTRAL_OUTPUT });

export const untouched = (o: Output) => JSON.stringify({ ...o, format: 'keep', targetBytes: null }) === JSON.stringify(NEUTRAL_OUTPUT);

/** The finished picture. */
export async function renderAnimation(original: Uint8Array, edit: GifEdit, control: Control = {}): Promise<Rendered> {
  const anim = inspectAnimation(original);
  if (!anim) throw new Error('This picture can’t be edited');
  if (anim.kind === 'webp' && isPlainOutput(edit.out) && onlyTiming(edit)) {
    const bytes = retimeWebp(original, edit.speed, edit.loops);
    if (bytes) return { bytes, mime: MIME.webp, ext: 'webp', format: 'webp', width: anim.width, height: anim.height, frames: anim.count, fits: true, detail: 'WebP, pictures untouched' };
  }
  const picture = await collect(original, edit, anim, control);
  const { format, out } = resolve(edit.out, anim);
  const thinned = out.fps || out.every > 1 ? { ...picture, frames: thin(picture.frames, out.fps, out.every) } : picture;
  control.progress?.(0.15);
  const content = analyseFrames(thinned.frames, thinned.width, thinned.height);
  const auto = format === 'webp' && untouched(edit.out) && !out.targetBytes;
  const candidates = auto ? webpCandidates(content, out) : [format === 'webp' ? { hint: out.lossless ? (content.kind === 'photo' ? ('photo' as const) : ('graph' as const)) : ('default' as const) } : {}];
  control.estimate?.(await estimateMoving(thinned, format, out, control, candidates[0]));
  const ask: Control = { ...control, sample: format === 'apng' ? framesToMeasure(thinned.frames.length) : undefined };
  let encoded;
  let fits = true;
  if (out.targetBytes) {
    const r = await fitInto(thinned, format, out, { maxBytes: out.targetBytes, maxSide: null, square: false }, ask);
    encoded = r.result;
    fits = r.fits;
  } else {
    // Several ways to store flat artwork are tried quickly, then the smallest is made again with the slow, small settings.
    // Photographs get just the one.
    let pick = candidates[0];
    if (candidates.length > 1) {
      const quick: Awaited<ReturnType<typeof encodeAs>>[] = [];
      for (const override of candidates) quick.push(await encodeAs(format, thinned, out, 'search', ask, override));
      const at = quick.reduce((best, r, i) => (r.bytes.length < quick[best].bytes.length ? i : best), 0);
      pick = candidates[at];
      encoded = quick[at];
    }
    const slow = await encodeAs(format, thinned, out, 'final', ask, pick);
    if (!encoded || slow.bytes.length <= encoded.bytes.length) encoded = slow;
  }
  const quality = await measureMoving(thinned, encoded!);
  return { bytes: encoded!.bytes, mime: MIME[format], ext: EXT[format], format, width: encoded!.width, height: encoded!.height, frames: encoded!.frames, fits, detail: encoded!.detail, quality, content: content.kind };
}

/** One frame with the crop and size of the edit applied, as plain pixels. Null when there is no such frame. */
export async function frameAtAny(original: Uint8Array, index: number, edit: Pick<GifEdit, 'crop' | 'maxSide'> & Partial<Pick<GifEdit, 'shape'>>): Promise<{ rgba: Uint8ClampedArray; width: number; height: number } | null> {
  const anim = inspectAnimation(original);
  if (!anim || index < 0 || index >= anim.count) return null;
  for await (const f of eachFrameOf(original)) {
    if (f.index !== index) continue;
    const cut = cropFrame(f.rgba, anim.width, anim.height, edit.crop);
    const [w, h] = outputSize(anim.width, anim.height, edit);
    const rgba = resize(cut.rgba, cut.width, cut.height, w, h);
    if (edit.shape) shaper(edit.shape, w, h)?.(rgba);
    return { rgba, width: w, height: h };
  }
  return null;
}

/**
 * Frames that were drawn rather than read from a file (a Lottie animation, a video) as an animated WebP, in whatever way
 * suits what they show: flat artwork goes lossless or mixed, photographs lossy. The smallest of the quick tries is kept.
 */
export async function webpFromFrames(picture: Picture, control: Control = {}): Promise<Rendered> {
  const out: Output = { ...NEUTRAL_OUTPUT, format: 'webp', quality: 85 };
  const content = analyseFrames(picture.frames, picture.width, picture.height);
  // The slowest libwebp setting takes minutes on a hundred big frames, and it is a one-off import: the quick settings are used.
  const candidates = webpCandidates(content, out);
  let encoded: Awaited<ReturnType<typeof encodeAs>> | null = null;
  for (const override of candidates) {
    const tried = await encodeAs('webp', picture, out, 'search', control, override);
    if (!encoded || tried.bytes.length < encoded.bytes.length) encoded = tried;
  }
  const done = encoded!;
  return { bytes: done.bytes, mime: MIME.webp, ext: 'webp', format: 'webp', width: done.width, height: done.height, frames: done.frames, fits: true, detail: done.detail, content: content.kind };
}
