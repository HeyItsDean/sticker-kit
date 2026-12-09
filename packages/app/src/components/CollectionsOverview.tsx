import type { CollectionSummary, Library, Sticker } from '@stickerkit/core';
import { Icon } from './Icon';
import type { Layout } from './Tile';
import { Thumb } from './Thumb';

interface Props {
  lib: Library;
  collections: CollectionSummary[];
  covers: Map<string, Sticker[]>;
  layout: Layout;
  onOpen(id: string): void;
}

/** Each collection as a folder with some of its stickers showing, or as a row in a list. */
export function CollectionsOverview({ lib, collections, covers, layout, onOpen }: Props) {
  return (
    <ul className={layout === 'list' ? 'folders list' : 'folders'} aria-label="Collections">
      {collections.map((collection, index) => {
        const cover = covers.get(collection.id) ?? [];
        return (
          <li key={collection.id} style={{ '--i': Math.min(index, 14) } as React.CSSProperties}>
            <button type="button" className="folder" onClick={() => onOpen(collection.id)} aria-label={`${collection.name}, ${collection.count} ${collection.count === 1 ? 'sticker' : 'stickers'}`}>
              <span className="folder-body" aria-hidden="true">
                {cover.length === 0 ? (
                  <span className="folder-empty">
                    <Icon name="folder" />
                  </span>
                ) : (
                  <span className={`folder-mosaic n${Math.min(cover.length, 4)}`}>
                    {cover.slice(0, layout === 'list' ? 1 : 4).map((sticker) => (
                      <Thumb key={sticker.id} lib={lib} sticker={sticker} className="thumb" />
                    ))}
                  </span>
                )}
              </span>
              <span className="folder-text">
                <span className="folder-name">{collection.name}</span>
                <span className="folder-count">
                  {collection.count} {collection.count === 1 ? 'sticker' : 'stickers'}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
