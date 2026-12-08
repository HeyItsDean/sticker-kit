import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test } from 'vitest';
import { Library, MAX_FILE_BYTES } from '../src/library';
import { fixture } from './helpers';

let lib: Library;
let clock = 1000;
let dbCount = 0;

beforeEach(() => {
  lib = new Library({ name: `test-${++dbCount}`, now: () => ++clock });
});

const file = (name: string, source = name, folder?: string) => ({ name, bytes: fixture(source), folder });
const names = async (query?: Parameters<Library['list']>[0]) => (await lib.list(query)).map((s) => s.name);

async function addThree() {
  const { added } = await lib.add([
    file('Party Cat.gif', 'anim.gif'),
    file('sad dog.png', 'still.png'),
    file('Café.webp', 'still.webp'),
  ]);
  return added as [string, string, string];
}

describe('importing', () => {
  test('stores the file, its details and a name without the extension', async () => {
    const [cat] = await addThree();
    const stored = await lib.file(cat);
    expect(stored?.sticker).toMatchObject({ name: 'Party Cat', mime: 'image/gif', width: 48, height: 32, animated: true });
    expect(stored?.bytes).toEqual(fixture('anim.gif'));
  });

  test('does not duplicate a file it already holds, even under another name', async () => {
    const [cat] = await addThree();
    const report = await lib.add([file('renamed.gif', 'anim.gif')]);
    expect(report).toEqual({ added: [], existing: [cat], skipped: [] });
    expect(await lib.list()).toHaveLength(3);
  });

  test('brings a deleted sticker back when it is imported again', async () => {
    const [cat] = await addThree();
    await lib.remove([cat]);
    const report = await lib.add([file('again.gif', 'anim.gif')]);
    expect(report.added).toEqual([cat]);
    expect(await lib.list()).toHaveLength(3);
  });

  test('skips bad files with a reason and imports the rest', async () => {
    const huge = new Uint8Array(MAX_FILE_BYTES + 1);
    const report = await lib.add([
      { name: 'notes.png', bytes: new TextEncoder().encode('just text') },
      { name: 'huge.png', bytes: huge },
      file('ok.png', 'still.png'),
    ]);
    expect(report.added).toHaveLength(1);
    expect(report.skipped).toEqual([
      { name: 'notes.png', reason: 'Not a PNG, JPEG, GIF or WebP image' },
      { name: 'huge.png', reason: 'Larger than 25 MB' },
    ]);
  });

  test('imports the same bytes once when two imports run at the same time', async () => {
    await Promise.all([lib.add([file('a.png', 'still.png')]), lib.add([file('b.png', 'still.png')])]);
    expect(await lib.list()).toHaveLength(1);
  });

  test('turns a folder name into a collection, reusing one with the same name', async () => {
    await lib.createCollection('Reactions');
    await lib.add([file('a.png', 'still.png', 'reactions'), file('b.gif', 'anim.gif', 'Memes')]);
    expect((await lib.collections()).map((c) => [c.name, c.count])).toEqual([
      ['Memes', 1],
      ['Reactions', 1],
    ]);
  });

  test('keeps a thumbnail when one can be made, and survives a failing thumbnailer', async () => {
    const good = new Library({ name: `thumb-${++dbCount}`, makeThumbnail: async () => new Uint8Array([1, 2]) });
    const [id] = (await good.add([file('a.png', 'still.png')])).added;
    const stored = await good.file(id);
    expect(await good.thumb(stored!.sticker.hash)).toEqual(new Uint8Array([1, 2]));

    const bad = new Library({
      name: `thumb-${++dbCount}`,
      makeThumbnail: async () => {
        throw new Error('no canvas');
      },
    });
    expect((await bad.add([file('a.png', 'still.png')])).added).toHaveLength(1);
  });
});

describe('finding', () => {
  test('lists newest first', async () => {
    await addThree();
    expect(await names()).toEqual(['Café', 'sad dog', 'Party Cat']);
  });

  test('requires every search word, matching name, tag or collection, ignoring case and accents', async () => {
    const [cat, dog] = await addThree();
    await lib.setTags(cat, ['Celebrate', ' celebrate ', '']);
    const work = await lib.createCollection('Work chat');
    await lib.addToCollection(work.id, [cat, dog]);

    expect(await names({ text: 'cat' })).toEqual(['Party Cat']);
    expect(await names({ text: 'CELEB' })).toEqual(['Party Cat']);
    expect(await names({ text: 'work dog' })).toEqual(['sad dog']);
    expect(await names({ text: 'cafe' })).toEqual(['Café']);
    expect(await names({ text: 'dog celebrate' })).toEqual([]);
    expect((await lib.file(cat))!.sticker.tags).toEqual(['celebrate']);
  });

  test('shows favourites and recently used', async () => {
    const [cat, dog] = await addThree();
    await lib.setFavorite([dog], true);
    await lib.markUsed(dog);
    await lib.markUsed(cat);
    expect(await names({ view: { type: 'favorites' } })).toEqual(['sad dog']);
    expect(await names({ view: { type: 'recent' } })).toEqual(['Party Cat', 'sad dog']);
  });

  test('renames a sticker and ignores a blank name', async () => {
    const [cat] = await addThree();
    await lib.rename(cat, '  Disco Cat ');
    await lib.rename(cat, '   ');
    expect((await lib.file(cat))!.sticker.name).toBe('Disco Cat');
  });
});

describe('organising', () => {
  test('rejects a blank collection name and reuses a duplicate one', async () => {
    await expect(lib.createCollection('  ')).rejects.toThrow('Give the collection a name');
    const first = await lib.createCollection('Memes');
    const second = await lib.createCollection(' memes ');
    expect(second.id).toBe(first.id);
  });

  test('delete can be undone, with collection membership intact', async () => {
    const [cat] = await addThree();
    const memes = await lib.createCollection('Memes');
    await lib.addToCollection(memes.id, [cat]);
    const undo = await lib.remove([cat]);
    expect((await lib.collections())[0].count).toBe(0);
    await undo();
    expect((await lib.collections())[0].count).toBe(1);
    expect(await lib.list()).toHaveLength(3);
  });

  test('removing a sticker from a collection can be undone', async () => {
    const [cat, dog] = await addThree();
    const memes = await lib.createCollection('Memes');
    await lib.addToCollection(memes.id, [cat, dog]);
    const undo = await lib.removeFromCollection(memes.id, [cat]);
    expect(await names({ view: { type: 'collection', id: memes.id } })).toEqual(['sad dog']);
    expect(await lib.collectionsOf(cat)).toEqual([]);
    await undo();
    expect(await names({ view: { type: 'collection', id: memes.id } })).toEqual(['Party Cat', 'sad dog']);
  });

  test('deleting a collection keeps the stickers and can be undone', async () => {
    const [cat] = await addThree();
    const memes = await lib.createCollection('Memes');
    await lib.addToCollection(memes.id, [cat]);
    const undo = await lib.removeCollection(memes.id);
    expect(await lib.collections()).toEqual([]);
    expect(await lib.list()).toHaveLength(3);
    await undo();
    expect((await lib.collections())[0].count).toBe(1);
  });

  test('renaming a collection to an existing name is refused', async () => {
    await lib.createCollection('Memes');
    const other = await lib.createCollection('Work');
    await expect(lib.renameCollection(other.id, 'memes')).rejects.toThrow('already');
  });

  test('merge moves members across, and undo leaves what the target already had', async () => {
    const [cat, dog, cafe] = await addThree();
    const target = await lib.createCollection('Target');
    const source = await lib.createCollection('Source');
    await lib.addToCollection(target.id, [cat]);
    await lib.addToCollection(source.id, [cat, dog]);
    await lib.addToCollection(source.id, [cafe]);

    const undo = await lib.mergeCollections(target.id, [source.id, target.id]);
    expect((await lib.collections()).map((c) => [c.name, c.count])).toEqual([['Target', 3]]);

    await undo();
    expect((await lib.collections()).map((c) => [c.name, c.count])).toEqual([
      ['Source', 3],
      ['Target', 1],
    ]);
    expect(await names({ view: { type: 'collection', id: target.id } })).toEqual(['Party Cat']);
  });

  test('frees the storage of long-deleted stickers and can still re-import them', async () => {
    const [cat] = await addThree();
    await lib.remove([cat]);
    await lib.purgeDeleted(0);
    expect(await lib.file(cat)).toBeNull();
    expect((await lib.add([file('cat.gif', 'anim.gif')])).added).toEqual([cat]);
    expect((await lib.file(cat))?.bytes).toEqual(fixture('anim.gif'));
  });
});
