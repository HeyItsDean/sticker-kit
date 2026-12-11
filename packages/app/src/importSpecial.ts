// A WebM with sound is kept as a video sticker (see core/video.ts). Files that aren't pictures but become stickers: Lottie animations (.json, .tgs, .lottie), WebM video stickers and SVG drawings.
// Each is drawn or decoded into frames and stored as an ordinary animated WebP, so the library, viewer, sharing and sync
// treat it like any other moving sticker. A Lottie animation is also kept behind the sticker, so Telegram can get a
// sharp vector .tgs from it later.

import { inspectVideo, type ImportOptions, type ImportReport, type Library } from '@stickerkit/core';
import { makeEncoder } from './compress/client';
import { openWebm } from './compress/vp9';
import { readWebm } from './compress/webm';
import { LottieError, inspectLottie, looksLikeLottie, readLottie } from './lottie/lottie';
import { renderLottie, renderPlan } from './lottie/render';
import { SvgError, rasterizeSvg, sanitizeSvg } from './svg/svg';
import { getSvgSize } from './settings';

export type Special = 'lottie' | 'webm' | 'svg';

const isWebm = (b: Uint8Array) => b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;

/** What a file is, when it is one of these. Judged by its name first (a .lottie is a zip), then by its first bytes. */
export function specialKind(name: string, head: Uint8Array): Special | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  // MP4 files are video stickers as they are; no special handling is needed.
  if (ext === 'webm' || isWebm(head)) return 'webm';
  if (ext === 'svg') return 'svg';
  if (ext === 'tgs' || ext === 'lottie' || ext === 'json') return 'lottie';
  return null;
}

const skipped = (name: string, reason: string): ImportReport => ({ added: [], existing: [], skipped: [{ name, reason }] });

/** Adds one Lottie or WebM file to the library as an animated sticker. Never throws for a bad file: it says why it was skipped. */
export async function importSpecial(lib: Library, file: { name: string; folder?: string; bytes: Uint8Array }, kind: Special, options: ImportOptions): Promise<ImportReport> {
  if (kind === 'svg') return importSvg(lib, file, options);
  // A WebM that has sound stays a video, so the sound is kept. One without becomes an animated WebP, as before.
  if (kind === 'webm' && inspectVideo(file.bytes)?.hasAudio) return lib.add([{ name: file.name, folder: file.folder, bytes: file.bytes }], options);
  const encoder = makeEncoder();
  try {
    let picture: { bytes: Uint8Array } | null = null;
    if (kind === 'lottie') {
      if (!looksLikeLottie(file.bytes)) return skipped(file.name, 'Not a Lottie animation');
      const { json } = readLottie(file.bytes);
      const facts = inspectLottie(json);
      const drawn = await renderLottie(json, renderPlan(facts.durationMs, facts.fps));
      picture = await encoder.frames(drawn.frames, drawn.width, drawn.height, 0);
    } else {
      const webm = readWebm(file.bytes);
      if (!webm) return skipped(file.name, 'Not a WebM video sticker');
      const opened = await openWebm(file.bytes);
      if (!opened) return skipped(file.name, 'Not a WebM video sticker');
      picture = await encoder.frames(opened.frames, opened.width, opened.height, 0);
    }
    const report = await lib.add([{ name: file.name, folder: file.folder, bytes: picture.bytes }], options);
    if (kind === 'lottie' && report.added[0]) await lib.attachVector(report.added[0], file.bytes);
    return report;
  } catch (error) {
    if (error instanceof LottieError) return skipped(file.name, error.message);
    return skipped(file.name, (error as Error).message || 'Couldn’t be opened');
  } finally {
    encoder.cancel();
  }
}

/** An SVG is cleaned, drawn once into a transparent PNG at the chosen master size, and stored as that PNG. The SVG itself is not kept. */
async function importSvg(lib: Library, file: { name: string; folder?: string; bytes: Uint8Array }, options: ImportOptions): Promise<ImportReport> {
  try {
    const clean = sanitizeSvg(file.bytes);
    const png = await rasterizeSvg(clean, getSvgSize());
    return await lib.add([{ name: file.name.replace(/\.svg$/i, '.png'), folder: file.folder, bytes: png }], options);
  } catch (error) {
    return skipped(file.name, error instanceof SvgError ? error.message : (error as Error).message || 'Couldn’t be opened');
  }
}
