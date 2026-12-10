import 'fake-indexeddb/auto';
import { Library, type Sticker } from '@stickerkit/core';
import { importArchive } from '@stickerkit/core';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { fixture } from '../../core/test/helpers';
import type { Made } from '../src/platforms/export';
import { platformById, PLATFORMS, type Platform } from '../src/platforms/profiles';
import { buildPack, packLicense, type PackItem, type Pictures } from '../src/packs/build';
import { checkPack, splitEven } from '../src/packs/check';

let n = 0;
let clock = 1000;
const newLib = () => new Library({ name: `pack-${++n}`, now: () => ++clock });
const pictures: Pictures = { poster: async () => fixture('still.png'), tray: async () => new Uint8Array([1, 2, 3]) };
const platform = (id: string): Platform => platformById(id)!;

const madeFrom = (bytes: Uint8Array, ext: string): Made => ({ platform: platform('whatsapp'), level: 'pass', bytes, mime: '', ext, report: null, note: '', untouched: true });

async function library(count: number) {
  const lib = newLib();
  const added: string[] = [];
  for (let i = 0; i < count; i++) {
    // Same picture, so the names and a tag tell them apart: add a distinct file each time by cycling fixtures.
    const files = ['still.png', 'still.webp', 'still.gif', 'photo.jpg'];
    const report = await lib.add([{ name: `S${i}.${files[i % files.length].split('.')[1]}`, bytes: fixture(files[i % files.length]) }]);
    added.push(...report.added);
  }
  return { lib, ids: added };
}

async function itemsOf(lib: Library, ids: string[], platforms: string[]): Promise<PackItem[]> {
  return Promise.all(
    ids.map(async (id) => {
      const { sticker, bytes } = (await lib.file(id))!;
      return { sticker, file: bytes, made: new Map(platforms.map((p) => [p, madeFrom(bytes, sticker.ext === 'jpg' ? 'png' : sticker.ext)])) };
    }),
  );
}

describe('pack checklist', () => {
  const sticker = (i: number, over: Partial<Sticker> = {}) => ({ id: `s${i}`, name: `S${i}`, animated: false, tags: [], ...over }) as Sticker;

  it('splits evenly and never leaves a tiny pack', () => {
    expect(splitEven([...Array(31).keys()], 30).map((p) => p.length)).toEqual([16, 15]);
    expect(splitEven([], 30)).toEqual([]);
  });

  it('counts packs, warns about too few, missing emoji, licence and author', () => {
    const two = [sticker(1), sticker(2)];
    const items = checkPack(two, [platform('whatsapp')], { author: '' });
    const text = items.map((i) => i.text).join('\n');
    expect(text).toMatch(/WhatsApp still: 2 stickers, WhatsApp packs need at least 3/);
    expect(text).toMatch(/2 stickers have no emoji. WhatsApp wants one, so 🙂/);
    expect(text).toMatch(/no licence/);
    expect(text).toMatch(/No author/);
  });

  it('is clean for a complete pack, and splits WhatsApp still from moving', () => {
    const full = Array.from({ length: 35 }, (_, i) => sticker(i, { emoji: ['😂'], license: 'cc0' }));
    const items = checkPack(full, [platform('whatsapp'), platform('signal')], { author: 'Dee' });
    expect(items.every((i) => i.level === 'pass')).toBe(true);
    expect(items.map((i) => i.text).join('\n')).toMatch(/WhatsApp still: 35 stickers, split into 2 packs/);
    const mixed = [...full.slice(0, 4), sticker(90, { animated: true }), sticker(91, { animated: true }), sticker(92, { animated: true })].map((s) => ({ ...s, emoji: ['😂'], license: 'cc0' as const }));
    const text = checkPack(mixed, [platform('whatsapp')], { author: 'Dee' }).map((i) => i.text).join('\n');
    expect(text).toMatch(/WhatsApp still: 4 stickers, one pack/);
    expect(text).toMatch(/WhatsApp moving: 3 stickers, one pack/);
  });

  it('reports a platform that takes none of them', () => {
    const items = checkPack([sticker(1, { animated: true })], [platform('whatsapp-tray')], { author: 'x' });
    expect(items[0]).toMatchObject({ level: 'fail' });
  });

  it('knows the pack licence', () => {
    expect(packLicense([sticker(1, { license: 'cc0' }), sticker(2, { license: 'cc0' })])).toBe('CC0-1.0');
    expect(packLicense([sticker(1, { license: 'cc0' }), sticker(2, { license: 'cc-by' })])).toBe('MIXED');
    expect(packLicense([sticker(1), sticker(2)])).toBe('');
  });
});

describe('building a pack bundle', () => {
  it('makes the folders, manifest, licence, posters and per-platform pack files', async () => {
    const { lib, ids } = await library(4);
    for (const [i, id] of ids.entries()) await lib.setMeta(id, { emoji: i === 0 ? [] : ['😂', '🎉'], alt: `Pic ${i}`, author: 'Dee', license: 'cc-by', sourceUrl: 'https://x.test' });
    const ps = ['whatsapp', 'signal', 'telegram', 'discord'].map(platform);
    const result = await buildPack({ id: 'sk-test', title: 'Cats', author: 'Dee', language: 'en' }, await itemsOf(lib, ids, ps.map((p) => p.id)), ps, pictures);
    const files = unzipSync(result.bytes);
    const names = Object.keys(files);
    expect(names).toEqual(expect.arrayContaining(['manifest.json', 'license.txt', 'README.txt', 'whatsapp/contents.json', 'whatsapp/tray.png', 'signal/pack.json', 'telegram/stickers.json', 'discord/HOW-TO-IMPORT.txt', 'whatsapp/HOW-TO-IMPORT.txt']));
    expect(names.filter((x) => x.startsWith('posters/'))).toHaveLength(4);
    expect(names.filter((x) => x.startsWith('master/'))).toHaveLength(4);

    const manifest = JSON.parse(strFromU8(files['manifest.json']));
    expect(manifest).toMatchObject({ schema_version: 1, id: 'sk-test', title: 'Cats', author: 'Dee', license: 'CC-BY-4.0', language: 'en' });
    expect(manifest.stickers).toHaveLength(4);
    expect(manifest.stickers[1]).toMatchObject({ title: 'S1', description: 'Pic 1', emoji: ['😂', '🎉'], animated: false, duration_ms: 0, source: 'https://x.test' });
    for (const s of manifest.stickers) {
      expect(files[s.poster]).toBeTruthy();
      for (const path of Object.values(s.exports) as string[]) expect(files[path]).toBeTruthy();
      expect(Object.keys(s.exports).sort()).toEqual(['discord', 'signal', 'telegram', 'whatsapp']);
    }

    const wa = JSON.parse(strFromU8(files['whatsapp/contents.json'])).sticker_packs[0];
    expect(wa).toMatchObject({ name: 'Cats', publisher: 'Dee', tray_image_file: 'tray.png', animated_sticker_pack: false });
    expect(wa.stickers[0].emojis).toEqual(['🙂']);
    expect(wa.stickers[1].emojis).toEqual(['😂', '🎉']);
    for (const st of wa.stickers) expect(files[`whatsapp/${st.image_file}`]).toBeTruthy();

    const signal = JSON.parse(strFromU8(files['signal/pack.json']));
    expect(signal.stickers.map((s: any) => s.emoji)).toEqual(['🙂', '😂', '😂', '😂']);
    expect(signal.cover).toBe(signal.stickers[0].file);
    const telegram = JSON.parse(strFromU8(files['telegram/stickers.json']));
    expect(telegram.stickers[1].emoji_list).toEqual(['😂', '🎉']);
    expect(strFromU8(files['license.txt'])).toMatch(/by Dee · CC BY/);
  });

  it('splits WhatsApp still and moving, and 31 stickers into two packs, and skips a pack that is too small', async () => {
    const { lib, ids } = await library(2);
    const gif = (await lib.add([{ name: 'Moving.gif', bytes: fixture('anim.gif') }])).added;
    const ps = [platform('whatsapp')];
    const small = await buildPack({ id: 'p', title: 'T', author: '', language: 'en' }, await itemsOf(lib, [...ids, ...gif], ['whatsapp']), ps, pictures);
    expect(Object.keys(unzipSync(small.bytes)).some((p) => p.endsWith('contents.json'))).toBe(false);
    expect(small.notes.join('\n')).toMatch(/only 2 stickers, it needs 3/);

    // 31 copies of the same sticker with distinct ids.
    const base = (await itemsOf(lib, [ids[0]], ['whatsapp']))[0];
    const many: PackItem[] = Array.from({ length: 31 }, (_, i) => ({ ...base, sticker: { ...base.sticker, id: `x${i}`, name: `N${i}` } }));
    const big = await buildPack({ id: 'p', title: 'T', author: 'A', language: 'en' }, many, ps, pictures);
    const names = Object.keys(unzipSync(big.bytes));
    expect(names.filter((p) => p.endsWith('contents.json')).sort()).toEqual(['whatsapp/part-1/contents.json', 'whatsapp/part-2/contents.json']);
  });

  it('round trips: importing the bundle brings back stickers, metadata, tags and the collection', async () => {
    const { lib, ids } = await library(3);
    await lib.setTags(ids[0], ['funny']);
    await lib.setMeta(ids[0], { emoji: ['😂'], alt: 'Funny', author: 'Dee', license: 'cc-by-sa', sourceUrl: 'https://x.test/1' });
    await lib.setMeta(ids[1], { license: 'proprietary' });
    const ps = [platform('whatsapp'), platform('telegram')];
    const { bytes } = await buildPack({ id: 'rt', title: 'Round', author: 'Dee', language: 'en' }, await itemsOf(lib, ids, ps.map((p) => p.id)), ps, pictures);

    const fresh = newLib();
    const report = await importArchive(fresh, bytes);
    expect(report.added).toHaveLength(3);
    const list = await fresh.list();
    expect(list.map((s) => s.name).sort()).toEqual(['S0', 'S1', 'S2']);
    const s0 = list.find((s) => s.name === 'S0')!;
    expect(s0).toMatchObject({ emoji: ['😂'], alt: 'Funny', author: 'Dee', license: 'cc-by-sa', sourceUrl: 'https://x.test/1', tags: ['funny'] });
    expect(list.find((s) => s.name === 'S1')!.license).toBe('proprietary');
    const round = (await fresh.collections()).find((c) => c.name === 'Round')!;
    expect(round.count).toBe(3);
    // Pictures are byte-for-byte the originals.
    expect(list.map((s) => s.hash).sort()).toEqual((await lib.list()).map((s) => s.hash).sort());
    // Importing the same bundle twice adds nothing new.
    expect((await importArchive(fresh, bytes)).added).toHaveLength(0);
  });

  it('only platforms with real profiles are used', () => {
    expect(PLATFORMS.filter((p) => p.pack).map((p) => p.id).sort()).toEqual(['signal', 'telegram', 'whatsapp']);
  });
});
