import { useId } from 'react';
import { MODES, accentColor, deviceIsDark, ensureContrast, onColor, type Mode, type ThemeChoice } from '../theme';
import { ACCENT_PRESETS, CREDITS, DARK_THEMES, LIGHT_THEMES, findTheme, type Theme } from '../themes';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

const MODE_LABELS: Record<Mode, string> = { system: 'Match device', light: 'Light', dark: 'Dark' };

interface Props {
  choice: ThemeChoice;
  onChange(change: Partial<ThemeChoice>): void;
  onClose(): void;
}

const swatchStyle = (color: string) => ({ '--swatch': color, '--on-swatch': onColor(color) }) as React.CSSProperties;

/** A theme to pick, drawn in its own colours. */
function ThemeCard({ theme, selected, onPick }: { theme: Theme; selected: boolean; onPick(): void }) {
  return (
    <button
      type="button"
      className="theme-card"
      aria-pressed={selected}
      onClick={onPick}
      style={{ '--t-sheet': theme.sheet, '--t-panel': theme.panel, '--t-ink': theme.ink, '--t-muted': theme.muted, '--t-line': theme.line, '--t-accent': theme.accent } as React.CSSProperties}
    >
      <span className="theme-preview" aria-hidden="true">
        <span className="theme-bar" />
        <span className="theme-tiles">
          <span />
          <span />
          <span />
        </span>
        <span className="theme-dot" />
      </span>
      <span className="theme-name">{theme.name}</span>
      {selected && <Icon name="check" />}
    </button>
  );
}

/** Pick a theme for light and for dark, whether to follow the device, and an accent colour. Changes show at once and are kept on this device. */
export function AppearanceSheet({ choice, onChange, onClose }: Props) {
  const colorId = useId();
  const active = choice.mode === 'system' ? (deviceIsDark() ? 'dark' : 'light') : choice.mode;
  const current = findTheme(active === 'dark' ? choice.dark : choice.light, active);
  const custom = /^#[0-9a-f]{6}$/i.test(choice.accent);

  /** Picking a theme uses it now, even when it is for the other scheme than the device's. */
  const pick = (theme: Theme) => {
    const slot = theme.scheme === 'light' ? { light: theme.id } : { dark: theme.id };
    const showing = choice.mode === 'system' ? (deviceIsDark() ? 'dark' : 'light') : choice.mode;
    onChange(showing === theme.scheme ? slot : { ...slot, mode: theme.scheme });
  };

  const accentOf = (id: string) => ensureContrast(accentColor(current, id), [current.sheet, current.panel, current.sunken]);

  return (
    <Sheet label="Appearance" kind="panel" onClose={onClose}>
      <div className="appearance">
        <div className="chips" role="group" aria-label="Light or dark">
          {MODES.map((id) => (
            <button key={id} type="button" className="chip" aria-pressed={choice.mode === id} onClick={() => onChange({ mode: id })}>
              {MODE_LABELS[id]}
            </button>
          ))}
        </div>

        {[
          ['Light', LIGHT_THEMES, choice.light],
          ['Dark', DARK_THEMES, choice.dark],
        ].map(([title, themes, chosen]) => (
          <section key={title as string}>
            <h3>{title as string}</h3>
            <div className="theme-grid" role="group" aria-label={`${title} themes`}>
              {(themes as Theme[]).map((theme) => (
                <ThemeCard key={theme.id} theme={theme} selected={theme.id === chosen} onPick={() => pick(theme)} />
              ))}
            </div>
          </section>
        ))}

        <section>
          <h3>Accent colour</h3>
          <div className="swatches" role="group" aria-label="Accent colour">
            <button
              type="button"
              className="swatch"
              style={swatchStyle(accentOf('theme'))}
              aria-label="Theme's own"
              title="Theme's own"
              aria-pressed={choice.accent === 'theme'}
              onClick={() => onChange({ accent: 'theme' })}
            >
              {choice.accent === 'theme' && <Icon name="check" />}
            </button>
            {ACCENT_PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="swatch"
                style={swatchStyle(accentOf(item.id))}
                aria-label={item.label}
                title={item.label}
                aria-pressed={choice.accent === item.id}
                onClick={() => onChange({ accent: item.id })}
              >
                {choice.accent === item.id && <Icon name="check" />}
              </button>
            ))}
            <label className="swatch custom" data-selected={custom} title="Your own colour" htmlFor={colorId} style={custom ? swatchStyle(accentOf(choice.accent)) : undefined}>
              <input id={colorId} type="color" aria-label="Your own colour" value={custom ? choice.accent : accentOf('theme')} onChange={(event) => onChange({ accent: event.target.value })} />
              {!custom && <Icon name="plus" />}
              {custom && <Icon name="check" />}
            </label>
          </div>
        </section>

        <p className="credits">Palettes from {CREDITS.join(', ')}.</p>
      </div>
    </Sheet>
  );
}
