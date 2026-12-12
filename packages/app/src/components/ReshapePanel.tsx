import { memo, useEffect, useRef, useState } from 'react';
import { ASPECTS, type TurnAction } from '../edit';
import {
  BORDER_LOOKS,
  NO_SHAPE,
  SHAPES,
  SHAPE_CATEGORIES,
  SHAPE_COLORS,
  applyShapeLayer,
  buildShapeLayer,
  isWindowed,
  lookOf,
  shapeChoice,
  shapeDef,
  type ShapeCategory,
  type ShapeFit,
  type ShapeSpec,
} from '../shapes';
import { Swatches } from './OutlineControls';
import { Icon } from './Icon';

/** The parts of the one tool that crops, shapes and turns a picture. */
export type ReshapeSection = 'crop' | 'shape' | 'adjust' | 'border';

type Sample = CanvasImageSource & { width: number; height: number };

const TILE = 96;

/** One shape drawn on the person's own picture, so choosing is seeing. */
const ShapeTile = memo(function ShapeTile({ id, sample, label, chosen, onPick }: { id: string; sample?: Sample; label: string; chosen: boolean; onPick(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const ctx = target.getContext('2d', { willReadFrequently: true })!;
    ctx.clearRect(0, 0, TILE, TILE);
    if (sample && sample.width && sample.height) {
      // The picture fills the tile, so every shape is judged on the same thing.
      const k = Math.max(TILE / sample.width, TILE / sample.height);
      ctx.drawImage(sample, (TILE - sample.width * k) / 2, (TILE - sample.height * k) / 2, sample.width * k, sample.height * k);
    } else {
      ctx.fillStyle = '#8b8fa8';
      ctx.fillRect(0, 0, TILE, TILE);
    }
    const layer = buildShapeLayer({ ...NO_SHAPE, ...shapeChoice(id), size: 0.94 } as ShapeSpec, TILE, TILE);
    if (!layer) return;
    const image = ctx.getImageData(0, 0, TILE, TILE);
    applyShapeLayer(image.data, layer);
    ctx.putImageData(image, 0, 0);
  }, [id, sample]);
  return (
    <button type="button" className="reshape-tile" aria-pressed={chosen} aria-label={label} onClick={onPick}>
      <canvas ref={canvas} width={TILE} height={TILE} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
});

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

const TURNS: { action: TurnAction; label: string; icon: 'rotate' | 'flip'; css?: string }[] = [
  { action: 'left', label: 'Turn left', icon: 'rotate', css: 'flip-x' },
  { action: 'right', label: 'Turn right', icon: 'rotate' },
  { action: 'flipH', label: 'Flip across', icon: 'flip' },
  { action: 'flipV', label: 'Flip down', icon: 'flip', css: 'turn-quarter' },
];

interface Props {
  section: ReshapeSection;
  onSection(section: ReshapeSection): void;
  shape: ShapeSpec;
  onShape(change: Partial<ShapeSpec>): void;
  /** The crop's shape. `ratio` null means free. */
  ratio: number | null;
  onRatio(ratio: number | null): void;
  /** What the crop keeps, as text ("640 × 480 px"). */
  size?: string;
  /** Turning and flipping, for pictures that can be turned. */
  onTurn?(action: TurnAction): void;
  /** A small picture to try each shape on. */
  sample?: Sample;
}

/** Crop, shape and turn in one place: the sections share the picture, so each can be done in any order and they work together. */
export function ReshapePanel({ section, onSection, shape, onShape, ratio, onRatio, size, onTurn, sample }: Props) {
  const [category, setCategory] = useState<ShapeCategory>(() => shapeDef(shape.id)?.category ?? 'cutouts');
  const def = shapeDef(shape.id);
  // A shape that arrives from outside (the sticker's saved edit) brings its group with it.
  useEffect(() => {
    if (def) setCategory(def.category);
  }, [def?.category]);
  const chosen = shape.id !== '';
  const windowed = isWindowed(shape.id);
  const look = lookOf(shape);
  const active = chosen ? section : section === 'adjust' || section === 'border' ? 'shape' : section;

  return (
    <>
      <div className="shape-tabs" role="group" aria-label="Reshape options">
        <button type="button" className="chip" aria-pressed={active === 'crop'} onClick={() => onSection('crop')}>
          Crop
        </button>
        <button type="button" className="chip" aria-pressed={active === 'shape'} onClick={() => onSection('shape')}>
          Shape
        </button>
        <button type="button" className="chip" aria-pressed={active === 'adjust'} disabled={!chosen} onClick={() => onSection('adjust')}>
          Adjust
        </button>
        <button type="button" className="chip" aria-pressed={active === 'border'} disabled={!chosen} onClick={() => onSection('border')}>
          Border
        </button>
      </div>

      {active === 'crop' && (
        <>
          {onTurn && (
            <div className="turn-row" role="group" aria-label="Turn">
              {TURNS.map((turn) => (
                <button key={turn.action} type="button" className="turn-button" onClick={() => onTurn(turn.action)}>
                  <span className={turn.css}>
                    <Icon name={turn.icon} />
                  </span>
                  <span>{turn.label}</span>
                </button>
              ))}
            </div>
          )}
          <div className="chips" role="group" aria-label="Crop shape">
            {ASPECTS.map((aspect) => (
              <button key={aspect.label} type="button" className="chip" aria-pressed={ratio === aspect.ratio} onClick={() => onRatio(aspect.ratio)}>
                {aspect.label}
              </button>
            ))}
          </div>
          <div className="crop-footer">
            <p className="hint">
              Drag the box or its corners.{size && <span> {size}</span>}
              {chosen && ' The shape shows inside the box.'}
            </p>
            <button type="button" className="button primary" onClick={() => onSection('shape')}>
              <Icon name="check" />
              <span>Apply</span>
            </button>
          </div>
        </>
      )}

      {active === 'shape' && (
        <>
          <div className="chips" role="group" aria-label="Kind of shape">
            {SHAPE_CATEGORIES.map((c) => (
              <button key={c.id} type="button" className="chip" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                {c.label}
              </button>
            ))}
            <button type="button" className="chip" aria-pressed={!chosen} onClick={() => onShape({ id: '' })}>
              None
            </button>
          </div>
          <div className="reshape-grid" role="group" aria-label="Shapes">
            {SHAPES.filter((s) => s.category === category).map((s) => (
              <ShapeTile key={s.id} id={s.id} label={s.label} sample={sample} chosen={shape.id === s.id} onPick={() => onShape(shapeChoice(s.id))} />
            ))}
          </div>
        </>
      )}

      {chosen && active === 'adjust' && (
        <>
          <p className="hint">Drag on the picture to move the shape.</p>
          <Slider label="Size" value={shape.size} min={0.3} max={1} step={0.01} show={percent} onChange={(size) => onShape({ size })} />
          <Slider label="Turn" value={shape.rotate} min={-180} max={180} step={1} show={(n) => `${Math.round(n)}°`} onChange={(rotate) => onShape({ rotate })} />
          {def?.param && (
            <Slider label={def.param.label} value={shape.param} min={def.param.min} max={def.param.max} step={def.param.step} show={(n) => (def.param!.step >= 1 ? String(Math.round(n)) : n.toFixed(2))} onChange={(param) => onShape({ param })} />
          )}
          <div className="chips" role="group" aria-label="Fit">
            {([['auto', 'Automatic'], ['square', 'Keep shape'], ['fill', 'Stretch to fill']] as [ShapeFit, string][]).map(([fit, label]) => (
              <button key={fit} type="button" className="chip" aria-pressed={shape.fit === fit} onClick={() => onShape({ fit })}>
                {label}
              </button>
            ))}
          </div>
          <div className="chips" role="group" aria-label="Cut">
            <button type="button" className="chip" aria-pressed={!shape.invert} onClick={() => onShape({ invert: false })}>
              Keep inside
            </button>
            <button type="button" className="chip" aria-pressed={shape.invert} onClick={() => onShape({ invert: true })}>
              Cut a hole
            </button>
          </div>
          <details className="more-position">
            <summary>Exact position</summary>
            <Slider label="Left to right" value={shape.x} min={0} max={1} step={0.01} show={percent} onChange={(x) => onShape({ x })} />
            <Slider label="Up and down" value={shape.y} min={0} max={1} step={0.01} show={percent} onChange={(y) => onShape({ y })} />
          </details>
          <button type="button" className="button quiet" onClick={() => onShape({ size: 1, rotate: 0, x: 0.5, y: 0.5, fit: 'auto' })}>
            Centre and reset
          </button>
        </>
      )}

      {chosen && active === 'border' && (
        <>
          {windowed ? (
            <p className="hint">This frame’s border is part of its shape. Pick its colour.</p>
          ) : shape.invert ? (
            <p className="hint">A cut-out hole has no border.</p>
          ) : (
            <>
              <div className="chips" role="group" aria-label="Border look">
                {BORDER_LOOKS.map((item) => (
                  <button key={item.id} type="button" className="chip" aria-pressed={look === item.id} onClick={() => onShape(item.look)}>
                    {item.label}
                  </button>
                ))}
              </div>
              <Slider label="Thickness" value={shape.rim} min={0} max={0.25} step={0.005} show={percent} onChange={(rim) => onShape({ rim })} />
            </>
          )}
          <Swatches label="Border colour" value={shape.rimColor} colors={SHAPE_COLORS} onPick={(rimColor) => onShape({ rimColor })} />
          {!windowed && !shape.invert && (
            <>
              <Slider label="Inner mat" value={shape.mat} min={0} max={0.2} step={0.005} show={percent} onChange={(mat) => onShape({ mat })} />
              {shape.mat > 0 && <Swatches label="Mat colour" value={shape.matColor} colors={SHAPE_COLORS} onPick={(matColor) => onShape({ matColor })} />}
              <div className="chips" role="group" aria-label="Inner line">
                <button type="button" className="chip" aria-pressed={shape.line} onClick={() => onShape({ line: !shape.line })}>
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
