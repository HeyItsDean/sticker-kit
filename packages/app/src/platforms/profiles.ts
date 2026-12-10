// The one place that says what each platform wants from a sticker. Everything else (Make smaller, Export for…, the
// checker, the guide) reads this. The data is in profiles.json so it can be versioned and updated without touching code.

import data from './profiles.json';

export type FileFormat = 'png' | 'apng' | 'webp' | 'gif' | 'jpeg' | 'webm' | 'tgs';

export type SizeRule =
  /** Exactly N × N. More than one size means any of them, biggest preferred. */
  | { kind: 'exact'; sizes: number[] }
  /** Inside a box, same shape as the picture. `pad` puts it on a transparent square. `wantsFull`: the platform wants one side to reach the box. */
  | { kind: 'fit'; width: number; height: number; pad?: boolean; wantsFull?: boolean }
  /** Any size. */
  | { kind: 'any' };

export interface Spec {
  /** Formats the platform takes, the one to convert to first. */
  formats: FileFormat[];
  /** True: a picture already in one of these formats stays as it is (generic size budgets). */
  keep?: boolean;
  size: SizeRule;
  maxBytes: number;
  maxDurationMs?: number;
  /** Longer than this still works but is not what the platform recommends. */
  recDurationMs?: number;
  maxFps?: number;
  recFps?: number;
  minFrames?: number;
  maxFrames?: number;
  /** Shortest time a frame may last. */
  minFrameMs?: number;
  /** The loop the platform wants: forever, or a number of plays between min and max (`use` is what is written). */
  loop?: 'forever';
  plays?: { min: number; max: number; use: number };
  alpha: 'recommended' | 'optional';
  audio?: false;
  /** False when Sticker Kit can't make this yet. */
  supported?: boolean;
  unsupportedReason?: string;
}

export interface Source {
  label: string;
  url: string;
}

/** How a platform groups stickers into packs. Only platforms with a pack format have one. */
export interface PackRule {
  /** Fewest and most stickers in one pack. Bigger sets are split. */
  min?: number;
  max: number;
  /** True: still and moving stickers can't share a pack. */
  splitMoving?: boolean;
  emoji: 'required' | 'recommended';
  /** Most emoji on one sticker. */
  emojiMax: number;
  /** The pack's small icon. */
  tray?: { size: number; maxBytes: number };
  /** A cover picture is wanted. */
  cover?: boolean;
}

export interface Platform {
  id: string;
  label: string;
  group: 'chat' | 'social' | 'budget';
  /** One short line under the chips. */
  note: string;
  sources?: Source[];
  /** False keeps it out of the lists. */
  listed?: boolean;
  pack?: PackRule;
  static: Spec | null;
  animated: Spec | null;
}

export interface Profiles {
  schema: number;
  version: string;
  verified: string;
  notes: string;
  platforms: Platform[];
}

const KNOWN: FileFormat[] = ['png', 'apng', 'webp', 'gif', 'jpeg', 'webm', 'tgs'];

/** Reads a profile file and throws a plain message for the first thing wrong with it, so a bad update is caught by tests. */
export function parseProfiles(raw: unknown): Profiles {
  const fail = (message: string): never => {
    throw new Error(`Platform profiles: ${message}`);
  };
  const file = raw as Profiles;
  if (!file || file.schema !== 1 || !Array.isArray(file.platforms)) return fail('unknown file layout');
  if (!/^\d+\.\d+\.\d+$/.test(file.version)) fail('version must look like 1.0.0');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(file.verified)) fail('verified must be a date');
  const ids = new Set<string>();
  for (const p of file.platforms) {
    if (!p.id || ids.has(p.id)) fail(`duplicate or missing id ${p.id}`);
    ids.add(p.id);
    if (!p.label || !p.note) fail(`${p.id} needs a label and a note`);
    if (!p.static && !p.animated) fail(`${p.id} has nothing to export`);
    if (p.pack && !(p.pack.max > 0 && (p.pack.min ?? 1) <= p.pack.max && p.pack.emojiMax > 0)) fail(`${p.id} has bad pack limits`);
    for (const spec of [p.static, p.animated]) {
      if (!spec) continue;
      if (!spec.formats.length || !spec.formats.every((f) => KNOWN.includes(f))) fail(`${p.id} has a bad format list`);
      if (!(spec.maxBytes > 0)) fail(`${p.id} needs a size limit`);
      if (spec.size.kind === 'exact' && !spec.size.sizes.length) fail(`${p.id} needs a size`);
    }
  }
  return file;
}

export const PROFILES: Profiles = parseProfiles(data);
export const PLATFORMS: Platform[] = PROFILES.platforms;
/** The ones shown in lists (people choose from these). */
export const LISTED: Platform[] = PLATFORMS.filter((p) => p.listed !== false);
/** The platforms (not generic size budgets) an export can go to. */
export const EXPORTABLE: Platform[] = LISTED.filter((p) => p.group !== 'budget');

export const platformById = (id: string): Platform | undefined => PLATFORMS.find((p) => p.id === id);

/** The rules that apply to a picture, or null when the platform has none for that kind. */
export const specFor = (platform: Platform, animated: boolean): Spec | null => (animated ? platform.animated : platform.static);

export const isSupported = (spec: Spec): boolean => spec.supported !== false;

/** Writes a byte limit the way the platforms do: whole thousands of bytes as KB, a million as MB. */
export function limitLabel(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes >= 1_000_000 && bytes % 1_000_000 === 0) return `${bytes / 1_000_000} MB`;
  if (bytes >= 1_000_000) return `${Math.round(bytes / 100_000) / 10} MB`;
  return `${Math.round(bytes / 1000)} KB`;
}

export function sizeText(size: SizeRule): string {
  if (size.kind === 'any') return 'Any size';
  if (size.kind === 'exact') return size.sizes.length === 1 ? `${size.sizes[0]} × ${size.sizes[0]}` : `${[...size.sizes].sort((a, b) => a - b).join(', ')} square`;
  return `Up to ${size.width} × ${size.height}${size.pad ? ', square' : ''}`;
}

const FORMAT_NAME: Record<FileFormat, string> = { png: 'PNG', apng: 'APNG', webp: 'WebP', gif: 'GIF', jpeg: 'JPEG', webm: 'WebM', tgs: 'TGS' };
export const formatName = (f: FileFormat): string => FORMAT_NAME[f];

/** The facts a person can read about one kind of sticker on a platform, in a short list. */
export function describeSpec(spec: Spec): string[] {
  const lines = [`${spec.formats.map(formatName).join(' or ')}, ${sizeText(spec.size)}`, `Up to ${limitLabel(spec.maxBytes)}`];
  if (spec.maxDurationMs) lines.push(`Up to ${spec.maxDurationMs / 1000} s`);
  else if (spec.recDurationMs) lines.push(`Best at ${spec.recDurationMs / 1000} s or less`);
  if (spec.maxFps) lines.push(`Up to ${spec.maxFps} frames a second`);
  if (spec.minFrames || spec.maxFrames) lines.push(`${spec.minFrames ?? 1} to ${spec.maxFrames ?? 'any number of'} frames`);
  if (spec.plays) lines.push(`Plays ${spec.plays.min} to ${spec.plays.max} times`);
  if (spec.loop === 'forever') lines.push('Loops forever');
  return lines;
}
