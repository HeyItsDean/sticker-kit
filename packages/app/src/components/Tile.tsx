import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboard, type PointerEvent as ReactPointer } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { useObjectUrl, useSeen } from '../hooks';
import { safeFileName } from '../platform';
import { Icon } from './Icon';

export const DRAG_TYPE = 'application/x-stickerkit';

/** How long a finger rests on a sticker before it counts as a long press. */
export const LONG_PRESS_MS = 450;
const MOVED = 10;

export type Layout = 'grid' | 'list';

/** What a tile needs to be put in order by dragging. Given only while a collection is being reordered. */
export interface Sortable {
  register(node: HTMLElement | null): void;
  onPointerDown(event: ReactPointer): void;
  onKeyDown(event: ReactKeyboard): void;
  dragging: boolean;
}

interface Props {
  lib: Library;
  sticker: Sticker;
  layout?: Layout;
  /** Moving pictures play without being pointed at. */
  live?: boolean;
  selecting: boolean;
  selected: boolean;
  current: boolean;
  onPress(): void;
  onSend(): void;
  /** Held down: copies the sticker. Not offered while selecting or reordering. */
  onLongPress?(): void;
  onNativeDrag?(): void;
  onDragged(): void;
  sortable?: Sortable;
  /** Position in the grid, which sets how late its entrance starts. */
  index?: number;
}

const kilobytes = (size: number) => (size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`);

export function Tile({ lib, sticker, layout = 'grid', live = false, selecting, selected, current, onPress, onSend, onLongPress, onNativeDrag, onDragged, sortable, index = 0 }: Props) {
  const [element, setElement] = useState<HTMLButtonElement | null>(null);
  const seen = useSeen(element);
  const [rest, setRest] = useState<{ bytes: Uint8Array; thumb: boolean }>();
  const [original, setOriginal] = useState<Uint8Array>();
  const [active, setActive] = useState(false);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; fired: boolean; touch: boolean } | null>(null);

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
    const wanted = active || (live && seen && sticker.animated);
    if (!wanted || original) return;
    void lib.file(sticker.id).then((file) => file && setOriginal(file.bytes));
  }, [lib, sticker.id, sticker.hash, sticker.animated, active, live, seen, original]);
  // An edit makes a different file, so what was loaded for the old one is dropped.
  useEffect(() => setOriginal(undefined), [sticker.hash]);

  const restUrl = useObjectUrl(rest?.bytes, rest?.thumb ? 'image/webp' : sticker.mime);
  const originalUrl = useObjectUrl(active || (live && sticker.animated) ? original : undefined, sticker.mime);
  const picture = originalUrl ?? restUrl;

  const cancelHold = () => {
    if (hold.current) clearTimeout(hold.current.timer);
  };
  const startHold = (event: ReactPointer) => {
    if (!onLongPress || selecting || sortable || (event.pointerType === 'mouse' && event.button !== 0)) return;
    cancelHold();
    hold.current = {
      x: event.clientX,
      y: event.clientY,
      fired: false,
      touch: event.pointerType !== 'mouse',
      timer: setTimeout(() => {
        if (!hold.current) return;
        hold.current.fired = true;
        navigator.vibrate?.(12);
        onLongPress();
      }, LONG_PRESS_MS),
    };
  };
  const watchHold = (event: ReactPointer) => {
    const start = hold.current;
    if (start && !start.fired && Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVED) cancelHold();
  };

  const content = (
    <>
      <span className="tile-picture">{picture && <img src={picture} alt="" draggable={false} />}</span>
      {layout === 'list' && (
        <span className="tile-text">
          <span className="tile-name">{sticker.name}</span>
          <span className="tile-meta">
            {[sticker.animated ? 'Moving' : sticker.ext.toUpperCase(), kilobytes(sticker.size), ...sticker.tags.slice(0, 3)].join(' · ')}
          </span>
        </span>
      )}
      {sticker.animated && layout === 'grid' && <span className="badge">Moving</span>}
      {sticker.favorite && !selecting && (
        <span className="fav">
          <Icon name="heart" filled />
        </span>
      )}
      {selecting && <span className="tick">{selected && <Icon name="check" />}</span>}
      {sortable && (
        <span className="grip" aria-hidden="true">
          <Icon name="grip" />
        </span>
      )}
    </>
  );

  return (
    <button
      ref={(node) => {
        setElement(node);
        sortable?.register(node);
      }}
      type="button"
      className={['tile', layout === 'list' && 'row-tile', sortable && 'sortable', sortable?.dragging && 'dragging'].filter(Boolean).join(' ')}
      style={{ '--i': Math.min(index, 14) } as CSSProperties}
      aria-label={sticker.name}
      aria-pressed={selecting ? selected : undefined}
      aria-current={current || undefined}
      aria-roledescription={sortable ? 'sortable' : undefined}
      aria-description={sortable ? 'Drag to move it, or use the arrow keys' : undefined}
      title={sticker.name}
      onClick={(event) => {
        // The press that ended in a copy is not also a tap.
        if (hold.current?.fired) {
          hold.current.fired = false;
          event.preventDefault();
          return;
        }
        if (!sortable) onPress();
      }}
      onDoubleClick={() => !selecting && !sortable && onSend()}
      onContextMenu={(event) => {
        // Touch screens open their own menu on a long press. Copying is what that press is for here.
        if (hold.current?.touch || hold.current?.fired) event.preventDefault();
      }}
      onPointerDown={(event) => {
        sortable?.onPointerDown(event);
        startHold(event);
      }}
      onPointerMove={watchHold}
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={sortable?.onKeyDown}
      onPointerEnter={(e) => e.pointerType !== 'touch' && setActive(true)}
      onPointerLeave={() => {
        setActive(false);
        cancelHold();
      }}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      draggable={!selecting && !sortable}
      onDragStart={(event) => {
        cancelHold();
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
      {content}
    </button>
  );
}
