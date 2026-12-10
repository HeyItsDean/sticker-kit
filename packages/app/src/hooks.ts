import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Mime } from '@stickerkit/core';
import { toBlob } from './platform';
import { getMotion } from './settings';

/** A URL for bytes held in memory, released when they change or go away. */
export function useObjectUrl(bytes: Uint8Array | null | undefined, mime: Mime | 'image/webp'): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!bytes) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(toBlob(bytes, mime));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [bytes, mime]);
  return url;
}

/** True once the element has come close to the screen. */
export function useSeen(element: Element | null): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!element || seen) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setSeen(true),
      { rootMargin: '300px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, seen]);
  return seen;
}

const LEAVE_MS = 180;

/**
 * Lets something play its exit before it goes. Returns whether it is leaving, and a function to start leaving;
 * `done` runs once the exit has finished. People who ask for less motion get no wait.
 */
export function useLeave(done: () => void, ms = LEAVE_MS): readonly [boolean, () => void] {
  const [leaving, setLeaving] = useState(false);
  const latest = useRef(done);
  latest.current = done;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const start = useCallback(() => {
    if (timer.current) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || getMotion() === 'reduce') return latest.current();
    setLeaving(true);
    timer.current = setTimeout(() => latest.current(), ms);
  }, [ms]);
  return [leaving, start] as const;
}

/** A choice that is kept between visits. Anything not in `allowed` falls back to `fallback`. */
export function usePersistent<T extends string>(key: string, fallback: T, allowed: readonly T[]): readonly [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      return allowed.includes(saved as T) ? (saved as T) : fallback;
    } catch {
      return fallback;
    }
  });
  const set = useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        // Not kept this time. The choice still applies until the app closes.
      }
    },
    [key],
  );
  return [value, set] as const;
}

// One watcher per distance, however many tiles ask: a thousand separate watchers made a big library slow to build.
const watchers_ = new Map<number, { observer: IntersectionObserver; callbacks: Map<Element, (near: boolean) => void> }>();

function watch(element: Element, margin: number, callback: (near: boolean) => void): () => void {
  let shared = watchers_.get(margin);
  if (!shared) {
    const callbacks = new Map<Element, (near: boolean) => void>();
    const observer = new IntersectionObserver(
      (entries) => {
        // Only the latest word on each element matters.
        const latest = new Map<Element, boolean>();
        for (const entry of entries) latest.set(entry.target, entry.isIntersecting);
        latest.forEach((near, target) => callbacks.get(target)?.(near));
      },
      { rootMargin: `${margin}px` },
    );
    shared = { observer, callbacks };
    watchers_.set(margin, shared);
  }
  shared.callbacks.set(element, callback);
  shared.observer.observe(element);
  return () => {
    shared.callbacks.delete(element);
    shared.observer.unobserve(element);
  };
}

/** True while the element is within `margin` pixels of the screen, and false again once it has scrolled well away. */
export function useNear(element: Element | null, margin: number): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!element) return;
    return watch(element, margin, setNear);
  }, [element, margin]);
  return near;
}

const visibleNow = () => document.visibilityState !== 'hidden';
const watchVisible = (listener: () => void) => {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
};

/** False while the tab or app is hidden or in the background. */
export function usePageVisible(): boolean {
  return useSyncExternalStore(watchVisible, visibleNow, () => true);
}

// Only a few moving pictures play at once, however many are on screen, so a big library stays smooth.
export const MAX_PLAYING = 8;
const granted = new Set<symbol>();
const queue: symbol[] = [];
const watchers = new Set<() => void>();
const spread = () => watchers.forEach((w) => w());

function claim(id: symbol) {
  if (granted.has(id) || queue.includes(id)) return;
  if (granted.size < MAX_PLAYING) granted.add(id);
  else queue.push(id);
  spread();
}

function release(id: symbol) {
  const was = granted.delete(id);
  const at = queue.indexOf(id);
  if (at >= 0) queue.splice(at, 1);
  while (granted.size < MAX_PLAYING && queue.length) granted.add(queue.shift()!);
  if (was || at >= 0) spread();
}

/** Asks for one of the playing places while `wanted`. Returns whether it has one. */
export function usePlaySlot(wanted: boolean): boolean {
  const id = useRef<symbol>(undefined);
  id.current ??= Symbol('play');
  const mine = id.current;
  useEffect(() => {
    if (wanted) claim(mine);
    else release(mine);
    return () => release(mine);
  }, [wanted, mine]);
  return useSyncExternalStore(
    (listener) => {
      watchers.add(listener);
      return () => void watchers.delete(listener);
    },
    () => granted.has(mine),
    () => false,
  );
}
