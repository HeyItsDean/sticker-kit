import { describe, expect, test } from 'vitest';
import { chipInk, chipReadable } from '../src/emoticon';
import { ACCENT_PRESETS, THEMES } from '../src/themes';
import { contrast, mix, themeVariables } from '../src/theme';

describe('emoticon chip colours', () => {
  test('text reads on the chip (CSS, 4.5+) and the exported chip (7+) in every theme and accent', () => {
    for (const theme of THEMES) {
      for (const accent of ['theme', ...ACCENT_PRESETS.map((p) => p.id), '#ffff00', '#000000']) {
        const v = themeVariables(theme, accent);
        const fill = mix(v['--panel'], v['--cut'], 0.1); // same mix the CSS does
        expect(contrast(v['--ink'], fill), `${theme.id}/${accent} css`).toBeGreaterThanOrEqual(4.5);
        const ink = chipInk(v['--ink'], fill);
        expect(chipReadable({ fill, ink, edge: v['--cut'] }), `${theme.id}/${accent} png`).toBe(true);
      }
    }
  });
});
