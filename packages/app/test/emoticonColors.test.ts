import { describe, expect, test } from 'vitest';
import { EMOTICON_FILL, EMOTICON_OUTLINE } from '../src/emoticon';
import { THEMES } from '../src/themes';
import { contrast } from '../src/theme';

describe('emoticon colours', () => {
  test('letters stand out from their outline', () => {
    expect(contrast(EMOTICON_FILL, EMOTICON_OUTLINE)).toBeGreaterThanOrEqual(7);
  });

  test('every theme sees either the outline or the letters at strong contrast (AA, 4.5)', () => {
    for (const theme of THEMES) {
      for (const bg of [theme.sheet, theme.panel, theme.sunken]) {
        const best = Math.max(contrast(EMOTICON_OUTLINE, bg), contrast(EMOTICON_FILL, bg));
        expect(best, `${theme.id} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
