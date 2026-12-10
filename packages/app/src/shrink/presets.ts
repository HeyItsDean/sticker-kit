// What "small enough" means. A target is a file size plus, where a platform insists on it, a picture size and format.
// Nothing is written down here: every number comes from the platform profiles (../platforms/profiles.json), so Make
// smaller, Export for… and the checker always agree.

import { LISTED, specFor, type FileFormat, type Platform, type Spec } from '../platforms/profiles';

export type StillFormat = 'webp' | 'png' | 'jpeg';
export type MovingFormat = 'gif' | 'webp' | 'apng';

export interface Target {
  /** Largest file, in bytes. */
  maxBytes: number;
  /** Longest side in pixels. null keeps the picture's own size unless it has to shrink to fit. */
  maxSide: number | null;
  /** Puts the picture in the middle of a transparent square of exactly `maxSide`. */
  square: boolean;
  /** A smaller picture is made bigger to reach maxSide (the platform wants one side to be exactly that). */
  grow?: boolean;
  /** Formats a still picture may become. */
  formats: StillFormat[];
  /** The smallest longest side the picture may shrink to. Left out, it may shrink a long way; a platform that wants an exact size sets it. */
  floor?: number;
  /** Moving pictures: longest play time, in milliseconds. */
  maxDurationMs?: number;
  /** Moving pictures: most frames a second. */
  maxFps?: number;
  /** Moving pictures: most frames in all. */
  maxFrames?: number;
  /** Moving pictures: fewest frames the platform takes. */
  minFrames?: number;
  /** Moving pictures: how many times it must play. `use` is what is written; 0 is forever. */
  loop?: { use: number; min: number; max: number };
  /** Moving pictures become VP9 video (.webm) with see-through, as Telegram video stickers are. */
  webm?: boolean;
}

/** The rules for moving pictures, which can differ from the stills. */
export interface MovingRule {
  target: Target;
  /** Formats the platform takes, the one to convert to first. A picture already in one of them stays as it is. */
  formats: MovingFormat[];
}

export interface Preset {
  id: string;
  label: string;
  /** One short line under the chips. */
  note: string;
  /** For stills. */
  target: Target;
  /** For moving pictures, where the platform has its own rules. */
  moving?: MovingRule;
  platform: Platform;
}

const STILL: StillFormat[] = ['webp', 'png', 'jpeg'];
const stillFormats = (formats: FileFormat[]): StillFormat[] => {
  const found = STILL.filter((f) => formats.includes(f));
  return formats.includes('apng') && !found.includes('png') ? [...found, 'png'] : found;
};
const movingFormats = (formats: FileFormat[]): MovingFormat[] => (['gif', 'webp', 'apng'] as const).filter((f) => formats.includes(f));

function loopOf(spec: Spec): Target['loop'] {
  if (spec.loop === 'forever') return { use: 0, min: 0, max: 0 };
  return spec.plays ? { ...spec.plays } : undefined;
}

/** The limits a spec puts on the picture itself, apart from its size. Left out when there are none. */
function extras(spec: Spec): Partial<Target> {
  const out: Partial<Target> = {};
  if (spec.maxDurationMs) out.maxDurationMs = spec.maxDurationMs;
  if (spec.maxFps) out.maxFps = spec.maxFps;
  if (spec.maxFrames) out.maxFrames = spec.maxFrames;
  if (spec.minFrames) out.minFrames = spec.minFrames;
  const loop = loopOf(spec);
  if (loop) out.loop = loop;
  return out;
}

/**
 * A target that only needs the spec, for Make smaller, where the aim is a file size and the picture may end up a little
 * smaller than the platform's exact size if that is what it takes.
 */
export function presetTarget(spec: Spec): Target {
  const size = spec.size;
  const formats = stillFormats(spec.formats);
  const base = { maxBytes: spec.maxBytes, formats: formats.length ? formats : STILL, ...extras(spec) };
  if (size.kind === 'exact') return { ...base, maxSide: size.sizes[0], square: true };
  // A box that is not square is met by its short side, which always fits.
  if (size.kind === 'fit') return { ...base, maxSide: Math.min(size.width, size.height), square: !!size.pad };
  return { ...base, maxSide: null, square: false };
}

/**
 * Every way to size a picture of this shape for the spec, most preferred first. An exact size is held (the picture may
 * not shrink below it); a box takes the biggest picture of the same shape that fits inside it.
 */
export function exportTargets(spec: Spec, width: number, height: number): Target[] {
  const size = spec.size;
  const base = presetTarget(spec);
  if (size.kind === 'exact') return size.sizes.map((side) => ({ ...base, maxSide: side, square: true, floor: side }));
  if (size.kind === 'fit') {
    if (size.pad) return [{ ...base, maxSide: Math.min(size.width, size.height), square: true }];
    if (size.wantsFull) {
      const side = Math.max(size.width, size.height);
      return [{ ...base, maxSide: side, square: false, grow: true, floor: side }];
    }
    const longest = Math.max(width, height);
    const scale = Math.min(size.width / width, size.height / height, 1);
    return [{ ...base, maxSide: Math.max(1, Math.round(longest * scale)), square: false }];
  }
  return [base];
}

/** The rules for one picture: a moving one uses the platform's moving rules where it has some. */
/** The target for a moving picture that goes to a platform as video. Empty when the platform takes no video. */
export function videoTarget(spec: Spec, width: number, height: number): Target | null {
  if (!spec.formats.includes('webm')) return null;
  return { ...exportTargets({ ...spec, formats: ['webp'] }, width, height)[0], webm: true };
}

export const targetFor = (preset: Pick<Preset, 'target' | 'moving'>, animated: boolean): Target => (animated && preset.moving ? preset.moving.target : preset.target);

export function presetOf(platform: Platform): Preset {
  const still = specFor(platform, false);
  const moving = specFor(platform, true);
  const lead = still ?? moving!;
  const rule: MovingRule | undefined =
    moving && moving.supported !== false && movingFormats(moving.formats).length
      ? { target: presetTarget(moving), formats: movingFormats(moving.formats) }
      : undefined;
  return { id: platform.id, label: platform.label, note: platform.note, target: presetTarget(lead), moving: rule, platform };
}

export const PRESETS: Preset[] = LISTED.map(presetOf);

export const CUSTOM_ID = 'custom';

/** The format a moving picture becomes: its own, if the platform takes it, else the platform's first. */
export function movingFormatFor(rule: MovingRule, own: MovingFormat | null): MovingFormat {
  return own && rule.formats.includes(own) ? own : rule.formats[0];
}

const KB = 1024;
const MB = 1024 * KB;

export const sizeLabel = (bytes: number): string =>
  bytes < 1000 * KB ? `${Math.max(1, Math.round(bytes / KB))} KB` : `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
