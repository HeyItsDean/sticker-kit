import { describe, expect, test } from 'vitest';
import type { Sticker } from '@stickerkit/core';
import { BADGES, buildStats, earned, streakOf } from '../src/journey/achievements';
import { emitJourney, onJourney } from '../src/journey/events';
import { flagOf, placeName } from '../src/journey/places';
import { applyEvent, EMPTY_STATE, parseState } from '../src/journey/store';
import { arc, countryAt, countryPath, project, unpack } from '../src/journey/world';
import raw from '../src/journey/world.json';

const world = unpack(raw as never);
const sticker = (extra: Partial<Sticker> = {}) => ({ id: Math.random().toString(), deletedAt: null, ...extra }) as Sticker;
const NOON = Date.UTC(2026, 11, 12, 12);

describe('journey settings', () => {
  test('journeys start off, and cannot be on without a country', () => {
    expect(parseState(null).on).toBe(false);
    expect(parseState({ on: true }).on).toBe(false);
    expect(parseState({ on: true, place: 'CA' })).toMatchObject({ on: true, place: 'CA' });
    expect(parseState({ place: 'Canada', mine: ['nope', 'a41f09c2e7b3'], counters: { shared: -4 } })).toMatchObject({ place: '', mine: ['a41f09c2e7b3'], counters: { shared: 0 } });
  });

  test('events count up and mark the day once', () => {
    const one = applyEvent(EMPTY_STATE, { type: 'shared', count: 3 }, NOON);
    const two = applyEvent(one, { type: 'pack-opened', count: 1 }, NOON + 1000);
    expect(two.counters).toMatchObject({ shared: 3, packs: 1 });
    expect(two.days).toEqual(['2026-12-12']);
  });

  test('the event bus passes events on, ignores empty ones, and hears the pack-opened window event', () => {
    const heard: string[] = [];
    const off = onJourney((e) => heard.push(`${e.type}:${e.count}`));
    emitJourney({ type: 'added', count: 2 });
    emitJourney({ type: 'added', count: 0 });
    off();
    emitJourney({ type: 'added', count: 5 });
    expect(heard).toEqual(['added:2']);
  });
});

describe('badges', () => {
  test('streaks count days in a row up to today or yesterday', () => {
    expect(streakOf(['2026-12-10', '2026-12-11', '2026-12-12'], '2026-12-12')).toEqual({ streak: 3, best: 3 });
    expect(streakOf(['2026-12-10', '2026-12-11'], '2026-12-12').streak).toBe(2);
    expect(streakOf(['2026-12-01', '2026-12-02'], '2026-12-12')).toEqual({ streak: 0, best: 2 });
    expect(streakOf([], '2026-12-12')).toEqual({ streak: 0, best: 0 });
  });

  test('stats and badges come from the library and the counters', () => {
    const stickers = [
      sticker({ journey: [{ id: 'a00000000001', kind: 'made', day: 1, place: 'CA' }, { id: 'a00000000002', kind: 'received', day: 2, place: 'JP' }, { id: 'a00000000003', kind: 'received', day: 3, place: 'BR' }] }),
      sticker({ recipe: { kind: 'picture', edit: {} } }),
      sticker({ deletedAt: 5 }),
    ];
    const state = { ...EMPTY_STATE, on: true, place: 'NZ', counters: { ...EMPTY_STATE.counters, shared: 1 } };
    const stats = buildStats(stickers, 3, state, NOON);
    expect(stats).toMatchObject({ stickers: 2, made: 1, collections: 3, shared: 1, countries: 4, trail: 3 });
    const ids = earned(stats).map((b) => b.id);
    expect(ids).toEqual(expect.arrayContaining(['first', 'maker', 'curator', 'share1', 'passport', 'long-way']));
    expect(ids).not.toContain('pack1');
    expect(new Set(BADGES.map((b) => b.id)).size).toBe(BADGES.length);
  });

  test('an empty library earns nothing', () => {
    expect(earned(buildStats([], 0, EMPTY_STATE, NOON))).toEqual([]);
  });
});

describe('the map', () => {
  test('country shapes unpack, and small places still have a spot', () => {
    expect(world.countries.length).toBeGreaterThan(150);
    expect(world.byCode.get('CA')!.rings.length).toBeGreaterThan(1);
    expect(world.centre('SG')).toBeDefined();
    expect(world.centre('ZZ')).toBeUndefined();
  });

  test('a position becomes only a country', () => {
    expect(countryAt(world, -79.4, 43.65)).toBe('CA');
    expect(countryAt(world, 139.7, 35.7)).toBe('JP');
    expect(countryAt(world, 2.35, 48.85)).toBe('FR');
    expect(countryAt(world, 14.4, 35.9)).toBe('MT');
  });

  test('the globe hides the far side', () => {
    expect(project(0, 0, { lon: 0, lat: 0 })).toMatchObject({ x: 0, y: -0, front: true });
    expect(project(180, 0, { lon: 0, lat: 0 }).front).toBe(false);
    expect(countryPath(world.byCode.get('AU')!, { lon: -100, lat: 0 })).toBe('');
    expect(countryPath(world.byCode.get('AU')!, { lon: 135, lat: -25 })).toMatch(/^M/);
  });

  test('a path between two places runs along the shortest way', () => {
    const line = arc([0, 0], [90, 0], 4);
    expect(line).toHaveLength(5);
    expect(line[2]![0]).toBeCloseTo(45);
    expect(arc([10, 10], [10, 10])).toHaveLength(1);
  });

  test('names and flags', () => {
    expect(flagOf('CA')).toBe('🇨🇦');
    expect(flagOf('nope')).toBe('🌍');
    expect(placeName('JP').length).toBeGreaterThan(1);
  });
});
