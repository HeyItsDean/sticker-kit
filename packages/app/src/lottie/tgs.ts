// Telegram animated stickers (.tgs): a Lottie animation as gzipped JSON. Telegram's own rules (core.telegram.org/stickers):
// 512 × 512, up to 3 s, 60 frames a second, looped, up to 64 KB, and a list of After Effects features it can't play.
// This checks a Lottie against that list, and only writes a .tgs when nothing on it is in the way.

import { gzipSync } from 'fflate';
import { allLayers, inspectLottie, LottieError, readLottie, type Json, type LottieFacts } from './lottie';

export const TGS_SIDE = 512;
export const TGS_MAX_BYTES = 64_000;
export const TGS_MAX_MS = 3000;
export const TGS_FPS = 60;

/** The features Telegram's guide says an animated sticker must not use, in its words. */
export type Feature =
  | 'Expressions' | 'Masks' | 'Layer effects' | 'Images' | 'Solids' | 'Text' | '3D layers' | 'Merge paths'
  | 'Star shapes' | 'Gradient strokes' | 'Repeaters' | 'Time stretching' | 'Time remapping' | 'Auto-oriented layers';

const LAYER_TYPE: Record<number, Feature> = { 1: 'Solids', 2: 'Images', 5: 'Text', 13: 'Images' };

/**
 * What in this animation Telegram can't play. Found by reading the file, so it is a guide: Auto-bezier keyframes, one
 * of the guide's items, are not stored as a flag in the file and can't be seen here.
 */
export function unsupportedFeatures(json: Json): Feature[] {
  const found = new Set<Feature>();
  for (const layer of allLayers(json)) {
    if (LAYER_TYPE[layer.ty]) found.add(LAYER_TYPE[layer.ty]);
    if (layer.ddd === 1) found.add('3D layers');
    if (layer.ao === 1) found.add('Auto-oriented layers');
    if (layer.tm) found.add('Time remapping');
    if (typeof layer.sr === 'number' && layer.sr !== 1) found.add('Time stretching');
    if (Array.isArray(layer.ef) && layer.ef.length) found.add('Layer effects');
    if (layer.hasMask === true || (Array.isArray(layer.masksProperties) && layer.masksProperties.length)) found.add('Masks');
    const stack: Json[] = Array.isArray(layer.shapes) ? [...layer.shapes] : [];
    while (stack.length) {
      const item = stack.pop();
      if (!item || typeof item !== 'object') continue;
      if (item.ty === 'mm') found.add('Merge paths');
      else if (item.ty === 'sr' && item.sy === 1) found.add('Star shapes');
      else if (item.ty === 'gs') found.add('Gradient strokes');
      else if (item.ty === 'rp') found.add('Repeaters');
      if (Array.isArray(item.it)) stack.push(...item.it);
    }
  }
  if (Array.isArray(json.assets) && json.assets.some((a: Json) => a && typeof a.p === 'string' && a.p !== '')) found.add('Images');
  const stack: Json[] = [json];
  while (stack.length && !found.has('Expressions')) {
    const v = stack.pop();
    if (!v || typeof v !== 'object') continue;
    if (!Array.isArray(v) && typeof v.x === 'string' && v.x.length > 0 && 'k' in v) found.add('Expressions');
    for (const k of Object.keys(v)) stack.push(v[k]);
  }
  return [...found];
}

/** Draws nothing that Telegram counts as an animation property: names and bookkeeping are dropped to save bytes. */
const DROP = new Set(['nm', 'mn', 'ln', 'cl', 'meta', 'markers', 'tg', 'comps']);

function minify(json: Json): string {
  return JSON.stringify(json, (key, value) => {
    if (DROP.has(key)) return undefined;
    if (typeof value === 'number' && !Number.isInteger(value)) return Math.round(value * 1000) / 1000;
    return value;
  });
}

/** Fits the animation's own canvas onto 512 × 512 by parenting every top layer to a scaling null layer. */
function onto512(json: Json, facts: LottieFacts): void {
  if (facts.width === TGS_SIDE && facts.height === TGS_SIDE) return;
  const scale = TGS_SIDE / Math.max(facts.width, facts.height);
  const taken = new Set<number>(json.layers.map((l: Json) => l.ind).filter((n: unknown) => typeof n === 'number'));
  let ind = 1;
  while (taken.has(ind)) ind++;
  for (const layer of json.layers) if (layer.parent === undefined) layer.parent = ind;
  const still = (k: number[]) => ({ a: 0, k });
  json.layers.push({
    ddd: 0, ind, ty: 3, sr: 1, ao: 0, st: 0, bm: 0, ip: json.ip, op: json.op,
    ks: { o: { a: 0, k: 0 }, r: { a: 0, k: 0 }, p: still([(TGS_SIDE - facts.width * scale) / 2, (TGS_SIDE - facts.height * scale) / 2, 0]), a: still([0, 0, 0]), s: still([scale * 100, scale * 100, 100]) },
  });
  json.w = TGS_SIDE;
  json.h = TGS_SIDE;
}

export interface TgsResult {
  /** The .tgs file, or null when something stands in the way. */
  bytes: Uint8Array | null;
  /** What stands in the way, in plain words. Empty when `bytes` is there. */
  problems: string[];
  /** Things changed to make it fit, for a note. */
  changes: string[];
  fps: number;
}

/** A Lottie as a .tgs, only if it ends up meeting Telegram's rules. Never throws for a bad animation: it says why. */
export function makeTgs(source: Json): TgsResult {
  let facts: LottieFacts;
  try {
    facts = inspectLottie(source);
  } catch (error) {
    return { bytes: null, problems: [(error as Error).message], changes: [], fps: 0 };
  }
  const problems: string[] = [];
  const changes: string[] = [];
  const features = unsupportedFeatures(source);
  if (features.length) problems.push(`Telegram can’t play: ${features.join(', ')}`);
  if (facts.width !== facts.height) changes.push(`Fitted onto a 512 × 512 canvas`);
  else if (facts.width !== TGS_SIDE) changes.push('Scaled to 512 × 512');
  const json = JSON.parse(JSON.stringify(source)) as Json;
  // Play time: cut the end off rather than refuse.
  const maxFrames = Math.floor((TGS_MAX_MS / 1000) * facts.fps);
  if (facts.frames > maxFrames) {
    json.op = facts.inPoint + maxFrames;
    changes.push('Cut to 3 seconds');
  }
  onto512(json, facts);
  json.tgs = 1;
  const text = new TextEncoder().encode(minify(json));
  // gzip -n -9: best squeeze, no file name, no date.
  const bytes = gzipSync(text, { level: 9, mem: 12, mtime: 0 });
  if (bytes.length > TGS_MAX_BYTES) problems.push(`It is ${Math.round(bytes.length / 1000)} KB, over Telegram’s 64 KB. Simplify the artwork (fewer points and layers)`);
  if (Math.abs(facts.fps - TGS_FPS) > 0.5) changes.push(`Telegram asks for ${TGS_FPS} frames a second; this runs at ${Math.round(facts.fps)}`);
  return { bytes: problems.length ? null : bytes, problems, changes, fps: facts.fps };
}

/** Facts of a .tgs file for the checker: null when the bytes aren't one. */
export function readTgs(bytes: Uint8Array): { facts: LottieFacts; features: Feature[] } | null {
  try {
    const { json, kind } = readLottie(bytes);
    if (kind !== 'tgs') return null;
    return { facts: inspectLottie(json), features: unsupportedFeatures(json) };
  } catch (error) {
    if (error instanceof LottieError) return null;
    throw error;
  }
}
