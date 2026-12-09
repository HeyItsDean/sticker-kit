import { describe, expect, it } from 'vitest';
import { NEUTRAL_EDIT } from '../src/edit';
import { isPlain, fromRecipe, normaliseEdit, normaliseRefine, previewSize, resampleMask, toRecipe } from '../src/recipe';

describe('reading a stored edit back', () => {
  it('fills anything missing from the defaults', () => {
    expect(normaliseEdit(undefined)).toEqual(NEUTRAL_EDIT);
    expect(normaliseEdit({ outline: 0.07 })).toEqual({ ...NEUTRAL_EDIT, outline: 0.07 });
  });

  it('keeps a complete edit as it was', () => {
    const edit = { ...NEUTRAL_EDIT, turns: 3 as const, flipH: true, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 }, outline: 0.1, outlineColor: '#ff4fa3', outlineStyle: 'glow' as const, outlineSmooth: false, maxSide: 512, text: { value: 'hi', color: '#111111', size: 0.2, x: 0.3, y: 0.4 } };
    expect(normaliseEdit(JSON.parse(JSON.stringify(edit)))).toEqual(edit);
  });

  it('throws out values that do not make sense', () => {
    const edit = normaliseEdit({ turns: 7, outline: 99, outlineColor: 'red', outlineStyle: 'zigzag', crop: { x: 2, y: -1, w: 5, h: 'x' }, maxSide: -4, text: { value: 5, size: NaN } });
    expect(edit.turns).toBe(0);
    expect(edit.outline).toBe(0.3);
    expect(edit.outlineColor).toBe('#ffffff');
    expect(edit.outlineStyle).toBe('sticker');
    expect(edit.crop.x).toBe(1);
    expect(edit.crop.y).toBe(0);
    expect(edit.crop.x + edit.crop.w).toBeLessThanOrEqual(1.0001);
    expect(edit.maxSide).toBeNull();
    expect(edit.text.value).toBe('');
    expect(edit.text.size).toBe(NEUTRAL_EDIT.text.size);
  });

  it('keeps refine sliders in range', () => {
    expect(normaliseRefine({ trim: 40, soften: -1 })).toEqual({ trim: 6, soften: 0 });
    expect(normaliseRefine(null)).toEqual({ trim: 0, soften: 0 });
  });
});

describe('recipes', () => {
  const size: [number, number] = [8, 6];
  const mask = Uint8ClampedArray.from({ length: 48 }, (_, i) => (i % 8 < 3 ? 0 : 255));

  it('round-trips an edit with a cutout', () => {
    const state = { edit: { ...NEUTRAL_EDIT, outline: 0.04 }, mask, maskSize: size, refine: { trim: 2, soften: 0.5 } };
    const back = fromRecipe(toRecipe(state), size);
    expect(back.edit).toEqual(state.edit);
    expect(Array.from(back.mask!)).toEqual(Array.from(mask));
    expect(back.refine).toEqual(state.refine);
  });

  it('survives being saved as JSON-like data', () => {
    const recipe = toRecipe({ edit: NEUTRAL_EDIT, mask: null, maskSize: size, refine: { trim: 0, soften: 0 } });
    expect(recipe.mask).toBeUndefined();
    expect(fromRecipe(JSON.parse(JSON.stringify(recipe)), size).mask).toBeNull();
  });

  it('gives the plain defaults for no recipe, a GIF recipe or a damaged mask', () => {
    expect(fromRecipe(undefined, size).edit).toEqual(NEUTRAL_EDIT);
    expect(fromRecipe({ kind: 'gif', edit: { speed: 2 } }, size).mask).toBeNull();
    const damaged = fromRecipe({ kind: 'picture', edit: {}, mask: { width: 8, height: 6, runs: Uint8Array.from([255, 200]) } }, size);
    expect(damaged.mask).toBeNull();
  });

  it('knows when nothing is changed', () => {
    expect(isPlain({ edit: NEUTRAL_EDIT, mask: null })).toBe(true);
    expect(isPlain({ edit: NEUTRAL_EDIT, mask })).toBe(false);
    expect(isPlain({ edit: { ...NEUTRAL_EDIT, outline: 0.02 }, mask: null })).toBe(false);
  });
});

describe('masks', () => {
  it('moves a mask to another size', () => {
    const half = resampleMask(Uint8ClampedArray.from([0, 255, 0, 255]), [2, 2], [4, 4]);
    expect(Array.from(half)).toEqual(Array.from({ length: 16 }, (_, i) => (i % 4 < 2 ? 0 : 255)));
  });

  it('leaves a mask alone when the size matches', () => {
    const m = new Uint8ClampedArray(6).fill(255);
    expect(resampleMask(m, [3, 2], [3, 2])).toBe(m);
  });

  it('sizes previews to 1024 on the longest side, never larger than the picture', () => {
    expect(previewSize(4000, 2000)).toEqual([1024, 512]);
    expect(previewSize(300, 200)).toEqual([300, 200]);
  });
});

describe('a still made from a moving picture', () => {
  it('is recorded as such, and reads back like any picture recipe', () => {
    const state = fromRecipe(undefined, [100, 100]);
    const recipe = toRecipe(state, true);
    expect(recipe.kind).toBe('still');
    expect(toRecipe(state).kind).toBe('picture');
    expect(fromRecipe(recipe, [100, 100]).edit).toEqual(state.edit);
    // The bare recipe made when a sticker is first made still also reads as plain defaults.
    expect(fromRecipe({ kind: 'still', edit: {} }, [100, 100]).edit).toEqual(state.edit);
  });
});
