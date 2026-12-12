import { describe, expect, it } from 'vitest';
import { gridFor, previewCapacity, scatterPlaces, SCATTER_MAX } from '../src/collectionPreview';

describe('collection preview layouts', () => {
  it('holds as many stickers as the grid has cells', () => {
    expect(previewCapacity('1x1')).toBe(1);
    expect(previewCapacity('2x2')).toBe(4);
    expect(previewCapacity('2x3')).toBe(6);
    expect(previewCapacity('3x3')).toBe(9);
    expect(previewCapacity('scatter')).toBe(SCATTER_MAX);
  });

  it('shrinks a grid for a short collection so no column or row is empty', () => {
    expect(gridFor('2x2', 4)).toEqual({ cols: 2, rows: 2 });
    expect(gridFor('2x2', 2)).toEqual({ cols: 2, rows: 1 });
    expect(gridFor('2x2', 1)).toEqual({ cols: 1, rows: 1 });
    expect(gridFor('3x3', 5)).toEqual({ cols: 3, rows: 2 });
    expect(gridFor('2x3', 2)).toEqual({ cols: 2, rows: 1 });
    expect(gridFor('1x1', 9)).toEqual({ cols: 1, rows: 1 });
  });

  it('lays a collection out the same way every time, and differently after a shuffle', () => {
    const a = scatterPlaces(8, 'abc:0');
    expect(scatterPlaces(8, 'abc:0')).toEqual(a);
    expect(scatterPlaces(8, 'abc:1')).not.toEqual(a);
    expect(scatterPlaces(8, 'xyz:0')).not.toEqual(a);
  });

  it('keeps every scattered sticker inside the folder and gives each its own spot', () => {
    for (const count of [1, 2, 5, 9, SCATTER_MAX]) {
      const places = scatterPlaces(count, `c:${count}`);
      expect(places).toHaveLength(count);
      for (const p of places) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(100);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(100);
        expect(Math.abs(p.turn)).toBeLessThanOrEqual(22);
      }
      expect(new Set(places.map((p) => `${p.x}/${p.y}`)).size).toBe(count);
    }
    expect(scatterPlaces(0, 'x')).toEqual([]);
  });

  it('gives every scattered sticker the same size and spreads them evenly over the folder', () => {
    for (const count of [2, 3, 5, 7, 9, 12]) {
      for (const seed of ['a', 'b', 'c']) {
        const places = scatterPlaces(count, `${seed}:${count}`);
        expect(new Set(places.map((p) => p.size)).size).toBe(1);
        const size = places[0]!.size;
        // No quarter of the folder is left without a sticker's centre, and none is crowded with most of them.
        const quarters = [0, 0, 0, 0];
        for (const p of places) quarters[(p.x < 50 ? 0 : 1) + (p.y < 50 ? 0 : 2)]!++;
        if (count >= 4) {
          expect(Math.min(...quarters)).toBeGreaterThan(0);
          expect(Math.max(...quarters)).toBeLessThanOrEqual(Math.ceil(count / 2));
        }
        expect(size).toBeLessThanOrEqual(56);
      }
    }
  });
});
