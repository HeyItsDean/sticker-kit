import { useEffect, useState, type CSSProperties } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { useObjectUrl, useSeen } from '../hooks';
import { safeFileName } from '../platform';
import { Icon } from './Icon';

export const DRAG_TYPE = 'application/x-stickerkit';

interface Props {
  lib: Library;
  sticker: Sticker;
  selecting: boolean;
  selected: boolean;
  current: boolean;
  onPress(): void;
  onSend(): void;
  onNativeDrag?(): void;
  onDragged(): void;
  /** Position in the grid, which sets how late its entrance starts. */
  index?: number;
}

export function Tile({ lib, sticker, selecting, selected, current, onPress, onSend, onNativeDrag, onDragged, index = 0 }: Props) {
  const [element, setElement] = useState<HTMLButtonElement | null>(null);
  const seen = useSeen(element);
  const [rest, setRest] = useState<{ bytes: Uint8Array; thumb: boolean }>();
  const [original, setOriginal] = useState<Uint8Array>();
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!seen) return;
    let live = true;
    void (async () => {
      const thumb = await lib.thumb(sticker.hash);
      const bytes = thumb ?? (await lib.file(sticker.id))?.bytes;
      if (live && bytes) setRest({ bytes, thumb: thumb !== null });
    })();
    return () => {
      live = false;
    };
  }, [lib, sticker.id, sticker.hash, seen]);

  // The real file is only loaded once someone points at or focuses the sticker.
  useEffect(() => {
    if (!active || original) return;
    void lib.file(sticker.id).then((file) => file && setOriginal(file.bytes));
  }, [lib, sticker.id, active, original]);

  const restUrl = useObjectUrl(rest?.bytes, rest?.thumb ? 'image/webp' : sticker.mime);
  const originalUrl = useObjectUrl(active ? original : undefined, sticker.mime);

  return (
    <button
      ref={setElement}
      type="button"
      className="tile"
      style={{ '--i': Math.min(index, 14) } as CSSProperties}
      aria-label={sticker.name}
      aria-pressed={selecting ? selected : undefined}
      aria-current={current || undefined}
      title={sticker.name}
      onClick={onPress}
      onDoubleClick={() => !selecting && onSend()}
      onPointerEnter={(e) => e.pointerType !== 'touch' && setActive(true)}
      onPointerLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      draggable={!selecting}
      onDragStart={(event) => {
        if (onNativeDrag) {
          event.preventDefault();
          onNativeDrag();
          return;
        }
        event.dataTransfer.setData(DRAG_TYPE, sticker.id);
        if (originalUrl) {
          const name = safeFileName(sticker.name, sticker.ext);
          event.dataTransfer.setData('DownloadURL', `${sticker.mime}:${name}:${originalUrl}`);
        }
      }}
      onDragEnd={(event) => event.dataTransfer.dropEffect !== 'none' && onDragged()}
    >
      {(originalUrl ?? restUrl) && <img src={originalUrl ?? restUrl} alt="" draggable={false} />}
      {sticker.animated && <span className="badge">Moves</span>}
      {sticker.favorite && !selecting && (
        <span className="fav">
          <Icon name="heart" filled />
        </span>
      )}
      {selecting && <span className="tick">{selected && <Icon name="check" />}</span>}
    </button>
  );
}
