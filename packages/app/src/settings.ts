// Choices kept on this device that several parts of the app need to hear about at once: motion and photo details.
import { useCallback, useSyncExternalStore } from 'react';
import { embedMeta, inspectMedia, stripMetadata, type Described } from '@stickerkit/core';
import { PREVIEW_MODES, type PreviewMode } from './collectionPreview';
import { DEFAULT_SHARE, readShareChoice, type ShareChoice } from './shareTargets';

const MOTION = 'sticker-kit.motion';
const EMBED = 'sticker-kit.embed-tags';
const SVG_SIZE = 'sticker-kit.svg-size';
const PREVIEW = 'sticker-kit.collection-preview';
const SHARE = 'sticker-kit.share-targets';
const PACKS = 'sticker-kit.pack-opening';
const PACK_SOUND = 'sticker-kit.pack-sound';
const AUTOTAG_NEW = 'sticker-kit.autotag-new';
const AUTOTAG_OFFER = 'sticker-kit.autotag-offer';

export type Motion = 'system' | 'reduce';
export type Toggle = 'on' | 'off';
/** Whether the tags, description and creator the person typed are written into files they share. Off unless chosen. */
export type Embed = 'off' | 'on';
/** The longest side, in pixels, that an imported SVG is drawn at. Stored as text. */
export type SvgSizeChoice = '512' | '1024' | '2048';

const listeners = new Set<() => void>();
const memory = new Map<string, string>();

function read<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  let saved: string | null | undefined = memory.get(key);
  if (saved === undefined) {
    try {
      saved = localStorage.getItem(key);
    } catch {
      saved = null;
    }
  }
  return allowed.includes(saved as T) ? (saved as T) : fallback;
}

// Read once and kept: every sticker tile asks on every render, and the storage is slow to ask a thousand times.
let motion: Motion = 'system';
let embed: Embed = 'off';
let svgSize: SvgSizeChoice = '1024';
let preview: PreviewMode = '2x2';
// Not kept: the scattered look is dealt afresh each time the app opens, and again whenever Shuffle is pressed.
let shuffle = String(Math.floor(Math.random() * 1_000_000_000));
let share: ShareChoice = DEFAULT_SHARE;
let packs: Toggle = 'on';
let packSound: Toggle = 'off';
let autoTagNew: Toggle = 'on';
let autoTagOffer: 'new' | 'seen' = 'new';
const refresh = () => {
  motion = read(MOTION, 'system', ['system', 'reduce']);
  embed = read(EMBED, 'off', ['off', 'on']);
  svgSize = read(SVG_SIZE, '1024', ['512', '1024', '2048']);
  preview = read(PREVIEW, '2x2', PREVIEW_MODES);
  packs = read(PACKS, 'on', ['on', 'off']);
  packSound = read(PACK_SOUND, 'off', ['on', 'off']);
  autoTagNew = read(AUTOTAG_NEW, 'on', ['on', 'off']);
  autoTagOffer = read(AUTOTAG_OFFER, 'new', ['new', 'seen']);
  try {
    share = readShareChoice(JSON.parse(memory.get(SHARE) ?? localStorage.getItem(SHARE) ?? 'null'));
  } catch {
    share = readShareChoice(null);
  }
  listeners.forEach((l) => l());
};
if (typeof window !== 'undefined') {
  refresh();
  window.addEventListener('storage', refresh);
}

function write(key: string, value: string) {
  memory.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not kept after the app closes; the choice still holds until then.
  }
  refresh();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const getMotion = (): Motion => motion;
export const getPackOpening = (): Toggle => packs;
export const getPackSound = (): Toggle => packSound;
export const getEmbed = (): Embed => embed;
export const getAutoTagNew = (): Toggle => autoTagNew;

/** Whether new stickers are tagged as they are added (only does anything once Smart tags is downloaded). */
export function useAutoTagNew(): readonly [Toggle, (next: Toggle) => void] {
  const value = useSyncExternalStore(subscribe, getAutoTagNew, () => 'on' as Toggle);
  return [value, useCallback((next: Toggle) => write(AUTOTAG_NEW, next), [])] as const;
}

/** Whether the one-time offer to download Smart tags has been answered. */
export function useAutoTagOffer(): readonly ['new' | 'seen', () => void] {
  const value = useSyncExternalStore(subscribe, () => autoTagOffer, () => 'seen' as const);
  return [value, useCallback(() => write(AUTOTAG_OFFER, 'seen'), [])] as const;
}
export const getSvgSize = (): number => Number(svgSize);

export function useSvgSizeSetting(): readonly [SvgSizeChoice, (next: SvgSizeChoice) => void] {
  const value = useSyncExternalStore(subscribe, () => svgSize, () => '1024' as SvgSizeChoice);
  return [value, useCallback((next: SvgSizeChoice) => write(SVG_SIZE, next), [])] as const;
}

/** How collection folders show their stickers, and a number that changes when the person shuffles the scattered look. */
export function usePreviewSetting(): readonly [PreviewMode, (next: PreviewMode) => void] {
  const value = useSyncExternalStore(subscribe, () => preview, () => '2x2' as PreviewMode);
  return [value, useCallback((next: PreviewMode) => write(PREVIEW, next), [])] as const;
}

export function useShuffle(): readonly [string, () => void] {
  const value = useSyncExternalStore(subscribe, () => shuffle, () => shuffle);
  return [
    value,
    useCallback(() => {
      shuffle = String((Number(shuffle) + 1) % 1_000_000_000);
      listeners.forEach((l) => l());
    }, []),
  ] as const;
}

/** Whether received stickers arrive as a pack to open, and whether opening it makes sound (off unless chosen). */
export function usePackSettings(): readonly [Toggle, (next: Toggle) => void, Toggle, (next: Toggle) => void] {
  const opening = useSyncExternalStore(subscribe, getPackOpening, () => 'on' as Toggle);
  const sound = useSyncExternalStore(subscribe, getPackSound, () => 'off' as Toggle);
  return [opening, useCallback((next: Toggle) => write(PACKS, next), []), sound, useCallback((next: Toggle) => write(PACK_SOUND, next), [])] as const;
}

/** Which platform buttons the sticker details show, and in what order. */
export function useShareSetting(): readonly [ShareChoice, (next: ShareChoice) => void] {
  const value = useSyncExternalStore(subscribe, () => share, () => DEFAULT_SHARE);
  return [value, useCallback((next: ShareChoice) => write(SHARE, JSON.stringify(next)), [])] as const;
}

export function useMotionSetting(): readonly [Motion, (next: Motion) => void] {
  const value = useSyncExternalStore(subscribe, getMotion, () => 'system' as Motion);
  return [value, useCallback((next: Motion) => write(MOTION, next), [])] as const;
}

export function useEmbedSetting(): readonly [Embed, (next: Embed) => void] {
  const value = useSyncExternalStore(subscribe, getEmbed, () => 'off' as Embed);
  return [value, useCallback((next: Embed) => write(EMBED, next), [])] as const;
}

// One watcher of the device's own setting, shared by every tile.
const deviceQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const deviceCalm = () => deviceQuery?.matches ?? false;
const watchDevice = (listener: () => void) => {
  deviceQuery?.addEventListener('change', listener);
  return () => deviceQuery?.removeEventListener('change', listener);
};

/** True when the person (or their device) asks for less motion. */
export function useReducedMotion(): boolean {
  const [setting] = useMotionSetting();
  const device = useSyncExternalStore(watchDevice, deviceCalm, () => false);
  return setting === 'reduce' || device;
}

/**
 * A sticker's bytes as they leave the app. Private details (camera, location, time, software, text, thumbnails) are ALWAYS
 * taken out; there is no setting to keep them. When the person has chosen to, the description they wrote for this sticker
 * is then written in (nothing else). See docs/PRIVACY.md.
 */
export function outgoing(bytes: Uint8Array, described?: Described): Uint8Array {
  const info = inspectMedia(bytes);
  if (!info) return bytes;
  const clean = stripMetadata(bytes, info);
  return described && embed === 'on' ? embedMeta(clean, info, described) : clean;
}
