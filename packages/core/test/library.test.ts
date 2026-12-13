import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test } from 'vitest';
import { Library, MAX_FILE_BYTES } from '../src/library';
import { inspectMedia } from '../src/media';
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
      { name: 'notes.png', reason: 'Not a PNG, JPEG, GIF, WebP, MP4 or WebM file' },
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

  test('shows favourites, still stickers and GIFs apart', async () => {
    const [cat, dog] = await addThree();
    await lib.setFavorite([dog, cat], true);
    expect((await names({ view: { type: 'favorites' } })).sort()).toEqual(['Party Cat', 'sad dog']);
    expect(await names({ view: { type: 'gifs' } })).toEqual(['Party Cat']);
    expect((await names({ view: { type: 'stickers' } })).sort()).toEqual(['Café', 'sad dog']);
    expect(await names({ view: { type: 'all' } })).toHaveLength(3);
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
    // Nothing lives outside a collection: it went back to the default one for GIFs.
    expect(await lib.collectionsOf(cat)).not.toContain(memes.id);
    expect(await lib.collectionsOf(cat)).toHaveLength(1);
    await undo();
    expect(await lib.collectionsOf(cat)).toEqual(expect.arrayContaining([memes.id]));
    expect(await names({ view: { type: 'collection', id: memes.id } })).toEqual(['Party Cat', 'sad dog']);
  });

  test('deleting a collection keeps the stickers and can be undone', async () => {
    const [cat] = await addThree();
    const memes = await lib.createCollection('Memes');
    await lib.addToCollection(memes.id, [cat]);
    const undo = await lib.removeCollection(memes.id);
    const custom = async () => (await lib.collections()).filter((c) => !c.name.startsWith('My '));
    expect(await custom()).toEqual([]);
    expect(await lib.list()).toHaveLength(3);
    await undo();
    expect((await custom())[0].count).toBe(1);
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
    const custom = async () => (await lib.collections()).filter((c) => !c.name.startsWith('My ')).map((c) => [c.name, c.count]);
    expect(await custom()).toEqual([['Target', 3]]);

    await undo();
    expect(await custom()).toEqual([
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

  test('keeps a collection in the order it was put in, and new stickers go last', async () => {
    const [cat, dog, cafe] = await addThree();
    const pack = await lib.createCollection('Pack');
    await lib.addToCollection(pack.id, [cat, dog, cafe]);
    const inPack = () => names({ view: { type: 'collection', id: pack.id } });
    expect(await inPack()).toEqual(['Party Cat', 'sad dog', 'Café']);

    const undo = await lib.reorderCollection(pack.id, [cafe, cat, dog]);
    expect(await inPack()).toEqual(['Café', 'Party Cat', 'sad dog']);

    const [fresh] = (await lib.add([file('new.png', 'photo.jpg')])).added;
    await lib.addToCollection(pack.id, [fresh]);
    expect(await inPack()).toEqual(['Café', 'Party Cat', 'sad dog', 'new']);

    await undo();
    expect(await inPack()).toEqual(['Party Cat', 'sad dog', 'Café', 'new']);
  });

  test('keeps the order of stickers added together even when the clock does not move', async () => {
    const frozen = new Library({ name: `frozen-${++dbCount}`, now: () => 5000 });
    const { added } = await frozen.add([file('a.png', 'still.png'), file('b.webp', 'still.webp'), file('c.jpg', 'photo.jpg')]);
    const pack = await frozen.createCollection('Same instant');
    await frozen.addToCollection(pack.id, [added[2], added[0], added[1]]);
    expect((await frozen.list({ view: { type: 'collection', id: pack.id } })).map((s) => s.name)).toEqual(['c', 'a', 'b']);
  });
});

describe('edits that keep the original', () => {
  const edited = () => fixture('photo.jpg');
  const recipe = { kind: 'picture' as const, edit: { outline: 0.04 } };

  test('replaces the picture in place and keeps name, tags, favourite and collections', async () => {
    const [, dog] = await addThree();
    await lib.rename(dog, 'My dog');
    await lib.setTags(dog, ['sad']);
    await lib.setFavorite([dog], true);
    const pack = await lib.createCollection('Pack');
    await lib.addToCollection(pack.id, [dog]);
    const original = (await lib.file(dog))!.sticker.hash;

    await lib.applyEdit(dog, { bytes: edited(), recipe });
    const now = (await lib.file(dog))!;
    expect(now.sticker).toMatchObject({ id: dog, name: 'My dog', tags: ['sad'], favorite: true, mime: 'image/jpeg', source: original, recipe });
    expect(now.bytes).toEqual(edited());
    expect((await lib.originalOf(dog))!.bytes).toEqual(fixture('still.png'));
    expect(await names({ view: { type: 'collection', id: pack.id } })).toEqual(['My dog']);
    expect(await lib.thumb(now.sticker.hash)).toBeDefined();
  });

  test('editing again still starts from the first original', async () => {
    const [, dog] = await addThree();
    const original = (await lib.file(dog))!.sticker.hash;
    await lib.applyEdit(dog, { bytes: edited(), recipe });
    await lib.applyEdit(dog, { bytes: fixture('still.webp'), recipe: { ...recipe, edit: { outline: 0.1 } } });
    expect((await lib.file(dog))!.sticker).toMatchObject({ source: original, recipe: { edit: { outline: 0.1 } } });
    expect((await lib.originalOf(dog))!.bytes).toEqual(fixture('still.png'));
  });

  test('undoes an edit and reverts to the original', async () => {
    const [, dog] = await addThree();
    const undo = await lib.applyEdit(dog, { bytes: edited(), recipe });
    await undo();
    const restored = (await lib.file(dog))!.sticker;
    expect(restored.mime).toBe('image/png');
    expect(restored.source).toBeUndefined();
    expect(restored.recipe).toBeUndefined();
    expect((await lib.file(dog))!.bytes).toEqual(fixture('still.png'));

    expect(await lib.revert(dog)).toBeNull();
    await lib.applyEdit(dog, { bytes: edited(), recipe });
    const undoRevert = await lib.revert(dog);
    expect((await lib.file(dog))!.bytes).toEqual(fixture('still.png'));
    expect((await lib.file(dog))!.sticker.recipe).toBeUndefined();
    await undoRevert!();
    expect((await lib.file(dog))!.bytes).toEqual(edited());
  });

  test('two stickers can share a file, and freeing space keeps what is still used', async () => {
    const [, dog] = await addThree();
    await lib.applyEdit(dog, { bytes: edited(), recipe });
    // Another sticker made from the same original, then the first one is deleted.
    const copy = (await lib.add([file('copy.png', 'still.png')])).added[0];
    expect((await lib.file(copy))!.sticker.hash).toBe((await lib.originalOf(dog))!.sticker.source);
    await lib.remove([dog]);
    await lib.purgeDeleted(0);
    expect((await lib.file(copy))!.bytes).toEqual(fixture('still.png'));
    expect(await lib.file(dog)).toBeNull();
  });

  test('frees the picture an edit replaced, but not before it is purged', async () => {
    const [, dog] = await addThree();
    const before = (await lib.file(dog))!.sticker.hash;
    await lib.applyEdit(dog, { bytes: edited(), recipe });
    expect(await lib.db.blobs.get(before)).toBeDefined();
    await lib.purgeDeleted();
    expect(await lib.db.blobs.get(before)).toBeDefined(); // it is the original now
    await lib.applyEdit(dog, { bytes: fixture('still.webp'), recipe });
    const replaced = (await lib.db.blobs.toArray()).filter((b) => b.bytes.length === edited().length);
    expect(replaced).toHaveLength(1);
    await lib.purgeDeleted();
    expect((await lib.db.blobs.toArray()).filter((b) => b.bytes.length === edited().length)).toHaveLength(0);
  });

  test('refuses a picture it cannot read', async () => {
    const [, dog] = await addThree();
    await expect(lib.applyEdit(dog, { bytes: new Uint8Array([1, 2, 3]), recipe })).rejects.toThrow();
    expect((await lib.file(dog))!.bytes).toEqual(fixture('still.png'));
  });
});

describe('moving stickers made still', () => {
  test('a moving sticker is found by searching for "moving"', async () => {
    await addThree();
    expect(await names({ text: 'moving' })).toEqual(['Party Cat']);
    expect(await names({ text: 'gif' })).toEqual(['Party Cat']);
  });

  test('making one still keeps its place and moves it to the stickers view, and the animation can come back', async () => {
    const [cat] = await addThree();
    const pack = await lib.createCollection('Pack');
    await lib.addToCollection(pack.id, [cat]);
    const original = (await lib.file(cat))!;

    const undo = await lib.applyEdit(cat, { bytes: fixture('still.png'), recipe: { kind: 'still', edit: {} } });
    const now = (await lib.file(cat))!.sticker;
    expect(now).toMatchObject({ id: cat, name: 'Party Cat', animated: false, mime: 'image/png', source: original.sticker.hash, recipe: { kind: 'still' } });
    expect(await names({ view: { type: 'gifs' } })).toEqual([]);
    expect(await names({ view: { type: 'collection', id: pack.id } })).toEqual(['Party Cat']);
    expect(await names({ text: 'moving' })).toEqual([]);
    // The moving original is still there, and says it moves, even though the sticker no longer does.
    expect((await lib.originalOf(cat))!).toMatchObject({ animated: true, bytes: original.bytes });

    await lib.revert(cat);
    expect((await lib.file(cat))!.sticker.animated).toBe(true);
    await undo();
    expect((await lib.file(cat))!.sticker.animated).toBe(true);
  });
});

describe('a Lottie animation kept behind a sticker', () => {
  const animation = new TextEncoder().encode(JSON.stringify({ v: '5.7.0', fr: 30, ip: 0, op: 30, w: 100, h: 100, layers: [] }));

  test('is kept apart from the picture and found again', async () => {
    const [cat] = await addThree();
    expect(await lib.vectorOf(cat)).toBeNull();
    expect(await lib.attachVector(cat, animation)).toBe(true);
    expect(await lib.vectorOf(cat)).toEqual(animation);
    // The sticker is still an ordinary picture: its own file is what editors and exports start from.
    const original = await lib.originalOf(cat);
    expect(original?.bytes).toEqual((await lib.file(cat))!.bytes);
  });

  test('refuses bytes that are not an animation', async () => {
    const [cat] = await addThree();
    expect(await lib.attachVector(cat, new Uint8Array([1, 2, 3, 4]))).toBe(false);
    expect(await lib.vectorOf(cat)).toBeNull();
  });

  test('is let go of when the picture is edited, and cannot be "reverted" to', async () => {
    const [cat] = await addThree();
    await lib.attachVector(cat, animation);
    expect(await lib.revert(cat)).toBeNull();
    await lib.applyEdit(cat, { bytes: fixture('anim.gif'), recipe: { kind: 'gif', edit: {} } });
    expect(await lib.vectorOf(cat)).toBeNull();
    const edited = await lib.db.stickers.get(cat);
    // The original is now the picture it showed, not the animation.
    expect(inspectMedia((await lib.originalOf(cat))!.bytes)).not.toBeNull();
    expect(edited?.recipe?.kind).toBe('gif');
  });

  test('arrives from a paired device only if it matches the hash it was announced with', async () => {
    const { sha256Hex } = await import('../src/hash');
    const hash = await sha256Hex(animation);
    expect(await lib.receiveFile('0'.repeat(64), animation)).toBe(false);
    expect(await lib.receiveFile(hash, animation)).toBe(true);
    expect((await lib.db.blobs.get(hash))?.bytes).toEqual(animation);
  });
});
