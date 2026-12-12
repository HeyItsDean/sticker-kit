import { describe, expect, test } from 'vitest';
import { VIEW_MODES, VIEW_MODE_INFO, densityClass, isList } from '../src/viewMode';

describe('view modes', () => {
  test('every mode is described, gallery first and as before', () => {
    expect(VIEW_MODES[0]).toBe('grid');
    for (const mode of VIEW_MODES) expect(VIEW_MODE_INFO[mode].label).toBeTruthy();
  });
  test('earlier saved choices (grid, list) are still valid', () => {
    expect(VIEW_MODES).toContain('grid');
    expect(VIEW_MODES).toContain('list');
  });
  test('only the squeezed grids get a size class', () => {
    expect(densityClass('grid')).toBe('');
    expect(densityClass('list')).toBe('');
    expect(densityClass('tiny')).toBe('is-tiny');
    expect(isList('list')).toBe(true);
    expect(isList('dense')).toBe(false);
  });
});
