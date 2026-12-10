import { describe, expect, test } from 'vitest';
import { ACCENT_KEY, DARK_KEY, LIGHT_KEY, MODE_KEY, DEFAULT_CHOICE, applyStoredTheme, applyTheme, contrast, ensureContrast, loadChoice, resolveTheme, themeVariables } from '../src/theme';
import { ACCENT_PRESETS, DARK_THEMES, LIGHT_THEMES, THEMES } from '../src/themes';

const root = () => {
  const style: Record<string, string> = {};
  return { dataset: {} as Record<string, string>, style: { setProperty: (k: string, v: string) => (style[k] = v), values: style } } as unknown as HTMLElement & { style: { values: Record<string, string> } };
};
const store = (values: Record<string, string>) => ({ getItem: (key: string) => values[key] ?? null });

describe('themes', () => {
  test('ids are unique and both schemes have several themes', () => {
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    expect(LIGHT_THEMES.length).toBeGreaterThanOrEqual(8);
    expect(DARK_THEMES.length).toBeGreaterThanOrEqual(8);
  });

  test('light themes are lighter than their text and dark ones darker', () => {
    for (const t of THEMES) {
      const light = contrast(t.sheet, '#ffffff') < contrast(t.sheet, '#000000');
      expect(light, t.id).toBe(t.scheme === 'light');
    }
  });

  test.each(THEMES.map((t) => [t.id, t] as const))('%s is readable on every surface, with every accent', (_id, theme) => {
    for (const accent of ['theme', ...ACCENT_PRESETS.map((p) => p.id), '#ffff00', '#000000']) {
      const v = themeVariables(theme, accent);
      for (const surface of ['--sheet', '--panel', '--sunken']) {
        expect(contrast(v['--ink'], v[surface]), `ink on ${surface}`).toBeGreaterThanOrEqual(7);
        for (const token of ['--muted', '--cut', '--danger']) expect(contrast(v[token], v[surface]), `${token} on ${surface} (${accent})`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(v['--on-cut'], v['--cut'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--cut-on-ink'], v['--ink'])).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('ensureContrast', () => {
  test('leaves a colour that already reads', () => {
    expect(ensureContrast('#000000', ['#ffffff'])).toBe('#000000');
  });
  test('darkens on a light background and lightens on a dark one', () => {
    expect(contrast(ensureContrast('#ffff00', ['#ffffff']), '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ensureContrast('#220033', ['#000000']), '#000000')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('resolveTheme', () => {
  const choice = { ...DEFAULT_CHOICE, light: 'paper', dark: 'dracula' };
  test('follows the device in system mode', () => {
    expect(resolveTheme(choice, true).id).toBe('dracula');
    expect(resolveTheme(choice, false).id).toBe('paper');
  });
  test('ignores the device when light or dark is chosen', () => {
    expect(resolveTheme({ ...choice, mode: 'light' }, true).id).toBe('paper');
    expect(resolveTheme({ ...choice, mode: 'dark' }, false).id).toBe('dracula');
  });
});

describe('applyTheme', () => {
  test('writes every token and marks the page', () => {
    const el = root();
    applyTheme({ ...DEFAULT_CHOICE, mode: 'dark', dark: 'nord' }, false, el);
    expect(el.dataset).toMatchObject({ themed: 'nord', scheme: 'dark' });
    for (const token of ['--sheet', '--panel', '--sunken', '--ink', '--muted', '--line', '--cut', '--on-cut', '--cut-on-ink', '--danger', '--lift', '--scrim', '--shadow-1', 'color-scheme']) expect(el.style.values[token], token).toBeTruthy();
  });
});

describe('loadChoice', () => {
  test('reads what was saved', () => {
    expect(loadChoice(store({ [MODE_KEY]: 'dark', [LIGHT_KEY]: 'paper', [DARK_KEY]: 'nord', [ACCENT_KEY]: '#12ab34' }))).toEqual({ mode: 'dark', light: 'paper', dark: 'nord', accent: '#12ab34' });
  });
  test('ignores unknown, mismatched or missing values', () => {
    expect(loadChoice(store({ [MODE_KEY]: 'neon', [LIGHT_KEY]: 'nord', [DARK_KEY]: 'paper', [ACCENT_KEY]: 'plaid' }))).toEqual(DEFAULT_CHOICE);
    expect(loadChoice(undefined)).toEqual(DEFAULT_CHOICE);
  });
  test('keeps choices made with the first picker', () => {
    expect(loadChoice(store({ [MODE_KEY]: 'light', [ACCENT_KEY]: 'green' }))).toEqual({ ...DEFAULT_CHOICE, mode: 'light', accent: 'green' });
    expect(loadChoice(store({ [ACCENT_KEY]: 'magenta' })).accent).toBe('theme');
  });
  test('applyStoredTheme applies it', () => {
    const el = root();
    applyStoredTheme(store({ [MODE_KEY]: 'light', [LIGHT_KEY]: 'gruvbox-light' }), el);
    expect(el.dataset.themed).toBe('gruvbox-light');
  });
});
