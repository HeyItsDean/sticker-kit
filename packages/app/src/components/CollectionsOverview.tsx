import { countLabel, type CollectionSummary, type Library, type Sticker } from '@stickerkit/core';
import { Icon } from './Icon';
import { useHold, type Point } from './useHold';
import { Thumb } from './Thumb';
import { densityClass, type ViewMode } from '../viewMode';
import { gridFor, scatterPlaces, type PreviewMode } from '../collectionPreview';

interface Props {
  lib: Library;
  collections: CollectionSummary[];
  covers: Map<string, Sticker[]>;
  layout: ViewMode;
  /** How each folder shows its stickers, and the number that re-deals the scattered look. */
  preview: PreviewMode;
  shuffle: string;
  onOpen(id: string): void;
  /** Held down or right-clicked: the quick action menu for that collection. */
  onMenu?(id: string, at: Point): void;
}

/** Each collection as a folder with some of its stickers showing, or as a row in a list. */
export function CollectionsOverview({ lib, collections, covers, layout, preview, shuffle, onOpen, onMenu }: Props) {
  return (
    <ul className={['folders', layout === 'list' && 'list', densityClass(layout)].filter(Boolean).join(' ')} aria-label="Collections">
      {collections.map((collection, index) => {
        const cover = covers.get(collection.id) ?? [];
        return (
          <li key={collection.id} style={{ '--i': Math.min(index, 14) } as React.CSSProperties}>
            <Folder collection={collection} onOpen={onOpen} onMenu={onMenu}>
              <span className="folder-body" aria-hidden="true">
                {cover.length === 0 ? (
                  <span className="folder-empty">
                    <Icon name="folder" />
                  </span>
                ) : (
                  <Mosaic lib={lib} stickers={cover} list={layout === 'list'} preview={preview} seed={`${collection.id}:${shuffle}`} />
                )}
              </span>
              <span className="folder-text">
                <span className="folder-name">{collection.name}</span>
                <span className="folder-count">
                  {countLabel(collection.count, collection.kind)}
                </span>
              </span>
            </Folder>
          </li>
        );
      })}
    </ul>
  );
}

function Mosaic({ lib, stickers, list, preview, seed }: { lib: Library; stickers: Sticker[]; list: boolean; preview: PreviewMode; seed: string }) {
  // The small list row has room for one picture whatever the choice.
  if (list) {
    return (
      <span className="folder-mosaic" style={{ '--cols': 1, '--rows': 1 } as React.CSSProperties}>
        <Thumb lib={lib} sticker={stickers[0]!} className="thumb" />
      </span>
    );
  }
  if (preview === 'scatter') {
    const places = scatterPlaces(stickers.length, seed);
    return (
      <span className="folder-mosaic scatter">
        {stickers.map((sticker, i) => {
          const place = places[i]!;
          return (
            <Thumb
              key={sticker.id}
              lib={lib}
              sticker={sticker}
              className="thumb scatter-item"
              style={{ left: `${place.x}%`, top: `${place.y}%`, '--size': `${place.size}%`, '--turn': `${place.turn}deg`, zIndex: i } as React.CSSProperties}
            />
          );
        })}
      </span>
    );
  }
  const { cols, rows } = gridFor(preview, stickers.length);
  return (
    <span className="folder-mosaic" style={{ '--cols': cols, '--rows': rows } as React.CSSProperties}>
      {stickers.slice(0, cols * rows).map((sticker) => (
        <Thumb key={sticker.id} lib={lib} sticker={sticker} className="thumb" />
      ))}
    </span>
  );
}

function Folder({ collection, onOpen, onMenu, children }: { collection: CollectionSummary; onOpen(id: string): void; onMenu?(id: string, at: Point): void; children: React.ReactNode }) {
  const { props } = useHold((at) => onMenu?.(collection.id, at), !!onMenu);
  return (
    <button type="button" className="folder" onClick={() => onOpen(collection.id)} aria-haspopup="menu" aria-label={`${collection.name}, ${countLabel(collection.count, collection.kind)}`} {...props}>
      {children}
    </button>
  );
}
