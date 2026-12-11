import { useState } from 'react';
import { SHAPES, isWindowed, SHAPE_CATEGORIES, SHAPE_COLORS, previewPath, shapeChoice, shapeDef, type ShapeCategory, type ShapeFit, type ShapeSpec } from '../shapes';
import { Swatches } from './OutlineControls';

type Section = 'shape' | 'adjust' | 'border';

function Slider({ label, value, min, max, step, show, onChange }: { label: string; value: number; min: number; max: number; step: number; show(value: number): string; onChange(value: number): void }) {
  return (
    <label className="slider labelled">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{show(value)}</output>
    </label>
  );
}

const percent = (n: number) => `${Math.round(n * 100)}%`;

/** Choosing a shape to cut the picture into, and how: where it sits, how big, turned, and with what border. Used by both editors. */
export function ShapeControls({ value, onChange }: { value: ShapeSpec; onChange(change: Partial<ShapeSpec>): void }) {
  const [section, setSection] = useState<Section>('shape');
  const [category, setCategory] = useState<ShapeCategory>(() => shapeDef(value.id)?.category ?? 'basic');
  const def = shapeDef(value.id);
  const chosen = value.id !== '';
  const windowed = isWindowed(value.id);

  return (
    <>
      <div className="shape-tabs" role="group" aria-label="Shape options">
        <button type="button" className="chip" aria-pressed={section === 'shape'} onClick={() => setSection('shape')}>
          Shape
        </button>
        <button type="button" className="chip" aria-pressed={section === 'adjust'} disabled={!chosen} onClick={() => setSection('adjust')}>
          Adjust
        </button>
        <button type="button" className="chip" aria-pressed={section === 'border'} disabled={!chosen} onClick={() => setSection('border')}>
          Border
        </button>
      </div>

      {(section === 'shape' || !chosen) && (
        <>
          <div className="chips" role="group" aria-label="Kind of shape">
            {SHAPE_CATEGORIES.map((c) => (
              <button key={c.id} type="button" className="chip" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                {c.label}
              </button>
            ))}
            <button type="button" className="chip" aria-pressed={!chosen} onClick={() => onChange({ id: '' })}>
              None
            </button>
          </div>
          <div className="shape-grid" role="group" aria-label="Shapes">
            {SHAPES.filter((s) => s.category === category).map((s) => (
              <button key={s.id} type="button" className="shape-pick" aria-pressed={value.id === s.id} onClick={() => onChange(shapeChoice(s.id))}>
                <svg viewBox="-1.1 -1.1 2.2 2.2" aria-hidden="true">
                  <path d={previewPath(s.id)} fillRule="evenodd" />
                </svg>
                <span>{s.label}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {chosen && section === 'adjust' && (
        <>
          <Slider label="Size" value={value.size} min={0.3} max={1} step={0.01} show={percent} onChange={(size) => onChange({ size })} />
          <Slider label="Turn" value={value.rotate} min={-180} max={180} step={1} show={(n) => `${Math.round(n)}°`} onChange={(rotate) => onChange({ rotate })} />
          {def?.param && (
            <Slider label={def.param.label} value={value.param} min={def.param.min} max={def.param.max} step={def.param.step} show={(n) => (def.param!.step >= 1 ? String(Math.round(n)) : n.toFixed(2))} onChange={(param) => onChange({ param })} />
          )}
          <Slider label="Left to right" value={value.x} min={0} max={1} step={0.01} show={percent} onChange={(x) => onChange({ x })} />
          <Slider label="Up and down" value={value.y} min={0} max={1} step={0.01} show={percent} onChange={(y) => onChange({ y })} />
          <div className="chips" role="group" aria-label="Fit">
            {([['auto', 'Automatic'], ['square', 'Keep shape'], ['fill', 'Stretch to fill']] as [ShapeFit, string][]).map(([fit, label]) => (
              <button key={fit} type="button" className="chip" aria-pressed={value.fit === fit} onClick={() => onChange({ fit })}>
                {label}
              </button>
            ))}
          </div>
          <div className="chips" role="group" aria-label="Cut">
            <button type="button" className="chip" aria-pressed={!value.invert} onClick={() => onChange({ invert: false })}>
              Keep inside
            </button>
            <button type="button" className="chip" aria-pressed={value.invert} onClick={() => onChange({ invert: true })}>
              Cut a hole
            </button>
          </div>
          <button type="button" className="button quiet" onClick={() => onChange({ size: 1, rotate: 0, x: 0.5, y: 0.5, fit: 'auto' })}>
            Reset position
          </button>
        </>
      )}

      {chosen && section === 'border' && (
        <>
          {windowed ? (
            <p className="hint">This frame’s border is part of its shape. Pick its colour.</p>
          ) : (
            <Slider label="Thickness" value={value.rim} min={0} max={0.25} step={0.005} show={percent} onChange={(rim) => onChange({ rim })} />
          )}
          <Swatches label="Border colour" value={value.rimColor} colors={SHAPE_COLORS} onPick={(rimColor) => onChange({ rimColor })} />
          {!windowed && !value.invert && (
            <>
              <Slider label="Inner mat" value={value.mat} min={0} max={0.2} step={0.005} show={percent} onChange={(mat) => onChange({ mat })} />
              {value.mat > 0 && <Swatches label="Mat colour" value={value.matColor} colors={SHAPE_COLORS} onPick={(matColor) => onChange({ matColor })} />}
              <div className="chips" role="group" aria-label="Inner line">
                <button type="button" className="chip" aria-pressed={value.line} onClick={() => onChange({ line: !value.line })}>
                  Thin inner line
                </button>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
