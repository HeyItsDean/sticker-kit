// The choices a person has for how a picture is stored. Everything is plain data, so it is saved with the edit,
// checked when read back, and sent to the worker as it is.

import type { Dither } from './palette';

export type OutFormat = 'keep' | 'gif' | 'webp' | 'apng';
export type StillOutFormat = 'keep' | 'webp' | 'png' | 'jpeg';

export interface Output {
  format: OutFormat;
  /** WebP and APNG: keep every colour exactly. */
  lossless: boolean;
  /** WebP: 1 to 100. */
  quality: number;
  /** Lossless WebP only: 100 keeps every pixel, lower lets tiny changes through for a smaller file (cwebp -near_lossless). */
  nearLossless: number;
  /** GIF and palette APNG: 8 to 256. */
  colors: number;
  dither: Dither;
  /** GIF and palette APNG: pixels less opaque than this (1 to 255) become see-through. */
  alphaCutoff: number;
  /** Colour wobble from frame to frame that is ignored, 0 to 12. */
  smoothing: number;
  /** Most frames a second, or null for as many as there are. */
  fps: number | null;
  /** Keeps one frame in this many. */
  every: number;
  /** Auto-search: the largest file wanted, in bytes. */
  targetBytes: number | null;
}

export const NEUTRAL_OUTPUT: Output = { format: 'keep', lossless: false, quality: 80, nearLossless: 100, colors: 256, dither: 'none', alphaCutoff: 128, smoothing: 0, fps: null, every: 1, targetBytes: null };

export interface OutputPreset {
  id: 'original' | 'balanced' | 'small' | 'tiny';
  label: string;
  note: string;
  set: Partial<Output>;
}

/** Starting points. A person can change any single setting after picking one. */
export const OUTPUT_PRESETS: OutputPreset[] = [
  { id: 'original', label: 'Original', note: 'No extra squeezing.', set: { lossless: false, nearLossless: 100, quality: 80, colors: 256, dither: 'none', smoothing: 0, fps: null, every: 1 } },
  { id: 'balanced', label: 'Balanced', note: 'Looks the same on a phone, much smaller.', set: { lossless: false, nearLossless: 100, quality: 75, colors: 192, dither: 'diffuse', smoothing: 3, fps: 24, every: 1 } },
  { id: 'small', label: 'Small', note: 'Fine for chat. Slightly softer.', set: { lossless: false, nearLossless: 100, quality: 60, colors: 96, dither: 'ordered', smoothing: 5, fps: 15, every: 1 } },
  { id: 'tiny', label: 'Tiny', note: 'Smallest. You will see the difference.', set: { lossless: false, nearLossless: 100, quality: 40, colors: 48, dither: 'ordered', smoothing: 8, fps: 10, every: 1 } },
];

export const COLOR_STEPS = [16, 32, 64, 128, 256] as const;
export const FPS_STEPS: (number | null)[] = [null, 30, 24, 15, 12, 10, 8];
export const DITHERS: { id: Dither; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'ordered', label: 'Light' },
  { id: 'diffuse', label: 'Full' },
];
export const FORMATS: { id: OutFormat; label: string; note: string }[] = [
  { id: 'keep', label: 'Same', note: 'Stays as it is.' },
  { id: 'webp', label: 'WebP', note: 'Smallest, full colour and soft edges. Works in WhatsApp, Telegram, Discord and browsers.' },
  { id: 'gif', label: 'GIF', note: 'Works everywhere, but 256 colours and bigger files.' },
  { id: 'apng', label: 'APNG', note: 'Full colour and soft edges. Used by Discord stickers and Signal.' },
];

const num = (v: unknown, fallback: number, low: number, high: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : fallback);

/** Output choices read back from storage. */
export function normaliseOutput(raw: unknown): Output {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = NEUTRAL_OUTPUT;
  return {
    format: FORMATS.some((f) => f.id === s.format) ? (s.format as OutFormat) : d.format,
    lossless: s.lossless === true,
    quality: Math.round(num(s.quality, d.quality, 1, 100)),
    nearLossless: Math.round(num(s.nearLossless, 100, 0, 100)),
    colors: Math.round(num(s.colors, d.colors, 8, 256)),
    dither: DITHERS.some((x) => x.id === s.dither) ? (s.dither as Dither) : d.dither,
    alphaCutoff: Math.round(num(s.alphaCutoff, 128, 1, 255)),
    smoothing: Math.round(num(s.smoothing, 0, 0, 12)),
    fps: typeof s.fps === 'number' && s.fps >= 1 && s.fps <= 60 ? Math.round(s.fps) : null,
    every: Math.round(num(s.every, 1, 1, 6)),
    targetBytes: typeof s.targetBytes === 'number' && s.targetBytes >= 1024 ? Math.round(s.targetBytes) : null,
  };
}

/** True when these choices leave a picture exactly as the edit made it. */
export const isPlainOutput = (o: Output): boolean => JSON.stringify(o) === JSON.stringify(NEUTRAL_OUTPUT);

export const presetOf = (o: Output): OutputPreset['id'] | 'custom' =>
  OUTPUT_PRESETS.find((p) => JSON.stringify({ ...o, format: 'keep', targetBytes: null }) === JSON.stringify({ ...NEUTRAL_OUTPUT, ...p.set }))?.id ?? 'custom';
