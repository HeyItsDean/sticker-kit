# Themes

More, Appearance lets you pick a theme for light and one for dark, follow the device or fix light or dark, and choose an accent colour (a preset or any colour of your own). Choices are kept on the device.

## How it works

- `packages/app/src/themes.ts` holds each theme as eight colours with a job each: sheet, panel, sunken, ink, muted, line, accent, danger.
- `packages/app/src/theme.ts` turns the choice into the CSS variables that `styles.css` reads (`--sheet`, `--panel`, `--ink`, `--cut` and so on) and writes them on `<html>` before the first screen is drawn, so there is no flash. It also sets `color-scheme` and the browser's `theme-color`.
- Text and accent colours are nudged, as little as needed, until they reach WCAG contrast (ink 7:1, muted, accent and danger 4.5:1) on every surface, so any palette or custom accent stays readable. A test checks every theme with every accent.
- Screens, dialogs, toasts and the editor use only the tokens. The few fixed colours left sit on top of pictures (crop overlay) or are the person's own sticker colours.

## Adding a theme

Add an entry to `THEMES` in `themes.ts`. The tests check it automatically.

## Credits

Palettes are used under their MIT licences. Colours are taken from the published palettes; any adjustment for contrast is made at runtime.

| Theme | Source |
| --- | --- |
| Catppuccin Latte, Frappé, Macchiato, Mocha | [Catppuccin](https://github.com/catppuccin/catppuccin), MIT |
| Dracula | [Dracula Theme](https://github.com/dracula/dracula-theme), MIT |
| Nord, Nord Light | [Nord](https://github.com/nordtheme/nord), MIT |
| Solarized Light, Dark | [Solarized](https://github.com/altercation/solarized) by Ethan Schoonover, MIT |
| Gruvbox Light, Dark | [Gruvbox](https://github.com/morhetz/gruvbox) by Pavel Pertsev, MIT |
| Rosé Pine, Rosé Pine Dawn | [Rosé Pine](https://github.com/rose-pine/rose-pine-theme), MIT |
| Tokyo Night, Tokyo Night Day | [Tokyo Night](https://github.com/enkia/tokyo-night-vscode-theme), MIT |

Sticker sheet, Paper, AMOLED black and High contrast are original to Sticker Kit.
