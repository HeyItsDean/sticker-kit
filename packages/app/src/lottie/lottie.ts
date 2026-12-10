// Reading Lottie animations (plain .json, Telegram's .tgs, and .lottie packs) safely. A Lottie file is data that someone
// else wrote, so every read has a ceiling: how big it may be unpacked, how deep it nests, how many layers and frames it may
// have. Nothing here runs any of it; the pictures are drawn later by a player with expressions switched off.

import { Gunzip, unzipSync } from 'fflate';

export type LottieKind = 'json' | 'tgs' | 'dotlottie';

/** The ceilings. A real sticker is a few dozen KB; these leave room without letting a hostile file hurt the device. */
export const LIMITS = {
  /** Largest the JSON may be once unpacked. */
  jsonBytes: 8 * 1024 * 1024,
  /** Layers in all, counting those inside precompositions. */
  layers: 1500,
  /** How deeply the JSON may nest. */
  depth: 60,
  /** Frames in the animation's own timeline. */
  frames: 3600,
  /** Longest canvas side. */
  side: 4096,
  /** Longest it may play, in seconds, when turned into a sticker. */
  seconds: 30,
} as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

export interface Lottie {
  json: Json;
  kind: LottieKind;
}

export class LottieError extends Error {}

const gzipped = (b: Uint8Array) => b.length > 18 && b[0] === 0x1f && b[1] === 0x8b;
const zipped = (b: Uint8Array) => b.length > 30 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** Cheap look at the first bytes: could this be a Lottie file (JSON, gzipped JSON or a zip)? Does not prove it. */
export function looksLikeLottie(b: Uint8Array): boolean {
  if (gzipped(b) || zipped(b)) return true;
  for (let i = 0; i < Math.min(b.length, 8); i++) {
    const c = b[i];
    if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || (i === 0 && c === 0xef) || (i === 1 && c === 0xbb) || (i === 2 && c === 0xbf)) continue;
    return c === 0x7b;
  }
  return false;
}

/** Unpacks gzip, stopping the moment the output passes `cap`. Fed in small pieces so one piece can't expand without end. */
export function gunzipCapped(data: Uint8Array, cap: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let broke: LottieError | null = null;
  const stream = new Gunzip((chunk) => {
    total += chunk.length;
    if (total > cap) broke = new LottieError('Too big once unpacked');
    else chunks.push(chunk);
  });
  const piece = 2048;
  try {
    for (let at = 0; at < data.length && !broke; at += piece) stream.push(data.subarray(at, Math.min(data.length, at + piece)), at + piece >= data.length);
  } catch {
    throw new LottieError('Not a valid compressed animation');
  }
  if (broke) throw broke;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The deepest nesting in a parsed value, found without recursion so a hostile file can't overflow the stack. */
function deepest(root: Json, limit: number): number {
  let max = 0;
  const stack: [Json, number][] = [[root, 1]];
  while (stack.length) {
    const [v, d] = stack.pop()!;
    if (d > max) max = d;
    if (max > limit) return max;
    if (v && typeof v === 'object') for (const k of Object.keys(v)) stack.push([v[k], d + 1]);
  }
  return max;
}

const decode = (b: Uint8Array): Json => {
  try {
    return JSON.parse(new TextDecoder('utf-8').decode(b));
  } catch {
    throw new LottieError('Not a Lottie animation (the file isn’t valid JSON)');
  }
};

/** Reads a .json, .tgs or .lottie file. Throws a LottieError with a plain message for anything wrong. */
export function readLottie(bytes: Uint8Array): Lottie {
  let kind: LottieKind = 'json';
  let text = bytes;
  if (gzipped(bytes)) {
    kind = 'tgs';
    text = gunzipCapped(bytes, LIMITS.jsonBytes);
  } else if (zipped(bytes)) {
    kind = 'dotlottie';
    let files: Record<string, Uint8Array>;
    try {
      // Only the animation files are unpacked, and each no bigger than the ceiling (the size it claims is also the room it gets).
      files = unzipSync(bytes, { filter: (f) => /^(animations|a)\/[^/]+\.json$/i.test(f.name) && f.originalSize <= LIMITS.jsonBytes });
    } catch {
      throw new LottieError('Not a valid .lottie file');
    }
    const names = Object.keys(files).sort();
    if (!names.length) throw new LottieError('This .lottie file has no animation in it');
    text = files[names[0]];
  } else if (text.length > LIMITS.jsonBytes) {
    throw new LottieError('Too big to be a sticker animation');
  }
  const json = decode(text);
  if (deepest(json, LIMITS.depth) > LIMITS.depth) throw new LottieError('Nested too deeply to be safe');
  return { json, kind };
}

export interface LottieFacts {
  width: number;
  height: number;
  fps: number;
  /** First and last frame, in the animation's own count. */
  inPoint: number;
  outPoint: number;
  frames: number;
  durationMs: number;
  layers: number;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Every layer, including those inside precompositions, without recursion. */
export function allLayers(json: Json): Json[] {
  const out: Json[] = [];
  const lists: Json[] = [json.layers, ...(Array.isArray(json.assets) ? json.assets.map((a: Json) => a?.layers) : [])];
  for (const list of lists) if (Array.isArray(list)) for (const l of list) if (l && typeof l === 'object') out.push(l);
  return out;
}

/** The facts of an animation, or a LottieError when it is not one or is past the ceilings. */
export function inspectLottie(json: Json): LottieFacts {
  if (!json || typeof json !== 'object' || !Array.isArray(json.layers)) throw new LottieError('Not a Lottie animation (no layers)');
  const { w, h, fr, ip, op } = json;
  if (![w, h, fr, ip, op].every(finite)) throw new LottieError('Not a Lottie animation (missing size or timing)');
  if (w <= 0 || h <= 0 || w > LIMITS.side || h > LIMITS.side) throw new LottieError(`The canvas must be 1 to ${LIMITS.side} px`);
  if (fr <= 0 || fr > 240) throw new LottieError('The frame rate looks wrong');
  if (op <= ip) throw new LottieError('The animation has no length');
  const frames = Math.round(op - ip);
  if (frames > LIMITS.frames) throw new LottieError('Too many frames');
  const layers = allLayers(json).length;
  if (layers > LIMITS.layers) throw new LottieError('Too many layers');
  return { width: w, height: h, fps: fr, inPoint: ip, outPoint: op, frames, durationMs: Math.round((frames * 1000) / fr), layers };
}

/**
 * A copy that is safe to hand to a player: expressions removed, and any picture that isn't embedded in the file dropped
 * (an animation must never make the app fetch an address someone chose).
 */
export function sanitizeLottie(json: Json): Json {
  const copy = JSON.parse(JSON.stringify(json)) as Json;
  const stack: Json[] = [copy];
  while (stack.length) {
    const v = stack.pop();
    if (!v || typeof v !== 'object') continue;
    if (!Array.isArray(v) && typeof v.x === 'string' && 'k' in v) delete v.x;
    for (const k of Object.keys(v)) stack.push(v[k]);
  }
  if (Array.isArray(copy.assets)) {
    for (const asset of copy.assets) {
      if (asset && typeof asset === 'object' && typeof asset.p === 'string' && !asset.p.startsWith('data:image/')) {
        asset.p = '';
        asset.u = '';
      }
    }
  }
  return copy;
}
