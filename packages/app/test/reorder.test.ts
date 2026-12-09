import { describe, expect, it } from 'vitest';
import { move, nearest, sameOrder, scrollSpeed } from '../src/reorder';

describe('move', () => {
  it('moves an item forward and back', () => {
    expect(move(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(move(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('leaves the list alone for a move that goes nowhere', () => {
    const list = ['a', 'b', 'c'];
    expect(move(list, 1, 1)).toEqual(list);
    expect(move(list, -1, 2)).toEqual(list);
    expect(move(list, 0, 3)).toEqual(list);
    expect(move(list, 1, 1)).not.toBe(list);
  });

  it('keeps every item exactly once', () => {
    const list = Array.from({ length: 30 }, (_, i) => `s${i}`);
    for (let from = 0; from < 30; from += 7) for (let to = 0; to < 30; to += 5) expect([...move(list, from, to)].sort()).toEqual([...list].sort());
  });
});

describe('nearest', () => {
  const grid = [
    { x: 50, y: 50 },
    { x: 150, y: 50 },
    { x: 50, y: 150 },
    { x: 150, y: 150 },
  ];

  it('finds the closest tile, even from the gaps between', () => {
    expect(nearest(grid, { x: 60, y: 40 })).toBe(0);
    expect(nearest(grid, { x: 101, y: 51 })).toBe(1);
    expect(nearest(grid, { x: 100, y: 120 })).toBe(2);
    expect(nearest(grid, { x: 999, y: 999 })).toBe(3);
  });

  it('gives -1 when there is nothing to find', () => {
    expect(nearest([], { x: 0, y: 0 })).toBe(-1);
  });
});

describe('scrollSpeed', () => {
  it('does not scroll in the middle of the view', () => {
    expect(scrollSpeed(400, 0, 800)).toBe(0);
  });

  it('scrolls up near the top and down near the bottom, faster at the edge', () => {
    expect(scrollSpeed(60, 0, 800)).toBeLessThan(0);
    expect(scrollSpeed(10, 0, 800)).toBeLessThan(scrollSpeed(60, 0, 800));
    expect(scrollSpeed(740, 0, 800)).toBeGreaterThan(0);
    expect(scrollSpeed(795, 0, 800)).toBeGreaterThan(scrollSpeed(740, 0, 800));
  });

  it('keeps scrolling when the finger is dragged past the edge', () => {
    expect(scrollSpeed(-50, 0, 800)).toBeLessThan(0);
    expect(scrollSpeed(900, 0, 800)).toBeGreaterThan(0);
  });
});

describe('sameOrder', () => {
  it('compares order, not just contents', () => {
    expect(sameOrder(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameOrder(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameOrder(['a'], ['a', 'b'])).toBe(false);
  });
});
