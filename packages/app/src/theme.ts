// The colour theme: light, dark or whatever the device uses, plus an accent colour.
// Kept on this device and written onto <html> as data attributes, which styles.css reads.

export const MODES = ['system', 'light', 'dark'] as const;
export type Mode = (typeof MODES)[number];

export const ACCENTS = [
  { id: 'magenta', label: 'Magenta', swatch: '#bd0f6c' },
  { id: 'blue', label: 'Blue', swatch: '#1d5fd1' },
  { id: 'green', label: 'Green', swatch: '#17784a' },
  { id: 'orange', label: 'Orange', swatch: '#b4510a' },
  { id: 'violet', label: 'Violet', swatch: '#6a3fd6' },
] as const;
export type Accent = (typeof ACCENTS)[number]['id'];
export const ACCENT_IDS = ACCENTS.map((a) => a.id) as readonly Accent[];

export const MODE_KEY = 'sticker-kit.theme';
export const ACCENT_KEY = 'sticker-kit.accent';

/** Sets the attributes on the page. "system" and magenta are the defaults, so they leave no attribute. */
export function applyTheme(mode: Mode, accent: Accent, root: HTMLElement = document.documentElement): void {
  if (mode === 'system') delete root.dataset.theme;
  else root.dataset.theme = mode;
  if (accent === 'magenta') delete root.dataset.accent;
  else root.dataset.accent = accent;
}

function stored<T extends string>(storage: Pick<Storage, 'getItem'> | undefined, key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = storage?.getItem(key);
    return allowed.includes(value as T) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Applies the saved choice. Called before the first screen is drawn, so there is no flash of the wrong colours. */
export function applyStoredTheme(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage, root?: HTMLElement): void {
  if (!root && typeof document === 'undefined') return;
  applyTheme(stored(storage, MODE_KEY, MODES, 'system'), stored(storage, ACCENT_KEY, ACCENT_IDS, 'magenta'), root);
}
