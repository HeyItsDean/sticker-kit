import { ACCENTS, MODES, type Accent, type Mode } from '../theme';
import { Sheet } from './Sheet';

const MODE_LABELS: Record<Mode, string> = { system: 'Match device', light: 'Light', dark: 'Dark' };

interface Props {
  mode: Mode;
  accent: Accent;
  onMode(mode: Mode): void;
  onAccent(accent: Accent): void;
  onClose(): void;
}

/** Light or dark, and the accent colour. Changes show straight away and are kept on this device. */
export function AppearanceSheet({ mode, accent, onMode, onAccent, onClose }: Props) {
  return (
    <Sheet label="Appearance" kind="panel" onClose={onClose}>
      <div className="appearance">
        <h3>Theme</h3>
        <div className="chips" role="group" aria-label="Theme">
          {MODES.map((id) => (
            <button key={id} type="button" className="chip" aria-pressed={mode === id} onClick={() => onMode(id)}>
              {MODE_LABELS[id]}
            </button>
          ))}
        </div>
        <h3>Accent colour</h3>
        <div className="swatches" role="group" aria-label="Accent colour">
          {ACCENTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="swatch"
              style={{ '--swatch': item.swatch } as React.CSSProperties}
              aria-label={item.label}
              title={item.label}
              aria-pressed={accent === item.id}
              onClick={() => onAccent(item.id)}
            />
          ))}
        </div>
      </div>
    </Sheet>
  );
}
