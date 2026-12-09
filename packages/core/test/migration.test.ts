import 'fake-indexeddb/auto';
import { Dexie } from 'dexie';
import { expect, test } from 'vitest';
import { Library } from '../src/library';

test('opens a library made before edits kept originals, and the stickers are still there', async () => {
  const name = 'before-v2';
  const old = new Dexie(name);
  old.version(1).stores({ stickers: 'id, &hash', collections: 'id', memberships: '[collectionId+stickerId], collectionId, stickerId', blobs: 'hash', thumbs: 'hash' });
  await old.table('stickers').add({ id: 'a', name: 'Old', hash: 'h1', mime: 'image/png', ext: 'png', width: 1, height: 1, size: 1, animated: false, tags: [], favorite: false, createdAt: 1, updatedAt: 1, usedAt: 0, deletedAt: null });
  old.close();

  const lib = new Library({ name });
  expect((await lib.list()).map((s) => s.name)).toEqual(['Old']);
  // Two stickers may now share a file.
  await lib.db.stickers.add({ ...(await lib.db.stickers.get('a'))!, id: 'b', name: 'Edited', source: 'h1' });
  expect(await lib.db.stickers.where('hash').equals('h1').count()).toBe(2);
});
