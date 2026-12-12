import { describe, expect, test } from 'vitest';
import type { Sticker } from '@stickerkit/core';
import { MAX_CARDS, PACK_OPENED, buildPack, emitPackOpened, onPackOpened, packOpenedDetail, rank, rarityOf } from '../src/packs/opening';

let n = 0;
const sticker = (over: Partial<Sticker> = {}): Sticker => ({
  id: `s${n++}`,
  name: 'x',
  hash: 'ff'.repeat(32),
  mime: 'image/png',
  ext: 'png',
  width: 10,
  height: 10,
  size: 1,
  animated: false,
  tags: [],
  favorite: false,
  createdAt: 0,
  updatedAt: 0,
  usedAt: 0,
  deletedAt: null,
  ...over,
});

describe('rarity', () => {
  test('is decided by what the sticker is, so it never changes', () => {
    const s = sticker({ animated: true, hasAudio: true });
    expect(rarityOf(s)).toBe(rarityOf({ ...s }));
  });

  test('a plain still is common; moving, sound and a lucky fingerprint climb', () => {
    expect(rarityOf(sticker())).toBe('common');
    expect(rarityOf(sticker({ animated: true }))).toBe('uncommon');
    expect(rarityOf(sticker({ animated: true, hasAudio: true }))).toBe('rare');
    expect(rarityOf(sticker({ animated: true, hasAudio: true, hash: '00' + 'ff'.repeat(31) }))).toBe('legendary');
  });

  test('a made-by name or emoji counts', () => {
    expect(rarityOf(sticker({ author: 'Dean', recipe: {} as never }))).toBe('uncommon');
  });
});

describe('building a pack', () => {
  test('deals the rarest card last', () => {
    const pack = buildPack([sticker({ animated: true, hasAudio: true }), sticker(), sticker({ animated: true })], 'sync');
    const ranks = pack.cards.map((c) => rank(c.rarity));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(pack.best).toBe('rare');
    expect(pack.cards.at(-1)!.rarity).toBe('rare');
  });

  test('a big pack turns over the best cards and counts the rest', () => {
    const many = Array.from({ length: MAX_CARDS + 5 }, (_, i) => sticker(i < 2 ? { animated: true, hasAudio: true } : {}));
    const pack = buildPack(many, 'bundle');
    expect(pack.cards).toHaveLength(MAX_CARDS);
    expect(pack.more).toBe(5);
    expect(pack.stickers).toHaveLength(MAX_CARDS + 5);
    expect(pack.cards.slice(-2).every((c) => c.rarity === 'rare')).toBe(true);
  });

  test('an empty pack has no cards', () => {
    expect(buildPack([], 'sync').cards).toEqual([]);
  });
});

describe('the pack-opened event', () => {
  test('carries source, counts and ids, and can be unsubscribed', () => {
    const target = new EventTarget();
    const heard: unknown[] = [];
    const stop = onPackOpened((d) => heard.push(d), target);
    const pack = buildPack([sticker({ animated: true }), sticker()], 'send');
    emitPackOpened(packOpenedDetail(pack, true), target);
    stop();
    emitPackOpened(packOpenedDetail(pack, true), target);
    expect(heard).toEqual([{ source: 'send', stickers: 2, animated: 1, best: 'uncommon', ids: pack.stickers.map((s) => s.id), shown: true }]);
    expect(PACK_OPENED).toBe('stickerkit:pack-opened');
  });
});
