// The controls for how a picture is stored: format, quality, palette, frame rate and a size to aim for. One panel for
// moving pictures and one for stills, with a live "before → after" size so the choice can be judged as it is made.

import type { ReactNode } from 'react';
import { qualityLabel, type Quality } from '../compress/measure';
import { COLOR_STEPS, DITHERS, FORMATS, FPS_STEPS, OUTPUT_PRESETS, presetOf, type Output, type OutFormat } from '../compress/options';
import { STILL_PRESETS, type AvifResult, type StillOut } from '../compress/still';
import { sizeLabel } from '../shrink/presets';

const LIMITS: { label: string; bytes: number | null }[] = [
  { label: 'None', bytes: null },
  { label: '128 KB', bytes: 128 * 1024 },
  { label: '256 KB', bytes: 256 * 1024 },
  { label: '512 KB', bytes: 512 * 1024 },
  { label: '1 MB', bytes: 1024 * 1024 },
  { label: '2 MB', bytes: 2 * 1024 * 1024 },
];

function Chips<T>({ label, value, options, onPick }: { label: string; value: T; options: { id: T; label: string }[]; onPick(id: T): void }) {
  return (
    <div className="compress-group">
      <span className="hint">{label}</span>
      <div className="chips" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={String(o.id)} type="button" className="chip" aria-pressed={value === o.id} onClick={() => onPick(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, format, onChange, disabled }: { label: string; value: number; min: number; max: number; step?: number; format?: (v: number) => string; onChange(v: number): void; disabled?: boolean }) {
  return (
    <label className="compress-slider">
      <span className="hint">
        {label}: <strong>{format ? format(value) : value}</strong>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export interface Readout {
  before: number;
  /** null while the first result is still being made. */
  after: number | null;
  busy: boolean;
  detail?: string;
  /** False when a size to aim for could not be reached. */
  fits?: boolean;
  progress?: number;
  /** A size worked out from a quick try, shown until the real one is ready. */
  estimate?: number | null;
  /** How close the result looks to the original. */
  quality?: Quality | null;
}

/** "148 KB → 41 KB, 72% smaller", with what was chosen underneath. */
export function SizeReadout({ readout, children }: { readout: Readout; children?: ReactNode }) {
  const { before, after, busy, detail, fits, progress, estimate, quality } = readout;
  const saved = after !== null && before > 0 ? Math.round(100 - (after / before) * 100) : 0;
  return (
    <div className="compress-readout" role="status" aria-live="polite">
      <div className="compress-numbers">
        <span>{sizeLabel(before)}</span>
        <span aria-hidden="true">→</span>
        <strong className={busy ? 'busy' : ''}>{busy && estimate ? `about ${sizeLabel(estimate)}` : after === null ? '…' : sizeLabel(after)}</strong>
        {after !== null && !busy && <span className={`compress-saved${saved < 0 ? ' worse' : ''}`}>{saved >= 0 ? `${saved}% smaller` : `${-saved}% bigger`}</span>}
        {busy && <span className="hint">{progress ? `Working ${Math.round(progress * 100)}%` : 'Working…'}</span>}
      </div>
      {detail && !busy && <p className="hint">{detail}</p>}
      {quality && !busy && (
        <p className="hint">
          {qualityLabel(quality)}
          {quality.psnr !== Infinity && ` · similarity ${Math.round(quality.ssim * 100)}%`}
        </p>
      )}
      {estimate && after !== null && !busy && Math.abs(estimate - after) / Math.max(1, after) > 0.1 && <p className="hint">First guess was {sizeLabel(estimate)}.</p>}
      {fits === false && !busy && (
        <p className="hint wa-warning">Couldn’t reach that size. This is the smallest it could go.</p>
      )}
      {children}
    </div>
  );
}

type WebpMode = 'lossy' | 'near' | 'lossless';
const WEBP_MODES: { id: WebpMode; label: string }[] = [
  { id: 'lossy', label: 'Lossy' },
  { id: 'near', label: 'Near-lossless' },
  { id: 'lossless', label: 'Lossless' },
];
const webpMode = (lossless: boolean, near: number): WebpMode => (!lossless ? 'lossy' : near < 100 ? 'near' : 'lossless');
const webpPatch = (mode: WebpMode, near: number): { lossless: boolean; nearLossless: number } =>
  mode === 'lossy' ? { lossless: false, nearLossless: 100 } : mode === 'near' ? { lossless: true, nearLossless: near < 100 ? near : 60 } : { lossless: true, nearLossless: 100 };

const outFormatOf = (o: Output, source: 'gif' | 'webp'): Exclude<OutFormat, 'keep'> => (o.format === 'keep' ? source : o.format);

/** Controls for GIFs and animated WebPs. `source` is what the picture is now. */
export function MovingControls({ value, source, onChange }: { value: Output; source: 'gif' | 'webp'; onChange(next: Output): void }) {
  const patch = (change: Partial<Output>) => onChange({ ...value, ...change });
  const format = outFormatOf(value, source);
  const palette = format === 'gif' || (format === 'apng' && !value.lossless);
  const preset = presetOf(value);
  return (
    <div className="compress">
      <div className="chips" role="group" aria-label="Preset">
        {OUTPUT_PRESETS.map((p) => (
          <button key={p.id} type="button" className="chip" aria-pressed={preset === p.id} onClick={() => onChange({ ...value, ...p.set })}>
            {p.label}
          </button>
        ))}
        {preset === 'custom' && (
          <button type="button" className="chip" aria-pressed>
            Custom
          </button>
        )}
      </div>
      <p className="hint">{preset === 'custom' ? 'Your own mix.' : OUTPUT_PRESETS.find((p) => p.id === preset)!.note}</p>

      <Chips label="Save as" value={value.format} options={FORMATS.map((f) => ({ id: f.id, label: f.id === 'keep' ? `Same (${source === 'gif' ? 'GIF' : 'WebP'})` : f.label }))} onPick={(f) => patch({ format: f })} />
      <p className="hint">{FORMATS.find((f) => f.id === (value.format === 'keep' ? source : value.format))?.note}</p>

      <details className="shrink-more">
        <summary>More options</summary>
        {format === 'webp' && (
          <>
            <Chips label="Pictures" value={webpMode(value.lossless, value.nearLossless)} options={WEBP_MODES} onPick={(mode) => patch(webpPatch(mode, value.nearLossless))} />
            {value.lossless && value.nearLossless < 100 ? (
              <Slider label="Closeness to the original" value={value.nearLossless} min={40} max={95} step={5} onChange={(nearLossless) => patch({ nearLossless })} format={(v) => `${v}%`} />
            ) : (
              <Slider label="Quality" value={value.quality} min={10} max={100} step={5} disabled={value.lossless} onChange={(quality) => patch({ quality })} format={(v) => `${v}%`} />
            )}
          </>
        )}
        {format === 'apng' && <Chips label="Colours" value={value.lossless} options={[{ id: false, label: 'Palette' }, { id: true, label: 'Every colour' }]} onPick={(lossless) => patch({ lossless })} />}
        {palette && (
          <>
            <Chips label="Palette size" value={COLOR_STEPS.includes(value.colors as 16) ? value.colors : -1} options={COLOR_STEPS.map((c) => ({ id: c as number, label: String(c) }))} onPick={(colors) => patch({ colors })} />
            <Chips label="Dithering (hides banding)" value={value.dither} options={DITHERS} onPick={(dither) => patch({ dither })} />
            <Slider label="See-through cutoff" value={Math.round((value.alphaCutoff / 255) * 100)} min={10} max={90} step={5} onChange={(v) => patch({ alphaCutoff: Math.round((v / 100) * 255) })} format={(v) => `${v}% solid`} />
            <Slider label="Ignore small colour changes" value={value.smoothing} min={0} max={12} onChange={(smoothing) => patch({ smoothing })} format={(v) => (v === 0 ? 'off' : String(v))} />
          </>
        )}
        <Chips label="Frames a second" value={value.fps} options={FPS_STEPS.map((f) => ({ id: f, label: f === null ? 'As made' : `${f}` }))} onPick={(fps) => patch({ fps })} />
        <Chips label="Drop frames" value={value.every} options={[{ id: 1, label: 'Keep all' }, { id: 2, label: 'Every 2nd' }, { id: 3, label: 'Every 3rd' }, { id: 4, label: 'Every 4th' }]} onPick={(every) => patch({ every })} />
        <Chips label="Aim for a size" value={value.targetBytes} options={LIMITS.map((l) => ({ id: l.bytes, label: l.label }))} onPick={(targetBytes) => patch({ targetBytes })} />
        {value.targetBytes !== null && <p className="hint">Finds the gentlest settings that fit, then lowers the size of the picture only if it has to.</p>}
      </details>
    </div>
  );
}

const STILL_FORMATS: { id: StillOut['format']; label: string }[] = [
  { id: 'keep', label: 'Best fit' },
  { id: 'png', label: 'PNG' },
  { id: 'webp', label: 'WebP' },
  { id: 'jpeg', label: 'JPEG' },
];

/** Controls for still pictures. */
export function StillControls({ value, hasAlpha, onChange, avif }: { value: StillOut; hasAlpha: boolean; onChange(next: StillOut): void; avif?: AvifPanel }) {
  const patch = (change: Partial<StillOut>) => onChange({ ...value, ...change });
  const preset = STILL_PRESETS.find((p) => JSON.stringify({ ...value, format: 'keep', targetBytes: null }) === JSON.stringify({ format: 'keep', targetBytes: null, ...p.set }) || false);
  const format = value.format;
  return (
    <div className="compress">
      <div className="chips" role="group" aria-label="Preset">
        {STILL_PRESETS.map((p) => (
          <button key={p.id} type="button" className="chip" aria-pressed={preset?.id === p.id} onClick={() => onChange({ ...value, ...p.set })}>
            {p.label}
          </button>
        ))}
      </div>
      <p className="hint">{preset?.note ?? 'Your own mix.'}</p>
      <Chips label="Save as" value={format} options={STILL_FORMATS.filter((f) => f.id !== 'jpeg' || !hasAlpha)} onPick={(f) => patch({ format: f })} />
      <p className="hint">{hasAlpha ? 'Keeps see-through areas. JPEG can’t, so it isn’t offered.' : 'No see-through areas, so JPEG works too.'}</p>
      <details className="shrink-more">
        <summary>More options</summary>
        {(format === 'png' || format === 'keep') && (
          <>
            <Chips label="PNG colours" value={value.colors} options={[{ id: 0, label: 'All' }, { id: 256, label: '256' }, { id: 128, label: '128' }, { id: 64, label: '64' }, { id: 32, label: '32' }]} onPick={(colors) => patch({ colors })} />
            {value.colors > 0 && <Chips label="Dithering" value={value.dither} options={DITHERS} onPick={(dither) => patch({ dither })} />}
          </>
        )}
        {(format === 'webp' || format === 'keep') && <Chips label="WebP pictures" value={webpMode(value.lossless, value.nearLossless)} options={WEBP_MODES} onPick={(mode) => patch(webpPatch(mode, value.nearLossless))} />}
        {value.lossless && value.nearLossless < 100 && format !== 'png' && <Slider label="Closeness to the original" value={value.nearLossless} min={40} max={95} step={5} onChange={(nearLossless) => patch({ nearLossless })} format={(v) => `${v}%`} />}
        {format !== 'png' && !(value.lossless && format !== 'jpeg') && <Slider label="Quality (WebP, JPEG)" value={value.quality} min={10} max={100} step={5} onChange={(quality) => patch({ quality })} format={(v) => `${v}%`} />}
        <Chips label="Aim for a size" value={value.targetBytes} options={LIMITS.map((l) => ({ id: l.bytes, label: l.label }))} onPick={(targetBytes) => patch({ targetBytes })} />
        {avif && (
          <div className="compress-group">
            <span className="hint">AVIF, for websites</span>
            <p className="hint">Smallest of all, but only websites and recent browsers open it. Chat apps do not.</p>
            {avif.result ? (
              <>
                <p className="hint">
                  <strong>{sizeLabel(avif.result.bytes.length)}</strong> as AVIF{avif.result.quality ? `. ${qualityLabel(avif.result.quality)}` : ''}.
                </p>
                <button type="button" className="button quiet" onClick={avif.onDownload}>
                  Download .avif
                </button>
              </>
            ) : (
              <button type="button" className="button quiet" disabled={avif.busy} onClick={avif.onMake}>
                {avif.busy ? 'Making AVIF…' : 'Make an AVIF copy'}
              </button>
            )}
            {avif.error && <p className="hint wa-warning">{avif.error}</p>}
          </div>
        )}
      </details>
    </div>
  );
}

/** The AVIF extra under a still's More options. The result is a download, never the stored picture. */
export interface AvifPanel {
  busy: boolean;
  result: AvifResult | null;
  error?: string;
  onMake(): void;
  onDownload(): void;
}
