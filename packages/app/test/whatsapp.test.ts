import type { Sticker } from '@stickerkit/core';
import { describe, expect, it } from 'vitest';
import { MAX_PER_PACK, packStamp, planPacks } from '../src/whatsapp';

const sticker = (n: number, animated = false): Sticker =>
  ({ id: `id${n}`, name: `S${n}`, hash: `hash${n}`, mime: 'image/png', ext: 'png', width: 1, height: 1, size: 1, animated, tags: [], favorite: false, createdAt: 0, updatedAt: 0, usedAt: 0, deletedAt: null }) as Sticker;
const many = (n: number) => Array.from({ length: n }, (_, i) => sticker(i));
const collection = { id: 'abc/123', name: 'Cats' };

describe('planning packs', () => {
  it('needs at least three still stickers', () => {
    expect(planPacks(collection, many(2)).tooFew).toBe(true);
    expect(planPacks(collection, many(3))).toMatchObject({ tooFew: false });
    expect(planPacks(collection, many(3)).packs).toHaveLength(1);
  });

  it('puts up to 30 in one pack, named after the collection', () => {
    const plan = planPacks(collection, many(MAX_PER_PACK));
    expect(plan.packs).toHaveLength(1);
    expect(plan.packs[0].name).toBe('Cats');
    expect(plan.packs[0].id).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('splits a bigger collection evenly, never leaving a tiny last pack', () => {
    const plan = planPacks(collection, many(31));
    expect(plan.packs.map((p) => p.stickers.length)).toEqual([16, 15]);
    expect(plan.packs.map((p) => p.name)).toEqual(['Cats 1', 'Cats 2']);
    expect(new Set(plan.packs.map((p) => p.id)).size).toBe(2);
    expect(planPacks(collection, many(61)).packs.every((p) => p.stickers.length <= MAX_PER_PACK && p.stickers.length >= 3)).toBe(true);
  });

  it('leaves animated stickers out and says how many', () => {
    const plan = planPacks(collection, [...many(4), sticker(90, true), sticker(91, true)]);
    expect(plan.animated).toBe(2);
    expect(plan.packs[0].stickers).toHaveLength(4);
  });

  it('keeps every sticker, in order', () => {
    const plan = planPacks(collection, many(45));
    expect(plan.packs.flatMap((p) => p.stickers.map((s) => s.id))).toEqual(many(45).map((s) => s.id));
  });
});

describe('stamps', () => {
  const plan = planPacks(collection, many(5)).packs[0];

  it('stay the same for the same pack', () => {
    expect(packStamp(plan, 'Me')).toBe(packStamp({ ...plan }, 'Me'));
  });

  it('change when a sticker is added, replaced or removed, or the name or publisher changes', () => {
    const base = packStamp(plan, 'Me');
    expect(packStamp({ ...plan, stickers: [...plan.stickers, sticker(99)] }, 'Me')).not.toBe(base);
    expect(packStamp({ ...plan, stickers: plan.stickers.slice(1) }, 'Me')).not.toBe(base);
    expect(packStamp({ ...plan, stickers: [{ ...plan.stickers[0], hash: 'other' }, ...plan.stickers.slice(1)] }, 'Me')).not.toBe(base);
    expect(packStamp({ ...plan, name: 'Dogs' }, 'Me')).not.toBe(base);
    expect(packStamp(plan, 'You')).not.toBe(base);
  });

  // WhatsApp only refetches a pack whose version changed, so a new order or an edited picture has to show as a change.
  it('change when the stickers are put in another order', () => {
    const [first, second, ...rest] = plan.stickers;
    expect(packStamp({ ...plan, stickers: [second, first, ...rest] }, 'Me')).not.toBe(packStamp(plan, 'Me'));
  });

  it('change when a sticker is edited in place, which keeps its id but makes a new picture', () => {
    const edited = plan.stickers.map((s, i) => (i === 2 ? { ...s, hash: 'edited-picture', source: s.hash } : s));
    expect(packStamp({ ...plan, stickers: edited }, 'Me')).not.toBe(packStamp(plan, 'Me'));
  });
});
