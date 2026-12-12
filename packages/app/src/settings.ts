// Choices kept on this device that several parts of the app need to hear about at once: motion and photo details.
import { useCallback, useSyncExternalStore } from 'react';
import { inspectMedia, stripMetadata } from '@stickerkit/core';
import { PREVIEW_MODES, type PreviewMode } from './collectionPreview';
import { DEFAULT_SHARE, readShareChoice, type ShareChoice } from './shareTargets';

const MOTION = 'sticker-kit.motion';
const DETAILS = 'sticker-kit.photo-details';
const SVG_SIZE = 'sticker-kit.svg-size';
const PREVIEW = 'sticker-kit.collection-preview';
const SHUFFLE = 'sticker-kit.collection-shuffle';
const SHARE = 'sticker-kit.share-targets';

export type Motion = 'system' | 'reduce';
export type Details = 'remove' | 'keep';
/** The longest side, in pixels, that an imported SVG is drawn at. Stored as text. */
export type SvgSizeChoice = '512' | '1024' | '2048';

const listeners = new Set<() => void>();
const memory = new Map<string, string>();

function readText(key: string): string {
  const kept = memory.get(key);
  if (kept !== undefined) return kept;
  try {
    return localStorage.getItem(key) ?? '0';
  } catch {
    return '0';
  }
}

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
let details: Details = 'remove';
let svgSize: SvgSizeChoice = '1024';
let preview: PreviewMode = '2x2';
let shuffle = '0';
let share: ShareChoice = DEFAULT_SHARE;
const refresh = () => {
  motion = read(MOTION, 'system', ['system', 'reduce']);
  details = read(DETAILS, 'remove', ['remove', 'keep']);
  svgSize = read(SVG_SIZE, '1024', ['512', '1024', '2048']);
  preview = read(PREVIEW, '2x2', PREVIEW_MODES);
  const saved = readText(SHUFFLE);
  shuffle = /^\d{1,9}$/.test(saved) ? saved : '0';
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
export const getDetails = (): Details => details;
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
  const value = useSyncExternalStore(subscribe, () => shuffle, () => '0');
  return [value, useCallback(() => write(SHUFFLE, String((Number(shuffle) + 1) % 1_000_000_000)), [])] as const;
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

export function useDetailsSetting(): readonly [Details, (next: Details) => void] {
  const value = useSyncExternalStore(subscribe, getDetails, () => 'remove' as Details);
  return [value, useCallback((next: Details) => write(DETAILS, next), [])] as const;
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

/** A sticker's bytes as they leave the app: private details taken out, unless the person chose to keep them. */
export function outgoing(bytes: Uint8Array): Uint8Array {
  if (getDetails() === 'keep') return bytes;
  const info = inspectMedia(bytes);
  return info ? stripMetadata(bytes, info) : bytes;
}
