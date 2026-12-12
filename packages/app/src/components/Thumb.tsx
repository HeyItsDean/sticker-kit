import { useEffect, useState } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { useNear, useObjectUrl } from '../hooks';
import { restingPicture, type Resting } from '../thumbCache';

/** A sticker's small picture, loaded when it comes near the screen. */
export function Thumb({ lib, sticker, className, style }: { lib: Library; sticker: Sticker; className?: string; style?: React.CSSProperties }) {
  const [element, setElement] = useState<HTMLSpanElement | null>(null);
  const near = useNear(element, 500);
  const [found, setFound] = useState<Resting>();

  useEffect(() => {
    if (!near) {
      setFound(undefined);
      return;
    }
    let live = true;
    void restingPicture(lib, sticker).then((picture) => live && picture && setFound(picture));
    return () => {
      live = false;
    };
  }, [lib, sticker.id, sticker.hash, near]);

  const url = useObjectUrl(found?.bytes, found?.mime ?? 'image/webp');
  return (
    <span ref={setElement} className={className ?? 'thumb'} style={style}>
      {url && <img src={url} alt={sticker.alt || sticker.name} decoding="async" draggable={false} />}
    </span>
  );
}
