import { OUTLINES, contrastOf } from '../edit';
import { OUTLINE_STYLES, type OutlineStyle } from '../outline';
import { Icon } from './Icon';

/** What an outline is made of. The editor and the "outline for a whole collection" sheet both choose one. */
export interface OutlineChoice {
  outline: number;
  outlineColor: string;
  outlineStyle: OutlineStyle;
  outlineSmooth: boolean;
}

export const COLORS = [
  { name: 'White', value: '#ffffff' },
  { name: 'Black', value: '#111111' },
  { name: 'Yellow', value: '#ffd400' },
  { name: 'Pink', value: '#ff4fa3' },
  { name: 'Blue', value: '#3b82f6' },
  { name: 'Green', value: '#22c55e' },
];

export function Swatches({ label, value, onPick, colors = COLORS }: { label: string; value: string; onPick(color: string): void; colors?: { name: string; value: string }[] }) {
  return (
    <div className="swatches" role="group" aria-label={label}>
      {colors.map((color) => (
        <button
          key={color.value}
          type="button"
          className="swatch"
          aria-label={color.name}
          aria-pressed={value === color.value}
          style={{ background: color.value, color: contrastOf(color.value) }}
          onClick={() => onPick(color.value)}
        >
          {value === color.value && <Icon name="check" />}
        </button>
      ))}
    </div>
  );
}

export function OutlineControls({ value, onChange }: { value: OutlineChoice; onChange(change: Partial<OutlineChoice>): void }) {
  return (
    <>
      <div className="chips" role="group" aria-label="Style">
        {OUTLINE_STYLES.map((style) => (
          <button key={style.id} type="button" className="chip" aria-pressed={value.outlineStyle === style.id} onClick={() => onChange({ outlineStyle: style.id, outline: value.outline || 0.04 })}>
            {style.label}
          </button>
        ))}
      </div>
      <div className="chips" role="group" aria-label="Thickness">
        {OUTLINES.map((outline) => (
          <button key={outline.label} type="button" className="chip" aria-pressed={value.outline === outline.value} onClick={() => onChange({ outline: outline.value })}>
            {outline.label}
          </button>
        ))}
      </div>
      <Swatches label="Outline colour" value={value.outlineColor} onPick={(outlineColor) => onChange({ outlineColor })} />
      {value.outline > 0 && (
        <div className="chips" role="group" aria-label="Edge">
          <button type="button" className="chip" aria-pressed={value.outlineSmooth} onClick={() => onChange({ outlineSmooth: true })}>
            Smooth
          </button>
          <button type="button" className="chip" aria-pressed={!value.outlineSmooth} onClick={() => onChange({ outlineSmooth: false })}>
            Follow shape
          </button>
        </div>
      )}
    </>
  );
}
