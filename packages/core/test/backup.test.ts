import 'fake-indexeddb/auto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { exportBackup, importArchive } from '../src/backup';
import { Library, MAX_FILE_BYTES } from '../src/library';
import { fixture } from './helpers';

let dbCount = 0;
let clock = 5000;
const newLibrary = () => new Library({ name: `backup-${++dbCount}`, now: () => ++clock });

async function populated() {
  const lib = newLibrary();
  const [cat, dog] = (
    await lib.add([
      { name: 'cat.gif', bytes: fixture('anim.gif') },
      { name: 'dog.png', bytes: fixture('still.png') },
    ])
  ).added;
  await lib.setTags(cat, ['party']);
  await lib.setFavorite([cat], true);
  await lib.markUsed(cat);
  const memes = await lib.createCollection('Memes');
  await lib.addToCollection(memes.id, [dog, cat]);
  await lib.createCollection('Empty');
  return { lib, cat, dog };
}

const snapshot = async (lib: Library) => ({
  stickers: (await lib.list()).map(({ id: _id, updatedAt: _updated, ...rest }) => rest),
  collections: await Promise.all(
    (await lib.collections()).map(async (c) => ({
      name: c.name,
      members: (await lib.list({ view: { type: 'collection', id: c.id } })).map((s) => s.name),
    })),
  ),
});

describe('backup', () => {
  test('restores everything into an empty library', async () => {
    const { lib } = await populated();
    const target = newLibrary();
    const report = await importArchive(target, await exportBackup(lib));
    expect(report.added).toHaveLength(2);
    expect(report.skipped).toEqual([]);
    expect(await snapshot(target)).toEqual(await snapshot(lib));
  });

  test('shares only the chosen collections and their stickers, and imports without duplicates', async () => {
    const { lib, dog } = await populated();
    const solo = await lib.createCollection('Solo');
    await lib.addToCollection(solo.id, [dog]);
    const zip = await exportBackup(lib, { collectionIds: [solo.id] });
    const files = Object.keys(unzipSync(zip));
    expect(files.filter((f) => f.startsWith('files/'))).toHaveLength(1);
    const target = newLibrary();
    await importArchive(target, zip);
    expect((await target.collections()).map((c) => c.name)).toEqual(['Solo']);
    expect((await target.list()).map((s) => s.name)).toEqual(['dog']);
    // Receiving it again, or a library that already has the picture, adds nothing new.
    const again = await importArchive(target, zip);
    expect(again.added).toEqual([]);
    expect(await target.list()).toHaveLength(1);
  });

  test('leaves out deleted stickers and collections', async () => {
    const { lib, dog } = await populated();
    await lib.remove([dog]);
    const files = Object.keys(unzipSync(await exportBackup(lib)));
    expect(files.filter((f) => f.startsWith('files/'))).toHaveLength(1);
  });

  test('restoring twice adds nothing', async () => {
    const { lib } = await populated();
    const zip = await exportBackup(lib);
    const target = newLibrary();
    await importArchive(target, zip);
    const first = await snapshot(target);
    const report = await importArchive(target, zip);
    expect(report.added).toEqual([]);
    expect(report.existing).toHaveLength(2);
    expect(await snapshot(target)).toEqual(first);
  });

  test('combines tags and keeps local names when the sticker is already there', async () => {
    const { lib } = await populated();
    const target = newLibrary();
    const [id] = (await target.add([{ name: 'mine.gif', bytes: fixture('anim.gif') }], { tags: ['local'] })).added;
    await importArchive(target, await exportBackup(lib));
    const stored = (await target.file(id))!.sticker;
    expect(stored.name).toBe('mine');
    expect(stored.tags).toEqual(['local', 'party']);
    expect(stored.favorite).toBe(true);
  });

  test('refuses a backup from a newer version', async () => {
    const zip = zipSync({ 'stickerkit.json': strToU8(JSON.stringify({ version: 3 })) });
    await expect(importArchive(newLibrary(), zip)).rejects.toThrow('newer version');
  });

  test('refuses a damaged manifest', async () => {
    const zip = zipSync({ 'stickerkit.json': strToU8('{"version":1,"stickers":5}') });
    await expect(importArchive(newLibrary(), zip)).rejects.toThrow('damaged');
  });

  test('reports a sticker whose file is missing and restores the others', async () => {
    const { lib } = await populated();
    const entries = unzipSync(await exportBackup(lib));
    const gone = Object.keys(entries).find((f) => f.endsWith('.gif'))!;
    delete entries[gone];
    const report = await importArchive(newLibrary(), zipSync(entries));
    expect(report.added).toHaveLength(1);
    expect(report.skipped).toEqual([{ name: 'cat', reason: 'File is missing from the backup' }]);
  });
});

describe('plain ZIP of images', () => {
  test('imports images, using folders as collections and ignoring system files', async () => {
    const lib = newLibrary();
    const report = await importArchive(
      lib,
      zipSync({
        'pack/Memes/dog.png': fixture('still.png'),
        'cat.gif': fixture('anim.gif'),
        '__MACOSX/pack/Memes/._dog.png': new Uint8Array([0]),
        'pack/.DS_Store': new Uint8Array([0]),
        'pack/readme.txt': strToU8('hello'),
      }),
      { tags: ['imported'] },
    );
    expect(report.added).toHaveLength(2);
    expect(report.skipped).toEqual([{ name: 'readme.txt', reason: 'Not a PNG, JPEG, GIF, WebP, MP4 or WebM file' }]);
    expect((await lib.collections()).map((c) => [c.name, c.count])).toEqual([['Memes', 1], ['My animations', 1]]);
    expect((await lib.list()).every((s) => s.tags.includes('imported'))).toBe(true);
  });

  test('skips an oversized entry without unpacking it', async () => {
    const lib = newLibrary();
    const report = await importArchive(
      lib,
      zipSync({ 'big.png': new Uint8Array(MAX_FILE_BYTES + 1), 'ok.png': fixture('still.png') }),
    );
    expect(report.added).toHaveLength(1);
    expect(report.skipped).toEqual([{ name: 'big.png', reason: 'Larger than 25 MB' }]);
  });

  test('refuses an archive with too many entries or too much data', async () => {
    const many = Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`${i}.txt`, new Uint8Array()]));
    await expect(importArchive(newLibrary(), zipSync(many))).rejects.toThrow('too large');

    const heavy = zipSync({ 'a.png': new Uint8Array(600), 'b.png': new Uint8Array(600) });
    await expect(importArchive(newLibrary(), heavy, { maxTotalBytes: 1000 })).rejects.toThrow('too large');
  });

  test('explains a file that is not a ZIP', async () => {
    await expect(importArchive(newLibrary(), strToU8('not a zip at all'))).rejects.toThrow('Couldn’t open that ZIP');
  });

  test('keeps an edit’s original and recipe, and the hand-set order of a collection', async () => {
    const { lib, cat, dog } = await populated();
    const pack = (await lib.collections()).find((c) => c.name === 'Memes')!;
    await lib.applyEdit(dog, {
      bytes: fixture('photo.jpg'),
      recipe: { kind: 'picture', edit: { outline: 0.07, outlineStyle: 'glow' }, mask: { width: 4, height: 4, runs: Uint8Array.from([255, 16]) }, refine: { trim: 1 } },
    });
    await lib.reorderCollection(pack.id, [cat, dog]);

    const restored = newLibrary();
    await importArchive(restored, await exportBackup(lib));
    const [back] = (await restored.list()).filter((s) => s.name === 'dog');
    expect(back.recipe).toMatchObject({ kind: 'picture', edit: { outline: 0.07, outlineStyle: 'glow' }, refine: { trim: 1 } });
    expect(Array.from(back.recipe!.mask!.runs)).toEqual([255, 16]);
    expect((await restored.file(back.id))!.bytes).toEqual(fixture('photo.jpg'));
    expect((await restored.originalOf(back.id))!.bytes).toEqual(fixture('still.png'));
    const memes = (await restored.collections()).find((c) => c.name === 'Memes')!;
    expect((await restored.list({ view: { type: 'collection', id: memes.id } })).map((s) => s.name)).toEqual(['cat', 'dog']);
  });

  test('a moving sticker made still comes back still, with its moving original behind it', async () => {
    const lib = newLibrary();
    const { added } = await lib.add([{ name: 'Party.gif', bytes: fixture('anim.gif') }]);
    await lib.applyEdit(added[0], { bytes: fixture('still.png'), recipe: { kind: 'still', edit: {} } });

    const restored = newLibrary();
    await importArchive(restored, await exportBackup(lib));
    const [back] = await restored.list();
    expect(back).toMatchObject({ name: 'Party', animated: false, recipe: { kind: 'still' } });
    expect((await restored.originalOf(back.id))).toMatchObject({ animated: true, bytes: fixture('anim.gif') });
    await restored.revert(back.id);
    expect((await restored.file(back.id))!.sticker.animated).toBe(true);
  });
});
