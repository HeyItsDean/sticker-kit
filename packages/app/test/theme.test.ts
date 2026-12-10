import { describe, expect, test } from 'vitest';
import { ACCENT_KEY, MODE_KEY, applyStoredTheme, applyTheme } from '../src/theme';

const root = () => ({ dataset: {} as Record<string, string> }) as unknown as HTMLElement;
const store = (values: Record<string, string>) => ({ getItem: (key: string) => values[key] ?? null });

describe('applyTheme', () => {
  test('sets the mode and accent on the page', () => {
    const el = root();
    applyTheme('dark', 'blue', el);
    expect(el.dataset).toEqual({ theme: 'dark', accent: 'blue' });
  });

  test('leaves no attribute for the defaults', () => {
    const el = root();
    applyTheme('dark', 'blue', el);
    applyTheme('system', 'magenta', el);
    expect(el.dataset).toEqual({});
  });
});

describe('applyStoredTheme', () => {
  test('applies what was saved', () => {
    const el = root();
    applyStoredTheme(store({ [MODE_KEY]: 'light', [ACCENT_KEY]: 'green' }), el);
    expect(el.dataset).toEqual({ theme: 'light', accent: 'green' });
  });

  test('ignores unknown or missing values', () => {
    const el = root();
    applyStoredTheme(store({ [MODE_KEY]: 'neon', [ACCENT_KEY]: 'plaid' }), el);
    expect(el.dataset).toEqual({});
    applyStoredTheme(undefined, el);
    expect(el.dataset).toEqual({});
  });
});
