import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test } from 'vitest';
import { Library } from '../src/library';
import { fixture } from './helpers';

let lib: Library;
let dbCount = 0;
let clock = 5000;
beforeEach(() => {
  lib = new Library({ name: `homes-${++dbCount}`, now: () => ++clock });
});

const file = (name: string, source: string) => ({ name, bytes: fixture(source) });

describe('the animations home', () => {
  test('a library that still has "My GIFs" keeps using it, renamed, instead of starting a second one', async () => {
    await lib.createCollection('My GIFs', 'gifs');
    await lib.add([file('b.gif', 'anim.gif')]);
    expect((await lib.collections()).map((c) => [c.name, c.count])).toEqual([['My animations', 1]]);
  });
});

describe('everything lives in a collection', () => {
  test('a new sticker or GIF with no collection goes into the default one for its kind', async () => {
    await lib.add([file('a.png', 'still.png'), file('b.gif', 'anim.gif')]);
    const summary = (await lib.collections()).map((c) => [c.name, c.kind, c.count]);
    expect(summary).toEqual([['My animations', 'gifs', 1], ['My stickers', 'stickers', 1]]);
  });

  test('an item added to a chosen collection does not also go to the default one', async () => {
    const memes = await lib.createCollection('Memes', 'stickers');
    await lib.add([file('a.png', 'still.png')], { collectionId: memes.id });
    expect((await lib.collections()).map((c) => c.name)).toEqual(['Memes']);
  });

  test('collections from before kinds existed get a kind from what they hold, and loose items are rehomed', async () => {
    const old = await lib.createCollection('Old');
    const { added } = await lib.add([file('b.gif', 'anim.gif')], { collectionId: old.id });
    await lib.db.collections.update(old.id, { kind: undefined });
    await lib.db.memberships.clear();
    await lib.db.collections.delete(old.id);
    const loose = (await lib.add([file('c.png', 'still.png')], { skipHome: true })).added;
    expect(await lib.collectionsOf(loose[0])).toEqual([]);
    const placed = await lib.ensureHomes();
    expect(placed.flatMap((p) => p.ids).sort()).toEqual([...added, ...loose].sort());
    expect((await lib.collections()).every((c) => !!c.kind)).toBe(true);
  });

  test('removing an item from its only collection moves it to the default, and undo reverses both', async () => {
    const memes = await lib.createCollection('Memes', 'stickers');
    const [id] = (await lib.add([file('a.png', 'still.png')], { collectionId: memes.id })).added;
    const undo = await lib.removeFromCollection(memes.id, [id]);
    expect(await lib.collectionsOf(id)).toHaveLength(1);
    expect(await lib.collectionsOf(id)).not.toContain(memes.id);
    await undo();
    expect(await lib.collectionsOf(id)).toEqual([memes.id]);
  });
});

describe('emoticons', () => {
  test('are their own kind, found by their text, and live in the emoticon collection', async () => {
    const id = await lib.addEmoticon(':-)', fixture('still.png'));
    const [item] = await lib.list({ view: { type: 'emoticons' } });
    expect(item).toMatchObject({ id, text: ':-)', name: ':-)', animated: false });
    expect(await lib.list({ view: { type: 'stickers' } })).toEqual([]);
    expect(await lib.list({ text: ':-)' })).toHaveLength(1);
    expect((await lib.collections()).map((c) => [c.name, c.kind, c.count])).toEqual([['My emoticons', 'emoticons', 1]]);
  });

  test('are redrawn from their text, keeping their collection and name', async () => {
    const id = await lib.addEmoticon(':-)', fixture('still.png'));
    const before = (await lib.list({ view: { type: 'emoticons' } }))[0]!;
    expect(await lib.redrawEmoticons(async () => fixture('anim.gif'))).toBe(1);
    const after = (await lib.list({ view: { type: 'emoticons' } }))[0]!;
    expect(after).toMatchObject({ id, text: ':-)', name: ':-)' });
    expect(after.hash).not.toBe(before.hash);
    expect(await lib.redrawEmoticons(async () => fixture('anim.gif'))).toBe(0);
  });

  test('refuse empty text and go to a chosen collection', async () => {
    await expect(lib.addEmoticon('  ', fixture('still.png'))).rejects.toThrow();
    const faces = await lib.createCollection('Faces', 'emoticons');
    const id = await lib.addEmoticon('¯\\_(ツ)_/¯', fixture('still.png'), faces.id);
    expect(await lib.collectionsOf(id)).toEqual([faces.id]);
  });
});

describe('recent', () => {
  test('lists what was used, newest first', async () => {
    const [a, b] = (await lib.add([file('a.png', 'still.png'), file('b.gif', 'anim.gif')])).added;
    expect(await lib.list({ view: { type: 'recent' } })).toEqual([]);
    await lib.markUsed(a);
    await lib.markUsed(b);
    expect((await lib.list({ view: { type: 'recent' } })).map((s) => s.id)).toEqual([b, a]);
  });
});
