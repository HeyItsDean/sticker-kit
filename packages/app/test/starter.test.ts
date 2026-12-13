import { describe, expect, test } from 'vitest';
import { BADGES } from '../src/journey/achievements';
import { dueItems, lockedCount, parseStarter, STARTER_ITEMS } from '../src/starter/catalog';
import { starterSvg } from '../src/starter/art';

describe('starter pack', () => {
  test('ids are unique and every unlock is a real badge', () => {
    const ids = STARTER_ITEMS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    const badges = new Set(BADGES.map((b) => b.id));
    for (const item of STARTER_ITEMS) expect(item.unlock === 'base' || badges.has(item.unlock)).toBe(true);
  });

  test('the welcome pack has stickers, emoticons and animations', () => {
    const base = dueItems([], []);
    expect(new Set(base.map((i) => i.kind))).toEqual(new Set(['stickers', 'gifs', 'emoticons']));
    expect(base.every((i) => i.unlock === 'base')).toBe(true);
  });

  test('a badge unlocks its items once, and handed-over items are not offered again', () => {
    const first = dueItems([], ['maker']);
    const maker = first.filter((i) => i.unlock === 'maker');
    expect(maker.length).toBeGreaterThan(0);
    const next = dueItems(first.map((i) => i.id), ['maker']);
    expect(next).toEqual([]);
    expect(dueItems(first.map((i) => i.id), ['maker', 'share1']).every((i) => i.unlock === 'share1')).toBe(true);
  });

  test('a reset offers everything earned again', () => {
    expect(dueItems([], ['maker']).length).toBe(dueItems([], []).length + STARTER_ITEMS.filter((i) => i.unlock === 'maker').length);
  });

  test('locked count falls as badges are earned', () => {
    expect(lockedCount(['maker'])).toBeLessThan(lockedCount([]));
  });

  test('saved state ignores junk and unknown ids', () => {
    expect(parseStarter({ delivered: ['heart', 'nope', 3] }).delivered).toEqual(['heart']);
    expect(parseStarter('x').delivered).toEqual([]);
  });

  test('every drawn item is a well-formed SVG and animations change between frames', () => {
    for (const item of STARTER_ITEMS.filter((i) => i.kind !== 'emoticons')) {
      const svg = starterSvg(item.id, 0.3);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
      expect(svg).not.toContain('NaN');
    }
    for (const item of STARTER_ITEMS.filter((i) => i.kind === 'gifs')) expect(starterSvg(item.id, 0.1)).not.toBe(starterSvg(item.id, 0.35));
  });
});
