// The themes on offer. Each one is a small set of colours with a job each, never a colour per screen:
//   sheet   the page behind everything      panel   cards, sheets and bars that sit on it
//   sunken  wells and inputs set into it     ink     main text      muted  quieter text
//   line    borders and dividers             accent  the one colour for actions and highlights
//   danger  errors and delete
// theme.ts turns these into the CSS variables styles.css reads and nudges any colour that would be
// hard to read, so a palette can stay true to its source and the app stays legible.

export interface Theme {
  id: string;
  name: string;
  scheme: 'light' | 'dark';
  /** Where the palette comes from, when it is somebody else's. */
  source?: string;
  sheet: string;
  panel: string;
  sunken: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
  danger: string;
}

export const THEMES: readonly Theme[] = [
  // Light
  { id: 'sticker-light', name: 'Sticker sheet', scheme: 'light', sheet: '#eef0f5', panel: '#ffffff', sunken: '#e6e9f1', ink: '#171a26', muted: '#566077', line: '#d8dce7', accent: '#bd0f6c', danger: '#b3261e' },
  { id: 'paper', name: 'Paper', scheme: 'light', sheet: '#f6f5f2', panel: '#ffffff', sunken: '#ecebe6', ink: '#1c1b19', muted: '#5e5b54', line: '#dcdad2', accent: '#0f6b5c', danger: '#b3261e' },
  { id: 'catppuccin-latte', name: 'Catppuccin Latte', scheme: 'light', source: 'Catppuccin', sheet: '#e6e9ef', panel: '#eff1f5', sunken: '#dce0e8', ink: '#4c4f69', muted: '#5c5f77', line: '#ccd0da', accent: '#8839ef', danger: '#d20f39' },
  { id: 'rose-pine-dawn', name: 'Rosé Pine Dawn', scheme: 'light', source: 'Rosé Pine', sheet: '#faf4ed', panel: '#fffaf3', sunken: '#f2e9e1', ink: '#575279', muted: '#797593', line: '#dfdad9', accent: '#907aa9', danger: '#b4637a' },
  { id: 'solarized-light', name: 'Solarized Light', scheme: 'light', source: 'Solarized', sheet: '#eee8d5', panel: '#fdf6e3', sunken: '#e6dfc8', ink: '#073642', muted: '#586e75', line: '#d6cfb8', accent: '#268bd2', danger: '#dc322f' },
  { id: 'gruvbox-light', name: 'Gruvbox Light', scheme: 'light', source: 'Gruvbox', sheet: '#f2e5bc', panel: '#fbf1c7', sunken: '#ebdbb2', ink: '#3c3836', muted: '#665c54', line: '#d5c4a1', accent: '#af3a03', danger: '#9d0006' },
  { id: 'nord-light', name: 'Nord Light', scheme: 'light', source: 'Nord', sheet: '#e5e9f0', panel: '#eceff4', sunken: '#d8dee9', ink: '#2e3440', muted: '#4c566a', line: '#c5cdda', accent: '#5e81ac', danger: '#bf616a' },
  { id: 'tokyo-day', name: 'Tokyo Night Day', scheme: 'light', source: 'Tokyo Night', sheet: '#d0d5e3', panel: '#e1e2e7', sunken: '#c4c8da', ink: '#343b58', muted: '#4c5a8e', line: '#b4b8cc', accent: '#2e7de9', danger: '#f52a65' },
  { id: 'contrast-light', name: 'High contrast', scheme: 'light', sheet: '#ffffff', panel: '#ffffff', sunken: '#f0f0f0', ink: '#000000', muted: '#3d3d3d', line: '#000000', accent: '#0033a0', danger: '#a00000' },

  // Dark
  { id: 'sticker-dark', name: 'Sticker sheet', scheme: 'dark', sheet: '#1b1e29', panel: '#252938', sunken: '#1f2230', ink: '#f1f2f7', muted: '#aab1c5', line: '#373c50', accent: '#ff62ad', danger: '#ff8a80' },
  { id: 'amoled', name: 'AMOLED black', scheme: 'dark', sheet: '#000000', panel: '#121212', sunken: '#0a0a0a', ink: '#f5f5f5', muted: '#a8a8a8', line: '#2a2a2a', accent: '#ff62ad', danger: '#ff8a80' },
  { id: 'catppuccin-frappe', name: 'Catppuccin Frappé', scheme: 'dark', source: 'Catppuccin', sheet: '#292c3c', panel: '#303446', sunken: '#232634', ink: '#c6d0f5', muted: '#a5adce', line: '#414559', accent: '#ca9ee6', danger: '#e78284' },
  { id: 'catppuccin-macchiato', name: 'Catppuccin Macchiato', scheme: 'dark', source: 'Catppuccin', sheet: '#1e2030', panel: '#24273a', sunken: '#181926', ink: '#cad3f5', muted: '#a5adcb', line: '#363a4f', accent: '#c6a0f6', danger: '#ed8796' },
  { id: 'catppuccin-mocha', name: 'Catppuccin Mocha', scheme: 'dark', source: 'Catppuccin', sheet: '#181825', panel: '#1e1e2e', sunken: '#11111b', ink: '#cdd6f4', muted: '#a6adc8', line: '#313244', accent: '#cba6f7', danger: '#f38ba8' },
  { id: 'dracula', name: 'Dracula', scheme: 'dark', source: 'Dracula', sheet: '#21222c', panel: '#282a36', sunken: '#191a21', ink: '#f8f8f2', muted: '#aab3d6', line: '#44475a', accent: '#bd93f9', danger: '#ff5555' },
  { id: 'nord', name: 'Nord', scheme: 'dark', source: 'Nord', sheet: '#2e3440', panel: '#3b4252', sunken: '#292e39', ink: '#eceff4', muted: '#a9b3c6', line: '#4c566a', accent: '#88c0d0', danger: '#bf616a' },
  { id: 'solarized-dark', name: 'Solarized Dark', scheme: 'dark', source: 'Solarized', sheet: '#002b36', panel: '#073642', sunken: '#00232c', ink: '#eee8d5', muted: '#93a1a1', line: '#1f4a56', accent: '#2aa198', danger: '#dc322f' },
  { id: 'gruvbox-dark', name: 'Gruvbox Dark', scheme: 'dark', source: 'Gruvbox', sheet: '#1d2021', panel: '#282828', sunken: '#181a1b', ink: '#ebdbb2', muted: '#a89984', line: '#504945', accent: '#fe8019', danger: '#fb4934' },
  { id: 'rose-pine', name: 'Rosé Pine', scheme: 'dark', source: 'Rosé Pine', sheet: '#191724', panel: '#1f1d2e', sunken: '#13111d', ink: '#e0def4', muted: '#908caa', line: '#26233a', accent: '#ebbcba', danger: '#eb6f92' },
  { id: 'tokyo-night', name: 'Tokyo Night', scheme: 'dark', source: 'Tokyo Night', sheet: '#16161e', panel: '#1a1b26', sunken: '#101014', ink: '#c0caf5', muted: '#9aa5ce', line: '#292e42', accent: '#7aa2f7', danger: '#f7768e' },
  { id: 'contrast-dark', name: 'High contrast', scheme: 'dark', sheet: '#000000', panel: '#0d0d0d', sunken: '#000000', ink: '#ffffff', muted: '#d0d0d0', line: '#ffffff', accent: '#ffd400', danger: '#ff6b6b' },
];

export const DEFAULT_LIGHT = 'sticker-light';
export const DEFAULT_DARK = 'sticker-dark';

export const LIGHT_THEMES = THEMES.filter((t) => t.scheme === 'light');
export const DARK_THEMES = THEMES.filter((t) => t.scheme === 'dark');
export const LIGHT_IDS = LIGHT_THEMES.map((t) => t.id);
export const DARK_IDS = DARK_THEMES.map((t) => t.id);

export function findTheme(id: string, scheme: 'light' | 'dark'): Theme {
  return THEMES.find((t) => t.id === id && t.scheme === scheme) ?? THEMES.find((t) => t.id === (scheme === 'light' ? DEFAULT_LIGHT : DEFAULT_DARK))!;
}

/** Palettes that came from somebody else's work, all MIT licensed. Credits are listed in docs/THEMES.md. */
export const CREDITS = ['Catppuccin', 'Dracula', 'Gruvbox', 'Nord', 'Rosé Pine', 'Solarized', 'Tokyo Night'] as const;

/** Accent colours to pick instead of the theme's own. They are nudged per theme to stay readable. */
export const ACCENT_PRESETS = [
  { id: 'pink', label: 'Pink', color: '#ec4899' },
  { id: 'red', label: 'Red', color: '#ef4444' },
  { id: 'orange', label: 'Orange', color: '#f08a24' },
  { id: 'yellow', label: 'Yellow', color: '#eab308' },
  { id: 'green', label: 'Green', color: '#22a06b' },
  { id: 'teal', label: 'Teal', color: '#14b8a6' },
  { id: 'blue', label: 'Blue', color: '#3b82f6' },
  { id: 'violet', label: 'Violet', color: '#8b5cf6' },
] as const;
