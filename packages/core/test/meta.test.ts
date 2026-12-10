import 'fake-indexeddb/auto';
import { Dexie } from 'dexie';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { exportBackup, importArchive } from '../src/backup';
import { Library } from '../src/library';
import { cleanMeta, parseEmoji } from '../src/meta';
import { BundleError, parseBundleManifest, type BundleManifest } from '../src/pack';
import { PROTOCOL, applyRecords, exportRecords, type Message, type Transport, runSync } from '../src/sync';
import { fixture } from './helpers';

let n = 0;
let clock = 10_000;
const newLib = () => new Library({ name: `meta-${++n}`, now: () => ++clock });

describe('emoji and metadata cleaning', () => {
  test('keeps emoji only, no repeats, at most three', () => {
    expect(parseEmoji('hi 😂 there 😂 🎉 ❤️ 👍')).toEqual(['😂', '🎉', '❤️']);
    expect(parseEmoji('1️⃣ 🇳🇿 👩‍💻')).toEqual(['1️⃣', '🇳🇿', '👩‍💻']);
    expect(parseEmoji('abc 123')).toEqual([]);
  });

  test('drops anything invalid from outside', () => {
    expect(cleanMeta({ emoji: ['😂', 'x'], alt: '  a  cat \n', author: 5, license: 'gpl', sourceUrl: 'https://x.test' })).toEqual({ emoji: ['😂'], alt: 'a cat', sourceUrl: 'https://x.test' });
    expect(cleanMeta(null)).toEqual({});
    expect(cleanMeta({ license: 'cc-by-sa', author: 'Dee' })).toEqual({ license: 'cc-by-sa', author: 'Dee' });
  });
});

describe('editing metadata', () => {
  test('sets, changes and clears fields, and finds stickers by them', async () => {
    const lib = newLib();
    const [id] = (await lib.add([{ name: 'cat.png', bytes: fixture('still.png') }])).added;
    await lib.setMeta(id, { emoji: ['🐱'], alt: 'A grey cat waving', author: 'Dee', license: 'cc-by', sourceUrl: 'https://example.test/cat' });
    const got = (await lib.file(id))!.sticker;
    expect(got).toMatchObject({ emoji: ['🐱'], alt: 'A grey cat waving', author: 'Dee', license: 'cc-by', sourceUrl: 'https://example.test/cat' });
    expect((await lib.list({ text: 'waving' })).map((s) => s.id)).toEqual([id]);
    expect((await lib.list({ text: 'dee' })).map((s) => s.id)).toEqual([id]);
    await lib.setMeta(id, { alt: '', license: '', emoji: [] });
    const after = (await lib.file(id))!.sticker;
    expect(after.alt).toBeUndefined();
    expect(after.license).toBeUndefined();
    expect(after.emoji).toBeUndefined();
    expect(after.author).toBe('Dee');
  });
});

test('a library from before metadata opens with every sticker intact', async () => {
  const name = 'meta-before-v3';
  const old = new Dexie(name);
  old.version(1).stores({ stickers: 'id, &hash', collections: 'id', memberships: '[collectionId+stickerId], collectionId, stickerId', blobs: 'hash', thumbs: 'hash' });
  old.version(2).stores({ stickers: 'id, hash' });
  await old.table('stickers').add({ id: 'a', name: 'Old', hash: 'h1', mime: 'image/png', ext: 'png', width: 1, height: 1, size: 1, animated: false, tags: ['x'], favorite: false, createdAt: 1, updatedAt: 1, usedAt: 0, deletedAt: null });
  old.close();
  const lib = new Library({ name, now: () => ++clock });
  const [sticker] = await lib.list();
  expect(sticker).toMatchObject({ name: 'Old', tags: ['x'] });
  await lib.setMeta('a', { emoji: ['🙂'] });
  expect((await lib.db.stickers.get('a'))!.emoji).toEqual(['🙂']);
});

describe('metadata in sync', () => {
  function link(): [Transport, Transport] {
    const queues: [Message[], Message[]] = [[], []];
    const waiting: [((m: Message) => void)[], ((m: Message) => void)[]] = [[], []];
    const end = (me: 0 | 1): Transport => ({
      async send(m) {
        const peer = (1 - me) as 0 | 1;
        const next = waiting[peer].shift();
        if (next) next(m);
        else queues[peer].push(m);
      },
      receive() {
        const m = queues[me].shift();
        return m ? Promise.resolve(m) : new Promise((resolve) => waiting[me].push(resolve));
      },
    });
    return [end(0), end(1)];
  }
  const run = (a: Library, b: Library) => {
    const [ta, tb] = link();
    return Promise.all([runSync(a, ta, () => Date.now()), runSync(b, tb, () => Date.now())]);
  };

  test('travels with the sticker and a later edit wins on both sides', async () => {
    const a = newLib();
    const b = newLib();
    const [id] = (await a.add([{ name: 'cat.png', bytes: fixture('still.png') }])).added;
    await a.setMeta(id, { emoji: ['🐱'], author: 'Dee', license: 'cc0' });
    await run(a, b);
    expect((await b.file(id))!.sticker).toMatchObject({ emoji: ['🐱'], author: 'Dee', license: 'cc0' });
    await b.setMeta(id, { author: 'Dee R', alt: 'Cat' });
    await run(a, b);
    expect((await a.file(id))!.sticker).toMatchObject({ emoji: ['🐱'], author: 'Dee R', alt: 'Cat' });
  });

  test('the protocol is unchanged, so an older device still syncs', () => {
    expect(PROTOCOL).toBe(2);
  });

  test('a record from an older device (no metadata fields) is accepted as it is', async () => {
    const a = newLib();
    const [id] = (await a.add([{ name: 'cat.png', bytes: fixture('still.png') }])).added;
    const records = await exportRecords(a, { stickers: [id], collections: [], memberships: [] });
    // Strip as an old device would, and make it newer.
    const old = { ...records.stickers[0], updatedAt: records.stickers[0].updatedAt + 5 };
    const b = newLib();
    await applyRecords(b, { stickers: [old], collections: [], memberships: [] });
    expect((await b.db.stickers.get(id))!.name).toBe('cat');
    expect((await b.db.stickers.get(id))!.emoji).toBeUndefined();
  });

  test('odd metadata from the other side is dropped, not stored', async () => {
    const a = newLib();
    const [id] = (await a.add([{ name: 'cat.png', bytes: fixture('still.png') }])).added;
    const records = await exportRecords(a, { stickers: [id], collections: [], memberships: [] });
    const bad = { ...records.stickers[0], emoji: 'nope', author: 42, license: 'wtfpl', alt: 'ok' } as any;
    const b = newLib();
    await applyRecords(b, { stickers: [bad], collections: [], memberships: [] });
    const got = (await b.db.stickers.get(id))!;
    expect(got.alt).toBe('ok');
    expect(got.emoji).toBeUndefined();
    expect(got.author).toBeUndefined();
    expect(got.license).toBeUndefined();
  });

  test('two copies of the same picture made apart keep the words either one had', async () => {
    const a = newLib();
    const b = newLib();
    const [ida] = (await a.add([{ name: 'cat.png', bytes: fixture('still.png') }])).added;
    const [idb] = (await b.add([{ name: 'cat.png', bytes: fixture('still.png') }])).added;
    await a.setMeta(ida, { author: 'Dee' });
    await b.setMeta(idb, { emoji: ['🐱'] });
    await run(a, b);
    for (const lib of [a, b]) {
      const live = await lib.list();
      expect(live).toHaveLength(1);
      expect(live[0]).toMatchObject({ author: 'Dee', emoji: ['🐱'] });
    }
  });
});

describe('metadata in backups', () => {
  test('comes back with the sticker, and a sticker already there only gains what it lacked', async () => {
    const a = newLib();
    const [id] = (await a.add([{ name: 'cat.png', bytes: fixture('still.png') }])).added;
    await a.setMeta(id, { emoji: ['🐱'], alt: 'Cat', author: 'Dee', license: 'cc-by-nc' });
    const zip = await exportBackup(a);
    const fresh = newLib();
    await importArchive(fresh, zip);
    expect((await fresh.list())[0]).toMatchObject({ emoji: ['🐱'], alt: 'Cat', author: 'Dee', license: 'cc-by-nc' });

    const local = newLib();
    const [lid] = (await local.add([{ name: 'cat.png', bytes: fixture('still.png') }])).added;
    await local.setMeta(lid, { author: 'Me' });
    await importArchive(local, zip);
    expect((await local.list())[0]).toMatchObject({ author: 'Me', alt: 'Cat', license: 'cc-by-nc' });
  });
});

describe('importing a pack bundle', () => {
  const manifest = (over: Partial<BundleManifest> = {}): BundleManifest => ({
    schema_version: 1,
    id: 'p',
    version: '1.0.0',
    title: 'Cats',
    author: 'Dee',
    license: 'CC-BY-4.0',
    language: 'en',
    stickers: [
      { id: 's1', title: 'Wave', description: 'A cat waving', tags: ['cat'], emoji: ['🐱'], animated: false, duration_ms: 0, source: 'https://x.test', poster: 'posters/01.png', exports: { whatsapp: 'whatsapp/01-wave.webp' }, file: 'master/01-wave.png', author: 'Kim' },
      { id: 's2', title: 'Dance', description: '', tags: [], emoji: [], animated: true, duration_ms: 500, source: '', poster: 'posters/02.png', exports: { telegram: 'telegram/02-dance.gif' } },
    ],
    ...over,
  });
  const zipOf = (m: unknown, files: Record<string, Uint8Array>) => zipSync({ 'manifest.json': strToU8(JSON.stringify(m)), ...files });

  test('reads metadata and the collection, falls back to a platform file, and takes the pack licence', async () => {
    const lib = newLib();
    const zip = zipOf(manifest(), { 'master/01-wave.png': fixture('still.png'), 'telegram/02-dance.gif': fixture('anim.gif'), 'posters/01.png': fixture('still.png') });
    const report = await importArchive(lib, zip);
    expect(report.added).toHaveLength(2);
    const list = await lib.list();
    const wave = list.find((s) => s.name === 'Wave')!;
    expect(wave).toMatchObject({ alt: 'A cat waving', emoji: ['🐱'], author: 'Kim', license: 'cc-by', sourceUrl: 'https://x.test', tags: ['cat'] });
    expect(list.find((s) => s.name === 'Dance')).toMatchObject({ animated: true, license: 'cc-by' });
    const [cats] = (await lib.collections()).filter((c) => c.name === 'Cats');
    expect(cats.count).toBe(2);
    expect((await lib.list({ view: { type: 'collection', id: cats.id } })).map((s) => s.name)).toEqual(['Wave', 'Dance']);
    // Importing again adds nothing.
    expect((await importArchive(lib, zip)).added).toHaveLength(0);
  });

  test('a missing file is reported, not fatal; paths cannot escape the zip', async () => {
    const lib = newLib();
    const m = manifest({ stickers: [{ ...manifest().stickers[0], file: '../../etc/passwd', exports: {} }, manifest().stickers[1]] });
    const report = await importArchive(lib, zipOf(m, { 'telegram/02-dance.gif': fixture('anim.gif') }));
    expect(report.skipped.map((s) => s.name)).toEqual(['Wave']);
    expect(report.added).toHaveLength(1);
  });

  test('refuses a newer schema and damaged manifests plainly; other manifest.json files are plain images', async () => {
    expect(() => parseBundleManifest(strToU8('{"schema_version":99,"title":"x","stickers":[]}'))).toThrow(/newer/);
    expect(() => parseBundleManifest(strToU8('nope'))).toThrow(BundleError);
    expect(() => parseBundleManifest(strToU8('{"hello":1}'))).toThrow(/isn’t a sticker pack/);
    const lib = newLib();
    // A web-app manifest.json is not a bundle: its images still import as a plain ZIP.
    const report = await importArchive(lib, zipSync({ 'manifest.json': strToU8('{"name":"app"}'), 'cat.png': fixture('still.png') }));
    expect(report.added).toHaveLength(1);
  });

  test('a plain zip of images imports, folders become collections', async () => {
    const lib = newLib();
    const report = await importArchive(lib, zipSync({ 'Pets/cat.png': fixture('still.png'), 'Pets/dog.gif': fixture('anim.gif') }));
    expect(report.added).toHaveLength(2);
    expect((await lib.collections()).find((c) => c.name === 'Pets')?.count).toBe(2);
  });
});
