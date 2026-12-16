import { useEffect, useState, type CSSProperties, type KeyboardEvent as ReactKeyboard, type PointerEvent as ReactPointer } from 'react';
import type { Library, Sticker } from '@stickerkit/core';
import { useNear, useObjectUrl, usePageVisible, usePlaySlot } from '../hooks';
import { useReducedMotion } from '../settings';
import { ownPicture, restingPicture, type Resting } from '../thumbCache';
import { safeFileName } from '../platform';
import { useIsPlaying } from '../sound/player';
import { Icon } from './Icon';
import { useHold, type Point } from './useHold';

export const DRAG_TYPE = 'application/x-stickerkit';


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
  /** The one tile the Tab key stops at. The others are reached with the arrow keys. */
  tabbable?: boolean;
  onFocused?(): void;
  onPress(): void;
  /** Soundbite pads play when pressed, so details are opened by their own small button. */
  onInfo?(): void;
  onSend(): void;
  /** Held down or right-clicked: opens the quick action menu. Not offered while selecting or reordering. */
  onLongPress?(at: Point): void;
  onNativeDrag?(): void;
  onDragged(): void;
  sortable?: Sortable;
  /** Position in the grid, which sets how late its entrance starts. */
  index?: number;
}

const kilobytes = (size: number) => (size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`);

export function Tile({ lib, sticker, layout = 'grid', live = false, selecting, selected, current, tabbable = true, onFocused, onPress, onInfo, onSend, onLongPress, onNativeDrag, onDragged, sortable, index = 0 }: Props) {
  const [element, setElement] = useState<HTMLButtonElement | null>(null);
  // Pictures are only held while the tile is near the screen, so scrolling a big library doesn't pile them up.
  const near = useNear(element, 700);
  // Only watched at all when moving pictures play on their own.
  const onScreen = useNear(live && sticker.animated ? element : null, 0);
  const calm = useReducedMotion();
  const awake = usePageVisible();
  const [rest, setRest] = useState<Resting>();
  const [original, setOriginal] = useState<Uint8Array>();
  const [active, setActive] = useState(false);

  const isVideo = sticker.mime.startsWith('video/');
  const isSound = sticker.mime.startsWith('audio/');
  const soundPlaying = useIsPlaying(sticker.id);
  // Videos only play when pointed at: decoding many at once would slow the grid.
  // Moving pictures play on their own only while on screen, a few at a time, and never for someone who asked for calm.
  const wantsLive = live && sticker.animated && !isVideo && onScreen && awake && !calm;
  const slot = usePlaySlot(wantsLive);
  const playing = sticker.animated && awake && !calm && (active || (wantsLive && slot));
  const wantsOriginal = active || (wantsLive && slot);

  useEffect(() => {
    if (!near) {
      setRest(undefined);
      return;
    }
    let live = true;
    void restingPicture(lib, sticker).then((found) => live && found && setRest(found));
    return () => {
      live = false;
    };
  }, [lib, sticker.id, sticker.hash, near]);

  // The real file is only loaded for what is pointed at, focused or playing, and let go of afterwards.
  useEffect(() => {
    if (!wantsOriginal) {
      setOriginal(undefined);
      return;
    }
    let live = true;
    void ownPicture(lib, sticker).then((bytes) => live && bytes && setOriginal(bytes));
    return () => {
      live = false;
    };
  }, [lib, sticker.id, sticker.hash, wantsOriginal]);

  const restUrl = useObjectUrl(rest?.bytes, rest?.mime ?? 'image/webp');
  const originalUrl = useObjectUrl(original, sticker.mime);
  const picture = originalUrl && (playing || !sticker.animated) ? originalUrl : restUrl;

  const { props: hold, cancel: cancelHold, kind: pointerKind } = useHold((at) => onLongPress?.(at), !!onLongPress && !selecting && !sortable);

  const content = (
    <>
      <span className="tile-picture">
        {isVideo && originalUrl && playing ? (
          <video src={originalUrl} poster={restUrl} autoPlay loop muted playsInline />
        ) : sticker.text ? (
          <span className="emoticon-chip">{sticker.text}</span>
        ) : (
          picture && <img src={isVideo ? restUrl : picture} alt="" decoding="async" draggable={false} />
        )}
        {isSound && layout === 'grid' && (
          <span className="pad-label">
            <span className="pad-name">{sticker.name}</span>
            {sticker.durationMs !== undefined && <span className="pad-time">{(sticker.durationMs / 1000).toFixed(1)} s</span>}
          </span>
        )}
        {isSound && (
          <span className="pad-icon" aria-hidden="true">
            <Icon name={soundPlaying ? 'stop' : 'play'} />
          </span>
        )}
        {sticker.hasAudio && !isSound && (
          <span className="tile-sound" aria-hidden="true">
            <Icon name="sound" />
          </span>
        )}
      </span>
      {layout === 'list' && (
        <span className="tile-text">
          <span className="tile-name">{sticker.name}</span>
          <span className="tile-meta">
            {[sticker.ext.toUpperCase(), kilobytes(sticker.size), ...sticker.tags.slice(0, 3)].join(' · ')}
          </span>
        </span>
      )}
      {sticker.favorite && !selecting && (
        <span className="fav">
          <Icon name="heart" filled />
        </span>
      )}
      {isSound && onInfo && !selecting && !sortable && (
        <span
          className="pad-info"
          role="button"
          tabIndex={-1}
          aria-label={`Details for ${sticker.name}`}
          onClick={(event) => {
            event.stopPropagation();
            onInfo();
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Icon name="more" />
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
      className={['tile', layout === 'list' && 'row-tile', sortable && 'sortable', sticker.text && 'tile-emoticon', isSound && 'tile-pad', soundPlaying && 'playing', sortable?.dragging && 'dragging'].filter(Boolean).join(' ')}
      style={{ '--i': Math.min(index, 14), ...(isSound && sticker.durationMs !== undefined && { '--sound-ms': `${sticker.durationMs}ms` }) } as CSSProperties}
      aria-label={sticker.alt ? `${sticker.name}. ${sticker.alt}` : isSound ? `Play ${sticker.name}` : sticker.name}
      aria-pressed={selecting ? selected : isSound ? soundPlaying : undefined}
      aria-current={current || undefined}
      aria-roledescription={sortable ? 'sortable' : undefined}
      aria-description={sortable ? 'Drag to move it, or use the arrow keys' : undefined}
      title={sticker.name}
      onClick={() => {
        if (!sortable) onPress();
      }}
      onDoubleClick={() => !selecting && !sortable && onSend()}
      onContextMenu={hold.onContextMenu}
      onClickCapture={hold.onClickCapture}
      onPointerDown={(event) => {
        sortable?.onPointerDown(event);
        hold.onPointerDown(event);
      }}
      onPointerMove={hold.onPointerMove}
      onPointerUp={hold.onPointerUp}
      onPointerCancel={hold.onPointerCancel}
      onKeyDown={sortable?.onKeyDown}
      onPointerEnter={(e) => e.pointerType !== 'touch' && setActive(true)}
      onPointerLeave={() => {
        setActive(false);
        hold.onPointerLeave();
      }}
      tabIndex={tabbable ? 0 : -1}
      onFocus={() => {
        setActive(true);
        onFocused?.();
      }}
      onBlur={() => setActive(false)}
      draggable={!selecting && !sortable}
      onDragStart={(event) => {
        // A finger held down must open the menu, not start dragging the picture.
        if (pointerKind.current === 'touch' || pointerKind.current === 'pen') {
          event.preventDefault();
          return;
        }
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
