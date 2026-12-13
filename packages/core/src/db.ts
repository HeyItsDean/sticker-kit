import { Dexie, type EntityTable, type Table } from 'dexie';
import type { Collection, Membership, Sticker } from './types';

export interface StoredBytes {
  hash: string;
  bytes: Uint8Array;
}

export class StickerDb extends Dexie {
  stickers!: EntityTable<Sticker, 'id'>;
  collections!: EntityTable<Collection, 'id'>;
  memberships!: Table<Membership, [string, string]>;
  blobs!: EntityTable<StoredBytes, 'hash'>;
  thumbs!: EntityTable<StoredBytes, 'hash'>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      stickers: 'id, &hash',
      collections: 'id',
      memberships: '[collectionId+stickerId], collectionId, stickerId',
      blobs: 'hash',
      thumbs: 'hash',
    });
    // An edited sticker keeps its original, so two stickers can now point at the same file. `hash` stops being unique.
    this.version(2).stores({ stickers: 'id, hash' });
    // Stickers gain optional emoji, alt, author, license and sourceUrl. Nothing is indexed and no record needs rewriting:
    // a sticker without them is simply one with nothing said. The bump keeps older installs from opening a newer database.
    this.version(3).stores({ stickers: 'id, hash' });
    // Stickers gain an optional `journey`, a short anonymous trail of countries. Not indexed; same reasoning as version 3.
    this.version(4).stores({ stickers: 'id, hash' });
    // Stickers gain an optional `text` (emoticons) and collections an optional `kind`. Neither is indexed.
    this.version(5).stores({ stickers: 'id, hash' });
  }
}
