// The colour theme: which theme to use in light and in dark, whether to follow the device, and an
// optional accent colour of your own. Kept on this device and written onto <html> as CSS variables,
// so every screen, dialog and toast that reads the tokens in styles.css changes together.

import { ACCENT_PRESETS, DARK_IDS, DEFAULT_DARK, DEFAULT_LIGHT, LIGHT_IDS, findTheme, type Theme } from './themes';

export const MODES = ['system', 'light', 'dark'] as const;
export type Mode = (typeof MODES)[number];

export const MODE_KEY = 'sticker-kit.theme';
export const LIGHT_KEY = 'sticker-kit.theme-light';
export const DARK_KEY = 'sticker-kit.theme-dark';
export const ACCENT_KEY = 'sticker-kit.accent';

/** What the person picked. The accent is "theme" (the theme's own), a preset name or a #rrggbb colour. */
export interface ThemeChoice {
  mode: Mode;
  light: string;
  dark: string;
  accent: string;
}

export const DEFAULT_CHOICE: ThemeChoice = { mode: 'system', light: DEFAULT_LIGHT, dark: DEFAULT_DARK, accent: 'theme' };

// ---- Colour maths -------------------------------------------------------------------------------

type RGB = [number, number, number];

export function parseHex(hex: string): RGB {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as RGB;
}

export function toHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as RGB;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function mix(a: string, b: string, t: number): string {
  const [x, y] = [parseHex(a), parseHex(b)];
  return toHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as RGB);
}

/** Moves a colour toward black or white, as little as it takes, until it reads on every background. */
export function ensureContrast(color: string, backgrounds: string[], min = 4.5): string {
  const passes = (c: string) => backgrounds.every((bg) => contrast(c, bg) >= min);
  if (passes(color)) return color;
  const lightBackgrounds = backgrounds.filter((bg) => luminance(bg) > 0.18).length >= backgrounds.length / 2;
  const target = lightBackgrounds ? '#000000' : '#ffffff';
  for (let t = 0.04; t <= 1; t += 0.04) {
    const next = mix(color, target, t);
    if (passes(next)) return next;
  }
  return target;
}

/** Black or white text, whichever reads better on the colour. */
export function onColor(color: string): string {
  return contrast(color, '#ffffff') >= contrast(color, '#000000') ? '#ffffff' : '#000000';
}

// ---- Choosing and applying ----------------------------------------------------------------------

export function validAccent(value: unknown): value is string {
  return typeof value === 'string' && (value === 'theme' || /^#[0-9a-f]{6}$/i.test(value) || ACCENT_PRESETS.some((p) => p.id === value));
}

/** The theme in use right now. "system" follows the device. */
export function resolveTheme(choice: ThemeChoice, deviceIsDark: boolean): Theme {
  const dark = choice.mode === 'system' ? deviceIsDark : choice.mode === 'dark';
  return dark ? findTheme(choice.dark, 'dark') : findTheme(choice.light, 'light');
}

export function accentColor(theme: Theme, accent: string): string {
  if (/^#[0-9a-f]{6}$/i.test(accent)) return accent.toLowerCase();
  return ACCENT_PRESETS.find((p) => p.id === accent)?.color ?? theme.accent;
}

/** The CSS variables for a theme and accent, with text and accent colours made readable on every surface. */
export function themeVariables(theme: Theme, accent: string = 'theme'): Record<string, string> {
  const surfaces = [theme.sheet, theme.panel, theme.sunken];
  const ink = ensureContrast(theme.ink, surfaces, 7);
  const cut = ensureContrast(accentColor(theme, accent), surfaces, 4.5);
  const dark = theme.scheme === 'dark';
  return {
    '--sheet': theme.sheet,
    '--panel': theme.panel,
    '--sunken': theme.sunken,
    '--ink': ink,
    '--muted': ensureContrast(theme.muted, surfaces, 4.5),
    '--line': theme.line,
    '--cut': cut,
    '--on-cut': onColor(cut),
    // The accent as it reads on the inverted toast, where the ink colour is the background.
    '--cut-on-ink': ensureContrast(cut, [ink], 4.5),
    '--danger': ensureContrast(theme.danger, surfaces, 4.5),
    '--lift': dark ? 'rgb(0 0 0 / 0.5)' : 'rgb(23 26 38 / 0.22)',
    '--scrim': dark ? 'rgb(0 0 0 / 0.55)' : 'rgb(10 12 20 / 0.4)',
    '--shadow-1': dark ? '0 1px 2px rgb(0 0 0 / 0.4), 0 0 0 1px rgb(255 255 255 / 0.04)' : '0 1px 2px rgb(23 26 38 / 0.1), 0 0 0 1px rgb(23 26 38 / 0.04)',
  };
}

type Root = Pick<HTMLElement, 'dataset' | 'style'>;

/** Writes the theme onto the page, and the browser's own colour (address bar, status bar) to match. */
export function applyTheme(choice: ThemeChoice, deviceIsDark: boolean, root: Root = document.documentElement): Theme {
  const theme = resolveTheme(choice, deviceIsDark);
  for (const [name, value] of Object.entries(themeVariables(theme, choice.accent))) root.style.setProperty(name, value);
  root.style.setProperty('color-scheme', theme.scheme);
  root.dataset.themed = theme.id;
  root.dataset.scheme = theme.scheme;
  if (typeof document !== 'undefined' && root === document.documentElement) {
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
      meta.removeAttribute('media');
      meta.content = theme.sheet;
    });
  }
  return theme;
}

// ---- Keeping ------------------------------------------------------------------------------------

type Source = Pick<Storage, 'getItem'> | undefined;

function read(source: Source, key: string): string | null {
  try {
    return source?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function loadChoice(source: Source = globalThis.localStorage): ThemeChoice {
  const mode = read(source, MODE_KEY);
  const light = read(source, LIGHT_KEY);
  const dark = read(source, DARK_KEY);
  const accent = read(source, ACCENT_KEY);
  return {
    mode: MODES.includes(mode as Mode) ? (mode as Mode) : DEFAULT_CHOICE.mode,
    light: LIGHT_IDS.includes(light ?? '') ? light! : DEFAULT_CHOICE.light,
    dark: DARK_IDS.includes(dark ?? '') ? dark! : DEFAULT_CHOICE.dark,
    // The first version of the picker kept "magenta" for the default accent.
    accent: validAccent(accent) ? accent : DEFAULT_CHOICE.accent,
  };
}

export function saveChoice(choice: ThemeChoice, target: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    target.setItem(MODE_KEY, choice.mode);
    target.setItem(LIGHT_KEY, choice.light);
    target.setItem(DARK_KEY, choice.dark);
    target.setItem(ACCENT_KEY, choice.accent);
  } catch {
    // Storage can be blocked. The theme still works until the app closes.
  }
}

export function deviceIsDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Applies the saved choice. Called before the first screen is drawn, so there is no flash of the wrong colours. */
export function applyStoredTheme(source: Source = globalThis.localStorage, root?: Root): void {
  if (!root && typeof document === 'undefined') return;
  applyTheme(loadChoice(source), deviceIsDark(), root);
}
