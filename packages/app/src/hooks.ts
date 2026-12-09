import { useCallback, useEffect, useRef, useState } from 'react';
import type { Mime } from '@stickerkit/core';
import { toBlob } from './platform';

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
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return latest.current();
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
