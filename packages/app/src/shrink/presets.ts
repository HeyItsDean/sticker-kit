// What "small enough" means. A target is a file size plus, where a platform insists on it, a picture size and format.
// Limits are the platforms' published ones where there is one (checked Dec 2026); the rest are common rules of thumb.

export type StillFormat = 'webp' | 'png' | 'jpeg';

export interface Target {
  /** Largest file, in bytes. */
  maxBytes: number;
  /** Longest side in pixels. null keeps the picture's own size unless it has to shrink to fit. */
  maxSide: number | null;
  /** Puts the picture in the middle of a transparent square of exactly `maxSide`. */
  square: boolean;
  /** Formats a still picture may become. */
  formats: StillFormat[];
}

export interface Preset {
  id: string;
  label: string;
  /** One short line under the chips. */
  note: string;
  /** Larger limit for moving pictures, where the platform has a separate one. */
  movingBytes?: number;
  /** The format a moving picture has to be for this platform. Left out, it stays as it is. */
  movingFormat?: 'gif' | 'webp' | 'apng';
  target: Target;
}

const KB = 1024;
const MB = 1024 * KB;
const ANY: StillFormat[] = ['webp', 'png', 'jpeg'];

export const PRESETS: Preset[] = [
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    note: '512 × 512 WebP, up to 100 KB still or 500 KB moving.',
    movingBytes: 500 * KB,
    movingFormat: 'webp',
    target: { maxBytes: 100 * KB, maxSide: 512, square: true, formats: ['webp'] },
  },
  {
    id: 'telegram',
    label: 'Telegram',
    note: '512 px on the long side, WebP or PNG. Telegram sets no file limit; 512 KB keeps it quick.',
    target: { maxBytes: 512 * KB, maxSide: 512, square: false, formats: ['webp', 'png'] },
  },
  {
    id: 'discord-sticker',
    label: 'Discord sticker',
    note: '320 × 320, up to 512 KB. Moving ones are APNG.',
    movingFormat: 'apng',
    target: { maxBytes: 512 * KB, maxSide: 320, square: true, formats: ['png', 'webp'] },
  },
  {
    id: 'discord-emoji',
    label: 'Discord emoji',
    note: 'Up to 256 KB. Discord shows it at 128 px. Moving ones stay GIF.',
    movingFormat: 'gif',
    target: { maxBytes: 256 * KB, maxSide: 128, square: false, formats: ANY },
  },
  {
    id: 'slack',
    label: 'Slack emoji',
    note: 'Up to 128 KB, 128 × 128. Moving ones stay GIF.',
    movingFormat: 'gif',
    target: { maxBytes: 128 * KB, maxSide: 128, square: true, formats: ['png', 'jpeg', 'webp'] },
  },
  {
    id: 'signal',
    label: 'Signal',
    note: '512 × 512, up to 300 KB. Moving ones are APNG, 3 seconds at most.',
    movingFormat: 'apng',
    target: { maxBytes: 300 * KB, maxSide: 512, square: true, formats: ['png', 'webp'] },
  },
  {
    id: 'imessage',
    label: 'iMessage',
    note: 'Under 500 KB for the whole file, moving ones included.',
    target: { maxBytes: 500 * KB, maxSide: null, square: false, formats: ['png', 'jpeg'] },
  },
  {
    id: 'telegram-emoji',
    label: 'Telegram emoji',
    note: 'Exactly 100 × 100, PNG or WebP. No file limit is published; 128 KB keeps it quick.',
    target: { maxBytes: 128 * KB, maxSide: 100, square: true, formats: ['webp', 'png'] },
  },
  {
    id: 'whatsapp-tray',
    label: 'WhatsApp tray icon',
    note: '96 × 96, up to 50 KB, still.',
    target: { maxBytes: 50 * KB, maxSide: 96, square: true, formats: ['webp', 'png'] },
  },
  { id: '100k', label: '100 KB', note: 'Tiny. Fine for chat.', target: { maxBytes: 100 * KB, maxSide: null, square: false, formats: ANY } },
  { id: '250k', label: '250 KB', note: 'Small.', target: { maxBytes: 250 * KB, maxSide: null, square: false, formats: ANY } },
  { id: '500k', label: '500 KB', note: 'Medium.', target: { maxBytes: 500 * KB, maxSide: null, square: false, formats: ANY } },
  { id: '1m', label: '1 MB', note: 'Large.', target: { maxBytes: MB, maxSide: null, square: false, formats: ANY } },
];

export const CUSTOM_ID = 'custom';

/** The target for one picture: a moving one may get the preset's larger limit. */
export const targetFor = (target: Target, movingBytes: number | undefined, animated: boolean): Target =>
  animated && movingBytes ? { ...target, maxBytes: movingBytes } : target;

export const sizeLabel = (bytes: number): string =>
  bytes < 1000 * KB ? `${Math.max(1, Math.round(bytes / KB))} KB` : `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} MB`;
