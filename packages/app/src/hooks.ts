import { useEffect, useState } from 'react';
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
