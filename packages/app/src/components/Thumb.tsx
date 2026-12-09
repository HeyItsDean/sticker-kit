import { useEffect, useState } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { useObjectUrl, useSeen } from '../hooks';

/** A sticker's small picture, loaded when it comes near the screen. */
export function Thumb({ lib, sticker, className }: { lib: Library; sticker: Sticker; className?: string }) {
  const [element, setElement] = useState<HTMLSpanElement | null>(null);
  const seen = useSeen(element);
  const [found, setFound] = useState<{ bytes: Uint8Array; thumb: boolean }>();

  useEffect(() => {
    if (!seen) return;
    let live = true;
    void (async () => {
      const thumb = await lib.thumb(sticker.hash);
      const bytes = thumb ?? (await lib.file(sticker.id))?.bytes;
      if (live && bytes) setFound({ bytes, thumb: thumb !== null });
    })();
    return () => {
      live = false;
    };
  }, [lib, sticker.id, sticker.hash, seen]);

  const url = useObjectUrl(found?.bytes, found?.thumb ? 'image/webp' : sticker.mime);
  return (
    <span ref={setElement} className={className ?? 'thumb'}>
      {url && <img src={url} alt="" draggable={false} />}
    </span>
  );
}
